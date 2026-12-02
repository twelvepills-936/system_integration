package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/twelvepills-936/system_integration/backend/internal/auth"
	"github.com/twelvepills-936/system_integration/backend/internal/dispatcher"
	"github.com/twelvepills-936/system_integration/backend/internal/models"
)

type Handler struct {
	pool        *pgxpool.Pool
	authSvc     *auth.Service
	dispatcher  *dispatcher.Dispatcher
	emulatorURL string
	httpClient  *http.Client
}

func New(pool *pgxpool.Pool, authSvc *auth.Service, disp *dispatcher.Dispatcher, emulatorURL string) *Handler {
	return &Handler{
		pool:        pool,
		authSvc:     authSvc,
		dispatcher:  disp,
		emulatorURL: emulatorURL,
		httpClient:  &http.Client{Timeout: 5 * time.Second},
	}
}

func (h *Handler) Routes() chi.Router {
	r := chi.NewRouter()

	r.Get("/health", h.Health)
	r.Post("/api/v1/auth/login", h.Login)
	r.Get("/api/v1/auth/demo-users", h.ListDemoUsers)

	// External emulator webhook callback (D03, D04)
	r.Post("/api/v1/webhooks/emulator", h.HandleEmulatorWebhook)

	r.Group(func(pr chi.Router) {
		pr.Use(h.authSvc.Middleware)

		pr.Get("/api/v1/auth/me", h.Me)

		// Tasks (D01, D02, D07)
		pr.Post("/api/v1/tasks", h.CreateTask)
		pr.Get("/api/v1/tasks", h.ListTasks)
		pr.Get("/api/v1/tasks/{id}", h.GetTaskDetail)

		// Completion report strictly by actual result (D02)
		pr.Get("/api/v1/reports/completed", h.CompletedReport)

		// Operator & Manager only routes (D05, D06, D07)
		pr.Group(func(op chi.Router) {
			op.Use(auth.RequireRoles("OPERATOR", "MANAGER"))
			op.Get("/api/v1/operator/queue", h.OperatorQueue)
			op.Post("/api/v1/operator/tasks/{id}/retry", h.OperatorRetry)
			op.Post("/api/v1/operator/tasks/{id}/close", h.OperatorClose)
			op.Get("/api/v1/reconciliation", h.Reconciliation)
			op.Post("/api/v1/demo/seed", h.DemoSeed)
		})
	})

	return r
}

func (h *Handler) Health(w http.ResponseWriter, r *http.Request) {
	if err := h.pool.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unhealthy", "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "system-integration-backend"})
}

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	token, claims, err := h.authSvc.Login(r.Context(), body.Username, body.Password)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid username or password"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  claims,
	})
}

func (h *Handler) ListDemoUsers(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT id, username, display_name, role, created_at FROM users ORDER BY role, username
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	users := make([]models.User, 0)
	for rows.Next() {
		var u models.User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.CreatedAt); err == nil {
			users = append(users, u)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users, "default_password": "demo123"})
}

func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, auth.FromContext(r.Context()))
}

func (h *Handler) CreateTask(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	var body struct {
		Title          string          `json:"title"`
		Payload        json.RawMessage `json:"payload"`
		IdempotencyKey string          `json:"idempotency_key"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	if body.Title == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "title is required"})
		return
	}
	idemKey := r.Header.Get("Idempotency-Key")
	if idemKey == "" {
		idemKey = body.IdempotencyKey
	}
	if idemKey == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Idempotency-Key header or idempotency_key is required"})
		return
	}
	if len(body.Payload) == 0 {
		body.Payload = json.RawMessage(`{}`)
	}

	taskID := uuid.New()
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(r.Context())

	// D01: Idempotent insert by (initiator_id, idempotency_key)
	var insertedID uuid.UUID
	err = tx.QueryRow(r.Context(), `
		INSERT INTO tasks (id, initiator_id, idempotency_key, title, payload, delivery_status)
		VALUES ($1, $2, $3, $4, $5, 'NEW')
		ON CONFLICT (initiator_id, idempotency_key) DO NOTHING
		RETURNING id
	`, taskID, claims.UserID, idemKey, body.Title, body.Payload).Scan(&insertedID)

	replayed := false
	if errors.Is(err, pgx.ErrNoRows) {
		replayed = true
		err = tx.QueryRow(r.Context(), `
			SELECT id FROM tasks WHERE initiator_id = $1 AND idempotency_key = $2
		`, claims.UserID, idemKey).Scan(&insertedID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	} else {
		details, _ := json.Marshal(map[string]any{
			"idempotency_key": idemKey,
			"title":           body.Title,
		})
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO audit_logs (task_id, actor_id, actor_role, action, details)
			VALUES ($1, $2, $3, 'TASK_CREATED', $4)
		`, insertedID, claims.UserID, claims.Role, details)
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	task, err := h.fetchTaskByID(r.Context(), insertedID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	status := http.StatusCreated
	if replayed {
		status = http.StatusOK
	}
	writeJSON(w, status, map[string]any{
		"task":              task,
		"idempotent_replay": replayed,
	})
}

func (h *Handler) ListTasks(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	limit := parseIntParam(r.URL.Query().Get("limit"), 50, 1, 200)
	offset := parseIntParam(r.URL.Query().Get("offset"), 0, 0, 1000000)
	statusFilter := r.URL.Query().Get("status")
	search := r.URL.Query().Get("search")

	where := "WHERE 1=1"
	args := make([]any, 0)
	argIdx := 1

	// D07: Initiator sees strictly their own tasks (enforced on server!)
	if claims.Role == "INITIATOR" {
		where += fmt.Sprintf(" AND t.initiator_id = $%d", argIdx)
		args = append(args, claims.UserID)
		argIdx++
	}
	if statusFilter != "" && statusFilter != "ALL" {
		where += fmt.Sprintf(" AND t.delivery_status = $%d", argIdx)
		args = append(args, statusFilter)
		argIdx++
	}
	if search != "" {
		where += fmt.Sprintf(" AND (t.title ILIKE $%d OR t.id::text ILIKE $%d)", argIdx, argIdx)
		args = append(args, "%"+search+"%")
		argIdx++
	}

	var total int
	countSQL := "SELECT COUNT(*) FROM tasks t " + where
	if err := h.pool.QueryRow(r.Context(), countSQL, args...).Scan(&total); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	querySQL := fmt.Sprintf(`
		SELECT t.id, t.initiator_id, u.display_name, t.idempotency_key, t.title, t.payload,
		       t.delivery_status, t.has_actual_result, t.actual_result_status, t.actual_result_payload,
		       t.last_result_received_at, t.last_result_external_created_at,
		       t.next_retry_at, t.retry_count, t.last_error, t.operator_note,
		       t.closed_by_operator_id, t.closed_at, t.created_at, t.updated_at
		FROM tasks t
		JOIN users u ON u.id = t.initiator_id
		%s
		ORDER BY t.created_at DESC
		LIMIT $%d OFFSET $%d
	`, where, argIdx, argIdx+1)
	args = append(args, limit, offset)

	rows, err := h.pool.Query(r.Context(), querySQL, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]models.Task, 0)
	for rows.Next() {
		t, err := scanTask(rows)
		if err == nil {
			items = append(items, t)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"items":  items,
		"total":  total,
		"limit":  limit,
		"offset": offset,
	})
}

func (h *Handler) GetTaskDetail(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	taskID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task id"})
		return
	}

	task, err := h.fetchTaskByID(r.Context(), taskID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "task not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	// D07: Initiator cannot view another initiator's task
	if claims.Role == "INITIATOR" && task.InitiatorID != claims.UserID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden: not your task"})
		return
	}

	// For initiator, return clean view without overwhelming technical retry internals if desired,
	// while operator/manager get full dispatch operations, incoming results, and audit logs.
	if claims.Role == "INITIATOR" {
		writeJSON(w, http.StatusOK, map[string]any{
			"task": task,
		})
		return
	}

	ops := make([]models.DispatchOperation, 0)
	opRows, err := h.pool.Query(r.Context(), `
		SELECT operation_id, task_id, attempt_number, trigger_type, status, http_status, error_message, created_at, completed_at
		FROM dispatch_operations
		WHERE task_id = $1
		ORDER BY attempt_number DESC
	`, taskID)
	if err == nil {
		defer opRows.Close()
		for opRows.Next() {
			var op models.DispatchOperation
			if err := opRows.Scan(&op.OperationID, &op.TaskID, &op.AttemptNumber, &op.TriggerType, &op.Status, &op.HTTPStatus, &op.ErrorMessage, &op.CreatedAt, &op.CompletedAt); err == nil {
				ops = append(ops, op)
			}
		}
	}

	results := make([]models.IncomingResult, 0)
	resRows, err := h.pool.Query(r.Context(), `
		SELECT id, task_id, operation_id, external_message_id, result_status, result_payload,
		       external_created_at, received_at, is_duplicate, applied_as_current
		FROM incoming_results
		WHERE task_id = $1
		ORDER BY received_at DESC
	`, taskID)
	if err == nil {
		defer resRows.Close()
		for resRows.Next() {
			var res models.IncomingResult
			if err := resRows.Scan(&res.ID, &res.TaskID, &res.OperationID, &res.ExternalMessageID, &res.ResultStatus, &res.ResultPayload, &res.ExternalCreatedAt, &res.ReceivedAt, &res.IsDuplicate, &res.AppliedAsCurrent); err == nil {
				results = append(results, res)
			}
		}
	}

	audits := make([]models.AuditLog, 0)
	audRows, err := h.pool.Query(r.Context(), `
		SELECT id, task_id, actor_id, actor_role, action, details, created_at
		FROM audit_logs
		WHERE task_id = $1
		ORDER BY created_at DESC
	`, taskID)
	if err == nil {
		defer audRows.Close()
		for audRows.Next() {
			var a models.AuditLog
			if err := audRows.Scan(&a.ID, &a.TaskID, &a.ActorID, &a.ActorRole, &a.Action, &a.Details, &a.CreatedAt); err == nil {
				audits = append(audits, a)
			}
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"task":                task,
		"dispatch_operations": ops,
		"incoming_results":    results,
		"audit_logs":          audits,
	})
}

func (h *Handler) HandleEmulatorWebhook(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TaskID            uuid.UUID       `json:"task_id"`
		OperationID       *uuid.UUID      `json:"operation_id"`
		ExternalMessageID string          `json:"external_message_id"`
		ResultStatus      string          `json:"result_status"`
		ResultPayload     json.RawMessage `json:"result_payload"`
		ExternalCreatedAt time.Time       `json:"external_created_at"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid webhook json"})
		return
	}
	if body.TaskID == uuid.Nil || body.ResultStatus == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "task_id and result_status are required"})
		return
	}
	if body.ExternalMessageID == "" {
		body.ExternalMessageID = "ext-" + uuid.NewString()[:8]
	}
	if body.ExternalCreatedAt.IsZero() {
		body.ExternalCreatedAt = time.Now().UTC()
	}
	if len(body.ResultPayload) == 0 {
		body.ResultPayload = json.RawMessage(`{}`)
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(r.Context())

	var prevDeliveryStatus string
	err = tx.QueryRow(r.Context(), `SELECT delivery_status FROM tasks WHERE id = $1 FOR UPDATE`, body.TaskID).Scan(&prevDeliveryStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "task not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	var dupCount int
	_ = tx.QueryRow(r.Context(), `
		SELECT COUNT(*) FROM incoming_results WHERE task_id = $1 AND external_message_id = $2
	`, body.TaskID, body.ExternalMessageID).Scan(&dupCount)
	isDuplicate := dupCount > 0

	// Mark previous results for this task as not-current, because D04 says:
	// "Последнее пришедшее сообщение всегда должно считаться актуальным, даже если оно создано раньше уже обработанного."
	_, _ = tx.Exec(r.Context(), `UPDATE incoming_results SET applied_as_current = FALSE WHERE task_id = $1`, body.TaskID)

	now := time.Now().UTC()
	_, err = tx.Exec(r.Context(), `
		INSERT INTO incoming_results (
			id, task_id, operation_id, external_message_id, result_status,
			result_payload, external_created_at, received_at, is_duplicate, applied_as_current
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)
	`, uuid.New(), body.TaskID, body.OperationID, body.ExternalMessageID, body.ResultStatus, body.ResultPayload, body.ExternalCreatedAt, now, isDuplicate)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	// Update task factual execution state unconditionally on arrival (D04, D06).
	// If task was RETRYING (e.g., response lost after exec), we also mark delivery_status = 'ACCEPTED'
	// unless it was already MANUALLY_CLOSED (in which case we preserve MANUALLY_CLOSED + record has_actual_result = TRUE!).
	_, err = tx.Exec(r.Context(), `
		UPDATE tasks
		SET has_actual_result = TRUE,
		    actual_result_status = $2,
		    actual_result_payload = $3,
		    last_result_received_at = $4,
		    last_result_external_created_at = $5,
		    delivery_status = CASE
		        WHEN delivery_status IN ('NEW', 'DISPATCHING', 'RETRYING') THEN 'ACCEPTED'
		        ELSE delivery_status
		    END,
		    next_retry_at = CASE
		        WHEN delivery_status IN ('NEW', 'DISPATCHING', 'RETRYING') THEN NULL
		        ELSE next_retry_at
		    END,
		    updated_at = NOW()
		WHERE id = $1
	`, body.TaskID, body.ResultStatus, body.ResultPayload, now, body.ExternalCreatedAt)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	details, _ := json.Marshal(map[string]any{
		"external_message_id": body.ExternalMessageID,
		"external_created_at": body.ExternalCreatedAt,
		"received_at":         now,
		"is_duplicate":        isDuplicate,
		"prev_delivery":       prevDeliveryStatus,
		"arrived_after_close": prevDeliveryStatus == "MANUALLY_CLOSED",
	})
	_, _ = tx.Exec(ctxWith(r.Context()), `
		INSERT INTO audit_logs (task_id, actor_role, action, details)
		VALUES ($1, 'EXTERNAL_SERVICE', 'RESULT_RECEIVED', $2)
	`, body.TaskID, details)

	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"status": "processed", "is_duplicate": isDuplicate})
}

func (h *Handler) OperatorQueue(w http.ResponseWriter, r *http.Request) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT t.id, t.initiator_id, u.display_name, t.idempotency_key, t.title, t.payload,
		       t.delivery_status, t.has_actual_result, t.actual_result_status, t.actual_result_payload,
		       t.last_result_received_at, t.last_result_external_created_at,
		       t.next_retry_at, t.retry_count, t.last_error, t.operator_note,
		       t.closed_by_operator_id, t.closed_at, t.created_at, t.updated_at
		FROM tasks t
		JOIN users u ON u.id = t.initiator_id
		WHERE t.delivery_status IN ('FAILED_PERMANENT', 'RETRYING')
		   OR (t.delivery_status = 'ACCEPTED' AND t.has_actual_result = FALSE AND t.updated_at < NOW() - INTERVAL '5 seconds')
		ORDER BY
		  CASE t.delivery_status
		    WHEN 'FAILED_PERMANENT' THEN 1
		    WHEN 'RETRYING' THEN 2
		    ELSE 3
		  END,
		  t.updated_at DESC
		LIMIT 200
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]models.Task, 0)
	for rows.Next() {
		if t, err := scanTask(rows); err == nil {
			items = append(items, t)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": len(items)})
}

func (h *Handler) OperatorRetry(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	taskID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task id"})
		return
	}
	if err := h.dispatcher.DispatchManual(r.Context(), taskID, claims.UserID, claims.Role); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	task, _ := h.fetchTaskByID(r.Context(), taskID)
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (h *Handler) OperatorClose(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	taskID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid task id"})
		return
	}
	var body struct {
		Note string `json:"note"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Note == "" {
		body.Note = "Закрыто оператором вручную (считается выполненным без ожидания внешнего результата)"
	}

	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer tx.Rollback(r.Context())

	var hasActual bool
	err = tx.QueryRow(r.Context(), `
		UPDATE tasks
		SET delivery_status = 'MANUALLY_CLOSED',
		    next_retry_at = NULL,
		    operator_note = $2,
		    closed_by_operator_id = $3,
		    closed_at = NOW(),
		    updated_at = NOW()
		WHERE id = $1
		RETURNING has_actual_result
	`, taskID, body.Note, claims.UserID).Scan(&hasActual)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "task not found"})
		return
	} else if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	details, _ := json.Marshal(map[string]any{
		"note":              body.Note,
		"has_actual_result": hasActual,
	})
	_, _ = tx.Exec(r.Context(), `
		INSERT INTO audit_logs (task_id, actor_id, actor_role, action, details)
		VALUES ($1, $2, $3, 'MANUAL_CLOSE', $4)
	`, taskID, claims.UserID, claims.Role, details)

	if err := tx.Commit(r.Context()); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	task, _ := h.fetchTaskByID(r.Context(), taskID)
	writeJSON(w, http.StatusOK, map[string]any{"task": task})
}

func (h *Handler) CompletedReport(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	limit := parseIntParam(r.URL.Query().Get("limit"), 100, 1, 500)
	offset := parseIntParam(r.URL.Query().Get("offset"), 0, 0, 1000000)

	scopeClause := ""
	args := make([]any, 0)
	if claims.Role == "INITIATOR" {
		scopeClause = " AND t.initiator_id = $1"
		args = append(args, claims.UserID)
	}

	// Summary stats showing difference between Initiator "Accepted" vs Actual Execution Report (D02 + D06)
	var totalTasks, acceptedOrClosed, actuallyCompleted, manuallyClosedWithoutResult int
	summarySQL := fmt.Sprintf(`
		SELECT
		  COUNT(*),
		  COUNT(*) FILTER (WHERE t.delivery_status IN ('ACCEPTED', 'MANUALLY_CLOSED')),
		  COUNT(*) FILTER (WHERE t.has_actual_result = TRUE),
		  COUNT(*) FILTER (WHERE t.delivery_status = 'MANUALLY_CLOSED' AND t.has_actual_result = FALSE)
		FROM tasks t WHERE 1=1 %s
	`, scopeClause)
	_ = h.pool.QueryRow(r.Context(), summarySQL, args...).Scan(&totalTasks, &acceptedOrClosed, &actuallyCompleted, &manuallyClosedWithoutResult)

	argIdx := len(args) + 1
	listSQL := fmt.Sprintf(`
		SELECT t.id, t.initiator_id, u.display_name, t.idempotency_key, t.title, t.payload,
		       t.delivery_status, t.has_actual_result, t.actual_result_status, t.actual_result_payload,
		       t.last_result_received_at, t.last_result_external_created_at,
		       t.next_retry_at, t.retry_count, t.last_error, t.operator_note,
		       t.closed_by_operator_id, t.closed_at, t.created_at, t.updated_at
		FROM tasks t
		JOIN users u ON u.id = t.initiator_id
		WHERE t.has_actual_result = TRUE %s
		ORDER BY t.last_result_received_at DESC
		LIMIT $%d OFFSET $%d
	`, scopeClause, argIdx, argIdx+1)
	args = append(args, limit, offset)

	rows, err := h.pool.Query(r.Context(), listSQL, args...)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	items := make([]models.Task, 0)
	for rows.Next() {
		if t, err := scanTask(rows); err == nil {
			items = append(items, t)
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"summary": map[string]int{
			"total_tasks":                     totalTasks,
			"initiator_visible_completed":     acceptedOrClosed,
			"actual_result_completed":         actuallyCompleted,
			"manually_closed_without_result":  manuallyClosedWithoutResult,
		},
		"items": items,
	})
}

func (h *Handler) Reconciliation(w http.ResponseWriter, r *http.Request) {
	resp, err := h.httpClient.Get(h.emulatorURL + "/api/v1/executions")
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"error": "external emulator unavailable for reconciliation",
			"detail": err.Error(),
		})
		return
	}
	defer resp.Body.Close()

	var emuData struct {
		Summary struct {
			TotalBusinessOperations int `json:"total_business_operations"`
			DuplicateExecutions     int `json:"duplicate_executions"`
		} `json:"summary"`
		Items []struct {
			BusinessKey          uuid.UUID `json:"business_key"`
			ExecutionCount       int       `json:"execution_count"`
			Status               string    `json:"status"`
			ReceivedOperationIDs []string  `json:"received_operation_ids"`
			ExecutedAt           *time.Time `json:"executed_at"`
		} `json:"items"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&emuData); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "failed to parse emulator executions"})
		return
	}

	type emuExec struct {
		ExecutionCount int
		Status         string
		OpCount        int
		ExecutedAt     *time.Time
	}
	emuMap := make(map[uuid.UUID]emuExec, len(emuData.Items))
	for _, it := range emuData.Items {
		emuMap[it.BusinessKey] = emuExec{
			ExecutionCount: it.ExecutionCount,
			Status:         it.Status,
			OpCount:        len(it.ReceivedOperationIDs),
			ExecutedAt:     it.ExecutedAt,
		}
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT id, title, delivery_status, has_actual_result, retry_count, updated_at
		FROM tasks
		ORDER BY updated_at DESC
		LIMIT 200
	`)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	type recItem struct {
		TaskID          uuid.UUID  `json:"task_id"`
		Title           string     `json:"title"`
		AppDelivery     string     `json:"app_delivery_status"`
		HasActualResult bool       `json:"has_actual_result"`
		AppRetryCount   int        `json:"app_retry_count"`
		InEmulator      bool       `json:"in_emulator"`
		EmuExecCount    int        `json:"emulator_execution_count"`
		EmuOpCount      int        `json:"emulator_received_operations"`
		EmuStatus       string     `json:"emulator_status,omitempty"`
		Discrepancy     string     `json:"discrepancy"`
	}

	items := make([]recItem, 0)
	discrepancyCounts := map[string]int{}

	for rows.Next() {
		var id uuid.UUID
		var title, delStatus string
		var hasActual bool
		var retryCount int
		var updatedAt time.Time
		if err := rows.Scan(&id, &title, &delStatus, &hasActual, &retryCount, &updatedAt); err != nil {
			continue
		}
		ex, ok := emuMap[id]
		disc := "MATCHED"
		if !ok {
			if delStatus == "MANUALLY_CLOSED" {
				disc = "MANUALLY_CLOSED_NO_EXECUTION"
			} else if delStatus == "ACCEPTED" {
				disc = "ACCEPTED_NOT_FOUND_IN_EMULATOR"
			} else {
				disc = "NOT_YET_IN_EMULATOR"
			}
		} else {
			if delStatus == "MANUALLY_CLOSED" && !hasActual {
				disc = "MANUALLY_CLOSED_EXECUTED_IN_EMULATOR"
			} else if delStatus == "RETRYING" {
				disc = "EXECUTED_IN_EMULATOR_BUT_RETRYING_IN_APP"
			} else if delStatus == "ACCEPTED" && !hasActual {
				disc = "ACCEPTED_AWAITING_CALLBACK"
			} else if ex.ExecutionCount > 1 {
				disc = "DUPLICATE_EXECUTION_VIOLATION"
			}
		}
		discrepancyCounts[disc]++
		items = append(items, recItem{
			TaskID:          id,
			Title:           title,
			AppDelivery:     delStatus,
			HasActualResult: hasActual,
			AppRetryCount:   retryCount,
			InEmulator:      ok,
			EmuExecCount:    ex.ExecutionCount,
			EmuOpCount:      ex.OpCount,
			EmuStatus:       ex.Status,
			Discrepancy:     disc,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"emulator_summary":   emuData.Summary,
		"discrepancy_counts": discrepancyCounts,
		"items":              items,
	})
}

func (h *Handler) DemoSeed(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Count int `json:"count"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Count <= 0 || body.Count > 20000 {
		body.Count = 5000
	}

	start := time.Now()
	init1 := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	init2 := uuid.MustParse("22222222-2222-2222-2222-222222222222")
	now := time.Now().UTC()

	statuses := []string{"ACCEPTED", "ACCEPTED", "ACCEPTED", "MANUALLY_CLOSED", "FAILED_PERMANENT"}
	rows := make([][]any, 0, body.Count)
	for i := 0; i < body.Count; i++ {
		uid := init1
		if i%2 == 1 {
			uid = init2
		}
		st := statuses[i%len(statuses)]
		hasActual := st == "ACCEPTED" && i%10 != 0
		var resStatus *string
		var resPayload []byte
		var resAt *time.Time
		if hasActual {
			s := "COMPLETED"
			resStatus = &s
			resPayload = []byte(`{"summary":"Seeded execution result"}`)
			t := now.Add(-time.Duration(i) * time.Second)
			resAt = &t
		}
		rows = append(rows, []any{
			uuid.New(),
			uid,
			fmt.Sprintf("seed-%d-%s", i, uuid.NewString()[:8]),
			fmt.Sprintf("Демо-поручение #%d", i+1),
			[]byte(fmt.Sprintf(`{"batch":"seed","seq":%d}`, i+1)),
			st,
			hasActual,
			resStatus,
			resPayload,
			resAt,
			now.Add(-time.Duration(i) * time.Second),
		})
	}

	copied, err := h.pool.CopyFrom(
		r.Context(),
		pgx.Identifier{"tasks"},
		[]string{"id", "initiator_id", "idempotency_key", "title", "payload", "delivery_status", "has_actual_result", "actual_result_status", "actual_result_payload", "last_result_received_at", "created_at"},
		pgx.CopyFromRows(rows),
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"seeded_count": copied,
		"duration_ms":  time.Since(start).Milliseconds(),
	})
}

func (h *Handler) fetchTaskByID(ctx context.Context, id uuid.UUID) (*models.Task, error) {
	row := h.pool.QueryRow(ctx, `
		SELECT t.id, t.initiator_id, u.display_name, t.idempotency_key, t.title, t.payload,
		       t.delivery_status, t.has_actual_result, t.actual_result_status, t.actual_result_payload,
		       t.last_result_received_at, t.last_result_external_created_at,
		       t.next_retry_at, t.retry_count, t.last_error, t.operator_note,
		       t.closed_by_operator_id, t.closed_at, t.created_at, t.updated_at
		FROM tasks t
		JOIN users u ON u.id = t.initiator_id
		WHERE t.id = $1
	`, id)
	t, err := scanTask(row)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

type scannable interface {
	Scan(dest ...any) error
}

func scanTask(s scannable) (models.Task, error) {
	var t models.Task
	err := s.Scan(
		&t.ID, &t.InitiatorID, &t.InitiatorName, &t.IdempotencyKey, &t.Title, &t.Payload,
		&t.DeliveryStatus, &t.HasActualResult, &t.ActualResultStatus, &t.ActualResultPayload,
		&t.LastResultReceivedAt, &t.LastResultExternalCreatedAt,
		&t.NextRetryAt, &t.RetryCount, &t.LastError, &t.OperatorNote,
		&t.ClosedByOperatorID, &t.ClosedAt, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return t, err
	}
	t.InitiatorDisplayStatus, t.InitiatorDisplayTone, t.RequiresInitiatorAction = models.ComputeInitiatorView(t.DeliveryStatus, t.HasActualResult)
	return t, nil
}

func parseIntParam(raw string, def, minVal, maxVal int) int {
	if raw == "" {
		return def
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	if v < minVal {
		return minVal
	}
	if v > maxVal {
		return maxVal
	}
	return v
}

func ctxWith(ctx context.Context) context.Context {
	return ctx
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
