package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool           *pgxpool.Pool
	callbackTarget string
	httpClient     *http.Client
	logger         *slog.Logger
}

func New(pool *pgxpool.Pool, callbackTarget string, logger *slog.Logger) *Handler {
	return &Handler{
		pool:           pool,
		callbackTarget: callbackTarget,
		httpClient:     &http.Client{Timeout: 5 * time.Second},
		logger:         logger,
	}
}

type ExecuteRequest struct {
	BusinessKey uuid.UUID       `json:"business_key"`
	OperationID uuid.UUID       `json:"operation_id"`
	Title       string          `json:"title"`
	Payload     json.RawMessage `json:"payload"`
}

type ChaosConfig struct {
	Mode      string    `json:"mode"`
	DelayMs   int       `json:"delay_ms"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (h *Handler) Routes() chi.Router {
	r := chi.NewRouter()
	r.Get("/health", h.Health)
	r.Post("/api/v1/execute", h.Execute)
	r.Get("/api/v1/chaos", h.GetChaos)
	r.Put("/api/v1/chaos", h.UpdateChaos)
	r.Get("/api/v1/executions", h.ListExecutions)
	r.Get("/api/v1/executions/{businessKey}", h.GetExecution)
	r.Post("/api/v1/executions/{businessKey}/trigger-callback", h.TriggerCallback)
	r.Post("/api/v1/reset", h.Reset)
	return r
}

func (h *Handler) Health(w http.ResponseWriter, r *http.Request) {
	if err := h.pool.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unhealthy", "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "external-emulator"})
}

func (h *Handler) Execute(w http.ResponseWriter, r *http.Request) {
	var req ExecuteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json payload"})
		return
	}
	if req.BusinessKey == uuid.Nil || req.OperationID == uuid.Nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "business_key and operation_id are required"})
		return
	}
	if len(req.Payload) == 0 {
		req.Payload = json.RawMessage(`{}`)
	}

	// Check optional deterministic payload override for testing/demos
	var payloadMap map[string]any
	_ = json.Unmarshal(req.Payload, &payloadMap)
	forceError, _ := payloadMap["force_error"].(string)

	chaos, err := h.getChaosConfig(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to read chaos config"})
		return
	}

	effectiveMode := chaos.Mode
	if forceError == "TRANSIENT" {
		effectiveMode = "TRANSIENT_ERROR"
	} else if forceError == "PERMANENT" {
		effectiveMode = "PERMANENT_ERROR"
	}

	switch effectiveMode {
	case "UNAVAILABLE":
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "external service unavailable (chaos mode)"})
		return
	case "TRANSIENT_ERROR":
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "transient upstream gateway error"})
		return
	case "PERMANENT_ERROR":
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "business payload rejected by external service"})
		return
	}

	// Execute idempotently by business_key inside a transaction
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db begin failed"})
		return
	}
	defer tx.Rollback(r.Context())

	var existingCount int
	err = tx.QueryRow(r.Context(), `
		SELECT execution_count FROM emulator_executions WHERE business_key = $1 FOR UPDATE
	`, req.BusinessKey).Scan(&existingCount)

	alreadyExecuted := false
	now := time.Now().UTC()
	resultStatus := "COMPLETED"
	resultPayload, _ := json.Marshal(map[string]any{
		"summary":      "Executed successfully by external service",
		"business_key": req.BusinessKey,
		"operation_id": req.OperationID,
		"executed_at":  now.Format(time.RFC3339Nano),
	})

	if errors.Is(err, pgx.ErrNoRows) {
		opList, _ := json.Marshal([]uuid.UUID{req.OperationID})
		_, err = tx.Exec(r.Context(), `
			INSERT INTO emulator_executions (
				business_key, execution_count, first_operation_id, last_operation_id,
				received_operation_ids, title, payload, status, result_status, result_payload, executed_at
			) VALUES ($1, 1, $2, $2, $3, $4, $5, 'EXECUTED', $6, $7, $8)
		`, req.BusinessKey, req.OperationID, opList, req.Title, req.Payload, resultStatus, resultPayload, now)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "insert execution failed"})
			return
		}
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query execution failed"})
		return
	} else {
		// Idempotent repeat: DO NOT increment execution_count (D03)
		alreadyExecuted = true
		_, err = tx.Exec(r.Context(), `
			UPDATE emulator_executions
			SET last_operation_id = $2,
			    received_operation_ids = received_operation_ids || jsonb_build_array($3::text),
			    updated_at = NOW()
			WHERE business_key = $1
		`, req.BusinessKey, req.OperationID, req.OperationID.String())
		if err != nil {
			h.logger.Error("update execution failed", "error", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "update execution failed"})
			return
		}
	}

	// Schedule callbacks according to chaos mode (persisted in DB!)
	if err := h.scheduleCallbacks(ctxWithTimeout(r.Context()), tx, req.BusinessKey, req.OperationID, effectiveMode, chaos.DelayMs, now, alreadyExecuted); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "schedule callback failed"})
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db commit failed"})
		return
	}

	// D03 + D08: Simulate response loss AFTER actual execution
	if effectiveMode == "DROP_RESPONSE_AFTER_EXEC" {
		h.logger.Warn("simulating response loss after execution", "business_key", req.BusinessKey, "operation_id", req.OperationID)
		writeJSON(w, http.StatusGatewayTimeout, map[string]string{"error": "response lost after execution (simulated)"})
		return
	}

	writeJSON(w, http.StatusAccepted, map[string]any{
		"accepted":         true,
		"already_executed": alreadyExecuted,
		"business_key":     req.BusinessKey,
		"operation_id":     req.OperationID,
	})
}

func (h *Handler) scheduleCallbacks(
	ctx context.Context,
	tx pgx.Tx,
	businessKey, operationID uuid.UUID,
	mode string,
	delayMs int,
	now time.Time,
	alreadyExecuted bool,
) error {
	if mode == "DUPLICATE_AND_OUT_OF_ORDER" && !alreadyExecuted {
		msg1ID := "msg-" + uuid.NewString()[:8]
		p1, _ := json.Marshal(map[string]any{"summary": "Result v1 (newer external_created_at, arrived 1st)", "sequence": 1})
		p3, _ := json.Marshal(map[string]any{"summary": "Result v2 (OLDER external_created_at, arrived LAST - must win per D04)", "sequence": 2})

		entries := []struct {
			extMsgID   string
			payload    []byte
			extCreated time.Time
			deliverAt  time.Time
		}{
			{msg1ID, p1, now.Add(10 * time.Second), now.Add(300 * time.Millisecond)},
			{msg1ID, p1, now.Add(10 * time.Second), now.Add(900 * time.Millisecond)},
			{"msg-" + uuid.NewString()[:8], p3, now.Add(-60 * time.Second), now.Add(1600 * time.Millisecond)},
		}
		for _, e := range entries {
			_, err := tx.Exec(ctx, `
				INSERT INTO emulator_pending_callbacks (
					id, business_key, operation_id, external_message_id,
					result_status, result_payload, external_created_at, deliver_after
				) VALUES ($1, $2, $3, $4, 'COMPLETED', $5, $6, $7)
			`, uuid.New(), businessKey, operationID, e.extMsgID, e.payload, e.extCreated, e.deliverAt)
			if err != nil {
				return err
			}
		}
		return nil
	}

	deliverDelay := 300 * time.Millisecond
	if mode == "DELAY_RESULT" && delayMs > 0 {
		deliverDelay = time.Duration(delayMs) * time.Millisecond
	}

	payload, _ := json.Marshal(map[string]any{
		"summary":      "Executed successfully by external service",
		"business_key": businessKey,
		"operation_id": operationID,
	})
	_, err := tx.Exec(ctx, `
		INSERT INTO emulator_pending_callbacks (
			id, business_key, operation_id, external_message_id,
			result_status, result_payload, external_created_at, deliver_after
		) VALUES ($1, $2, $3, $4, 'COMPLETED', $5, $6, $7)
	`, uuid.New(), businessKey, operationID, "msg-"+uuid.NewString()[:8], payload, now, now.Add(deliverDelay))
	return err
}

func (h *Handler) RunCallbackWorker(ctx context.Context) {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.processDueCallbacks(ctx)
		}
	}
}

func (h *Handler) processDueCallbacks(ctx context.Context) {
	rows, err := h.pool.Query(ctx, `
		SELECT id, business_key, operation_id, external_message_id, result_status, result_payload, external_created_at
		FROM emulator_pending_callbacks
		WHERE delivered = FALSE AND deliver_after <= NOW()
		ORDER BY deliver_after ASC
		LIMIT 20
	`)
	if err != nil {
		return
	}
	defer rows.Close()

	type cbRow struct {
		ID                uuid.UUID
		BusinessKey       uuid.UUID
		OperationID       uuid.UUID
		ExternalMessageID string
		ResultStatus      string
		ResultPayload     json.RawMessage
		ExternalCreatedAt time.Time
	}

	var list []cbRow
	for rows.Next() {
		var c cbRow
		if err := rows.Scan(&c.ID, &c.BusinessKey, &c.OperationID, &c.ExternalMessageID, &c.ResultStatus, &c.ResultPayload, &c.ExternalCreatedAt); err == nil {
			list = append(list, c)
		}
	}
	rows.Close()

	for _, c := range list {
		body, _ := json.Marshal(map[string]any{
			"task_id":             c.BusinessKey,
			"operation_id":        c.OperationID,
			"external_message_id": c.ExternalMessageID,
			"result_status":       c.ResultStatus,
			"result_payload":      c.ResultPayload,
			"external_created_at": c.ExternalCreatedAt,
		})
		req, _ := http.NewRequestWithContext(ctx, http.MethodPost, h.callbackTarget, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		resp, err := h.httpClient.Do(req)
		if err != nil {
			_, _ = h.pool.Exec(ctx, `UPDATE emulator_pending_callbacks SET attempts = attempts + 1, last_error = $2 WHERE id = $1`, c.ID, err.Error())
			continue
		}
		resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			_, _ = h.pool.Exec(ctx, `UPDATE emulator_pending_callbacks SET delivered = TRUE, attempts = attempts + 1 WHERE id = $1`, c.ID)
		} else {
			_, _ = h.pool.Exec(ctx, `UPDATE emulator_pending_callbacks SET attempts = attempts + 1, last_error = $2 WHERE id = $1`, c.ID, resp.Status)
		}
	}
}

func (h *Handler) GetChaos(w http.ResponseWriter, r *http.Request) {
	cfg, err := h.getChaosConfig(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (h *Handler) UpdateChaos(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Mode    string `json:"mode"`
		DelayMs int    `json:"delay_ms"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.DelayMs <= 0 {
		body.DelayMs = 2500
	}
	_, err := h.pool.Exec(r.Context(), `
		UPDATE emulator_chaos_config SET mode = $1, delay_ms = $2, updated_at = NOW() WHERE id = 1
	`, body.Mode, body.DelayMs)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	cfg, _ := h.getChaosConfig(r.Context())
	writeJSON(w, http.StatusOK, cfg)
}

func (h *Handler) ListExecutions(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT business_key, execution_count, first_operation_id, last_operation_id,
		       received_operation_ids, title, status, result_status, executed_at, created_at
		FROM emulator_executions
		ORDER BY created_at DESC
		LIMIT 200
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type execItem struct {
		BusinessKey          uuid.UUID       `json:"business_key"`
		ExecutionCount       int             `json:"execution_count"`
		FirstOperationID     uuid.UUID       `json:"first_operation_id"`
		LastOperationID      uuid.UUID       `json:"last_operation_id"`
		ReceivedOperationIDs json.RawMessage `json:"received_operation_ids"`
		Title                string          `json:"title"`
		Status               string          `json:"status"`
		ResultStatus         *string         `json:"result_status"`
		ExecutedAt           *time.Time      `json:"executed_at"`
		CreatedAt            time.Time       `json:"created_at"`
	}

	items := make([]execItem, 0)
	for rows.Next() {
		var item execItem
		if err := rows.Scan(
			&item.BusinessKey, &item.ExecutionCount, &item.FirstOperationID, &item.LastOperationID,
			&item.ReceivedOperationIDs, &item.Title, &item.Status, &item.ResultStatus, &item.ExecutedAt, &item.CreatedAt,
		); err == nil {
			items = append(items, item)
		}
	}

	var totalExecs, violations int
	_ = h.pool.QueryRow(r.Context(), `SELECT COUNT(*), COALESCE(SUM(CASE WHEN execution_count > 1 THEN 1 ELSE 0 END), 0) FROM emulator_executions`).Scan(&totalExecs, &violations)

	writeJSON(w, http.StatusOK, map[string]any{
		"summary": map[string]int{
			"total_business_operations": totalExecs,
			"duplicate_executions":      violations,
		},
		"items": items,
	})
}

func (h *Handler) GetExecution(w http.ResponseWriter, r *http.Request) {
	bk, err := uuid.Parse(chi.URLParam(r, "businessKey"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid businessKey"})
		return
	}
	var executionCount int
	var firstOp, lastOp uuid.UUID
	var ops json.RawMessage
	var title, status string
	var resultStatus *string
	var executedAt *time.Time
	err = h.pool.QueryRow(r.Context(), `
		SELECT execution_count, first_operation_id, last_operation_id, received_operation_ids,
		       title, status, result_status, executed_at
		FROM emulator_executions WHERE business_key = $1
	`, bk).Scan(&executionCount, &firstOp, &lastOp, &ops, &title, &status, &resultStatus, &executedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "execution not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"business_key":           bk,
		"execution_count":        executionCount,
		"first_operation_id":     firstOp,
		"last_operation_id":      lastOp,
		"received_operation_ids": ops,
		"title":                  title,
		"status":                 status,
		"result_status":          resultStatus,
		"executed_at":            executedAt,
	})
}

func (h *Handler) TriggerCallback(w http.ResponseWriter, r *http.Request) {
	bk, err := uuid.Parse(chi.URLParam(r, "businessKey"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid businessKey"})
		return
	}
	var lastOp uuid.UUID
	err = h.pool.QueryRow(r.Context(), `SELECT last_operation_id FROM emulator_executions WHERE business_key = $1`, bk).Scan(&lastOp)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "execution not found"})
		return
	}
	payload, _ := json.Marshal(map[string]any{"summary": "Manually re-triggered callback from emulator", "business_key": bk})
	_, err = h.pool.Exec(r.Context(), `
		INSERT INTO emulator_pending_callbacks (
			id, business_key, operation_id, external_message_id,
			result_status, result_payload, external_created_at, deliver_after
		) VALUES ($1, $2, $3, $4, 'COMPLETED', $5, NOW(), NOW())
	`, uuid.New(), bk, lastOp, "msg-"+uuid.NewString()[:8], payload)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]string{"status": "callback scheduled"})
}

func (h *Handler) Reset(w http.ResponseWriter, r *http.Request) {
	_, err := h.pool.Exec(r.Context(), `TRUNCATE TABLE emulator_pending_callbacks, emulator_executions`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	_, _ = h.pool.Exec(r.Context(), `UPDATE emulator_chaos_config SET mode = 'NORMAL', delay_ms = 2500, updated_at = NOW() WHERE id = 1`)
	writeJSON(w, http.StatusOK, map[string]string{"status": "reset"})
}

func (h *Handler) getChaosConfig(ctx context.Context) (*ChaosConfig, error) {
	var cfg ChaosConfig
	err := h.pool.QueryRow(ctx, `SELECT mode, delay_ms, updated_at FROM emulator_chaos_config WHERE id = 1`).
		Scan(&cfg.Mode, &cfg.DelayMs, &cfg.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &cfg, nil
}

func ctxWithTimeout(parent context.Context) context.Context {
	return parent
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
