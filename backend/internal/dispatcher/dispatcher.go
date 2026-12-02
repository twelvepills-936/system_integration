package dispatcher

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Dispatcher struct {
	pool        *pgxpool.Pool
	emulatorURL string
	interval    time.Duration
	httpClient  *http.Client
	logger      *slog.Logger
}

func New(pool *pgxpool.Pool, emulatorURL string, interval time.Duration, logger *slog.Logger) *Dispatcher {
	return &Dispatcher{
		pool:        pool,
		emulatorURL: emulatorURL,
		interval:    interval,
		httpClient:  &http.Client{Timeout: 5 * time.Second},
		logger:      logger,
	}
}

func (d *Dispatcher) Run(ctx context.Context) {
	ticker := time.NewTicker(d.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			d.processBatch(ctx)
		}
	}
}

func (d *Dispatcher) processBatch(ctx context.Context) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)

	// Pick up to 10 due tasks atomically using SKIP LOCKED
	rows, err := tx.Query(ctx, `
		SELECT id, title, payload, retry_count
		FROM tasks
		WHERE delivery_status IN ('NEW', 'RETRYING')
		  AND (next_retry_at IS NULL OR next_retry_at <= NOW())
		ORDER BY created_at ASC
		LIMIT 10
		FOR UPDATE SKIP LOCKED
	`)
	if err != nil {
		return
	}

	type dueTask struct {
		ID         uuid.UUID
		Title      string
		Payload    json.RawMessage
		RetryCount int
	}
	var batch []dueTask
	for rows.Next() {
		var t dueTask
		if err := rows.Scan(&t.ID, &t.Title, &t.Payload, &t.RetryCount); err == nil {
			batch = append(batch, t)
		}
	}
	rows.Close()

	if len(batch) == 0 {
		return
	}

	for _, t := range batch {
		_, _ = tx.Exec(ctx, `UPDATE tasks SET delivery_status = 'DISPATCHING', updated_at = NOW() WHERE id = $1`, t.ID)
	}
	if err := tx.Commit(ctx); err != nil {
		return
	}

	for _, t := range batch {
		d.dispatchTask(ctx, t.ID, t.Title, t.Payload, t.RetryCount, "AUTO", nil)
	}
}

func (d *Dispatcher) DispatchManual(ctx context.Context, taskID uuid.UUID, actorID uuid.UUID, actorRole string) error {
	var title string
	var payload json.RawMessage
	var retryCount int
	var status string
	err := d.pool.QueryRow(ctx, `
		SELECT title, payload, retry_count, delivery_status FROM tasks WHERE id = $1
	`, taskID).Scan(&title, &payload, &retryCount, &status)
	if err != nil {
		return err
	}
	if status == "MANUALLY_CLOSED" {
		return errors.New("task is already manually closed")
	}

	_, _ = d.pool.Exec(ctx, `UPDATE tasks SET delivery_status = 'DISPATCHING', updated_at = NOW() WHERE id = $1`, taskID)
	d.dispatchTask(ctx, taskID, title, payload, retryCount, "MANUAL", &actorID)

	details, _ := json.Marshal(map[string]any{"trigger": "MANUAL"})
	_, _ = d.pool.Exec(ctx, `
		INSERT INTO audit_logs (task_id, actor_id, actor_role, action, details)
		VALUES ($1, $2, $3, 'MANUAL_RETRY', $4)
	`, taskID, actorID, actorRole, details)

	return nil
}

func (d *Dispatcher) dispatchTask(
	ctx context.Context,
	taskID uuid.UUID,
	title string,
	payload json.RawMessage,
	retryCount int,
	triggerType string,
	actorID *uuid.UUID,
) {
	// D04: Every send/retry attempt generates a brand new operation_id
	operationID := uuid.New()
	attemptNumber := retryCount + 1

	_, err := d.pool.Exec(ctx, `
		INSERT INTO dispatch_operations (operation_id, task_id, attempt_number, trigger_type, status)
		VALUES ($1, $2, $3, $4, 'STARTED')
	`, operationID, taskID, attemptNumber, triggerType)
	if err != nil {
		d.logger.Error("failed to insert dispatch_operation", "task_id", taskID, "error", err)
		return
	}

	reqBody, _ := json.Marshal(map[string]any{
		"business_key": taskID,
		"operation_id": operationID,
		"title":        title,
		"payload":      payload,
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.emulatorURL+"/api/v1/execute", bytes.NewReader(reqBody))
	if err != nil {
		d.markTransientFailure(ctx, taskID, operationID, retryCount, 0, err.Error())
		return
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := d.httpClient.Do(req)
	if err != nil {
		d.markTransientFailure(ctx, taskID, operationID, retryCount, 0, fmt.Sprintf("network error: %v", err))
		return
	}
	defer resp.Body.Close()
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		d.markAccepted(ctx, taskID, operationID, resp.StatusCode)
		return
	}

	// Permanent error: 4xx except 429 Too Many Requests (D05)
	if resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusTooManyRequests {
		d.markPermanentFailure(ctx, taskID, operationID, resp.StatusCode, string(bodyBytes))
		return
	}

	// Transient error: 5xx or 429 -> infinite retry with backoff (D05)
	d.markTransientFailure(ctx, taskID, operationID, retryCount, resp.StatusCode, string(bodyBytes))
}

func (d *Dispatcher) markAccepted(ctx context.Context, taskID, operationID uuid.UUID, httpStatus int) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)

	_, _ = tx.Exec(ctx, `
		UPDATE dispatch_operations
		SET status = 'ACCEPTED', http_status = $2, completed_at = NOW()
		WHERE operation_id = $1
	`, operationID, httpStatus)

	_, _ = tx.Exec(ctx, `
		UPDATE tasks
		SET delivery_status = 'ACCEPTED',
		    next_retry_at = NULL,
		    last_error = NULL,
		    updated_at = NOW()
		WHERE id = $1 AND delivery_status != 'MANUALLY_CLOSED'
	`, taskID)

	details, _ := json.Marshal(map[string]any{
		"operation_id": operationID,
		"http_status":  httpStatus,
	})
	_, _ = tx.Exec(ctx, `
		INSERT INTO audit_logs (task_id, actor_role, action, details)
		VALUES ($1, 'SYSTEM', 'EXTERNAL_ACCEPTED', $2)
	`, taskID, details)

	_ = tx.Commit(ctx)
}

func (d *Dispatcher) markTransientFailure(ctx context.Context, taskID, operationID uuid.UUID, prevRetries, httpStatus int, errMsg string) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)

	opStatus := "TRANSIENT_ERROR"
	if httpStatus == http.StatusGatewayTimeout {
		opStatus = "RESPONSE_LOST"
	}

	var statusPtr *int
	if httpStatus > 0 {
		statusPtr = &httpStatus
	}

	_, _ = tx.Exec(ctx, `
		UPDATE dispatch_operations
		SET status = $2, http_status = $3, error_message = $4, completed_at = NOW()
		WHERE operation_id = $1
	`, operationID, opStatus, statusPtr, errMsg)

	// Exponential backoff capped at 30s + small jitter (infinite retries per D05)
	expSec := math.Min(math.Pow(2, float64(prevRetries)), 30)
	jitterMs := rand.IntN(500)
	nextRetry := time.Now().UTC().Add(time.Duration(expSec*1000)*time.Millisecond + time.Duration(jitterMs)*time.Millisecond)

	_, _ = tx.Exec(ctx, `
		UPDATE tasks
		SET delivery_status = CASE WHEN delivery_status = 'MANUALLY_CLOSED' THEN 'MANUALLY_CLOSED' ELSE 'RETRYING' END,
		    retry_count = retry_count + 1,
		    next_retry_at = CASE WHEN delivery_status = 'MANUALLY_CLOSED' THEN NULL ELSE $2 END,
		    last_error = $3,
		    updated_at = NOW()
		WHERE id = $1
	`, taskID, nextRetry, errMsg)

	details, _ := json.Marshal(map[string]any{
		"operation_id":  operationID,
		"http_status":   httpStatus,
		"error":         errMsg,
		"next_retry_at": nextRetry,
	})
	_, _ = tx.Exec(ctx, `
		INSERT INTO audit_logs (task_id, actor_role, action, details)
		VALUES ($1, 'SYSTEM', 'DISPATCH_TRANSIENT_ERROR', $2)
	`, taskID, details)

	_ = tx.Commit(ctx)
}

func (d *Dispatcher) markPermanentFailure(ctx context.Context, taskID, operationID uuid.UUID, httpStatus int, errMsg string) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx)

	_, _ = tx.Exec(ctx, `
		UPDATE dispatch_operations
		SET status = 'PERMANENT_ERROR', http_status = $2, error_message = $3, completed_at = NOW()
		WHERE operation_id = $1
	`, operationID, httpStatus, errMsg)

	_, _ = tx.Exec(ctx, `
		UPDATE tasks
		SET delivery_status = 'FAILED_PERMANENT',
		    next_retry_at = NULL,
		    last_error = $2,
		    updated_at = NOW()
		WHERE id = $1 AND delivery_status != 'MANUALLY_CLOSED'
	`, taskID, errMsg)

	details, _ := json.Marshal(map[string]any{
		"operation_id": operationID,
		"http_status":  httpStatus,
		"error":        errMsg,
	})
	_, _ = tx.Exec(ctx, `
		INSERT INTO audit_logs (task_id, actor_role, action, details)
		VALUES ($1, 'SYSTEM', 'DISPATCH_PERMANENT_ERROR', $2)
	`, taskID, details)

	_ = tx.Commit(ctx)
}

// RecoverStuckDispatching resets tasks that were mid-DISPATCHING if the backend crashed/restarted (D07).
func (d *Dispatcher) RecoverStuckDispatching(ctx context.Context) {
	_, _ = d.pool.Exec(ctx, `
		UPDATE tasks
		SET delivery_status = 'RETRYING', next_retry_at = NOW(), updated_at = NOW()
		WHERE delivery_status = 'DISPATCHING'
	`)
}

var _ = pgx.ErrNoRows
