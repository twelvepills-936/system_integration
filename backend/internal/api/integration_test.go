package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/twelvepills-936/system_integration/backend/internal/api"
	"github.com/twelvepills-936/system_integration/backend/internal/auth"
	"github.com/twelvepills-936/system_integration/backend/internal/db"
	"github.com/twelvepills-936/system_integration/backend/internal/dispatcher"
	"github.com/twelvepills-936/system_integration/backend/internal/models"
)

func setupTestEnv(t *testing.T) (*pgxpool.Pool, http.Handler, *dispatcher.Dispatcher, string) {
	t.Helper()
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://si_user:si_password@127.0.0.1:15432/app_test_db?sslmode=disable"
	}
	emuURL := os.Getenv("TEST_EMULATOR_URL")
	if emuURL == "" {
		emuURL = "http://localhost:8081"
	}

	ctx := context.Background()
	pool, err := db.ConnectAndMigrate(ctx, dbURL)
	if err != nil {
		t.Skipf("skipping integration test (postgres unavailable): %v", err)
	}
	t.Cleanup(func() { pool.Close() })

	// Clean task tables before each test run
	_, err = pool.Exec(ctx, `TRUNCATE TABLE audit_logs, incoming_results, dispatch_operations, tasks`)
	if err != nil {
		t.Fatalf("truncate failed: %v", err)
	}

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	authSvc := auth.NewService(pool, "test-secret")
	disp := dispatcher.New(pool, emuURL, 100*time.Millisecond, logger)
	h := api.New(pool, authSvc, disp, emuURL)
	return pool, h.Routes(), disp, emuURL
}

func loginAs(t *testing.T, handler http.Handler, username string) string {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"username": username, "password": "demo123"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("login %s failed: %d %s", username, rec.Code, rec.Body.String())
	}
	var resp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	return resp.Token
}

func TestD01_IdempotencyAndDistinctDuplicatePayloads(t *testing.T) {
	_, handler, _, _ := setupTestEnv(t)
	tok := loginAs(t, handler, "initiator1")

	payload := `{"title":"Заявка на оплату","payload":{"amount":500}}`
	idemKey := uuid.NewString()

	// 1st click -> 201 Created
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(payload))
	req1.Header.Set("Authorization", "Bearer "+tok)
	req1.Header.Set("Idempotency-Key", idemKey)
	rec1 := httptest.NewRecorder()
	handler.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec1.Code, rec1.Body.String())
	}
	var r1 struct {
		Task             models.Task `json:"task"`
		IdempotentReplay bool        `json:"idempotent_replay"`
	}
	_ = json.Unmarshal(rec1.Body.Bytes(), &r1)
	if r1.IdempotentReplay {
		t.Fatalf("expected first request not to be replay")
	}

	// 2nd click with same Idempotency-Key (UI freeze retry) -> 200 OK, same task ID
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(payload))
	req2.Header.Set("Authorization", "Bearer "+tok)
	req2.Header.Set("Idempotency-Key", idemKey)
	rec2 := httptest.NewRecorder()
	handler.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 on replay, got %d", rec2.Code)
	}
	var r2 struct {
		Task             models.Task `json:"task"`
		IdempotentReplay bool        `json:"idempotent_replay"`
	}
	_ = json.Unmarshal(rec2.Body.Bytes(), &r2)
	if !r2.IdempotentReplay || r2.Task.ID != r1.Task.ID {
		t.Fatalf("expected idempotent replay with same task ID")
	}

	// 3rd request: identical payload, NEW Idempotency-Key -> 201 Created, NEW task ID
	req3 := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(payload))
	req3.Header.Set("Authorization", "Bearer "+tok)
	req3.Header.Set("Idempotency-Key", uuid.NewString())
	rec3 := httptest.NewRecorder()
	handler.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusCreated {
		t.Fatalf("expected 201 for distinct task, got %d", rec3.Code)
	}
	var r3 struct {
		Task models.Task `json:"task"`
	}
	_ = json.Unmarshal(rec3.Body.Bytes(), &r3)
	if r3.Task.ID == r1.Task.ID {
		t.Fatalf("expected new task ID for new Idempotency-Key")
	}
}

func TestD02_D04_D06_LastArrivedWinsAndManualCloseReportIsolation(t *testing.T) {
	_, handler, _, _ := setupTestEnv(t)
	initTok := loginAs(t, handler, "initiator1")
	opTok := loginAs(t, handler, "operator1")

	// Create task
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(`{"title":"D04/D06 test","payload":{}}`))
	req.Header.Set("Authorization", "Bearer "+initTok)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var created struct {
		Task models.Task `json:"task"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	taskID := created.Task.ID

	// Operator manually closes task (D06)
	closeReq := httptest.NewRequest(http.MethodPost, "/api/v1/operator/tasks/"+taskID.String()+"/close", bytes.NewBufferString(`{"note":"manual close"}`))
	closeReq.Header.Set("Authorization", "Bearer "+opTok)
	closeRec := httptest.NewRecorder()
	handler.ServeHTTP(closeRec, closeReq)
	if closeRec.Code != http.StatusOK {
		t.Fatalf("manual close failed: %d", closeRec.Code)
	}

	// Report must NOT include manually closed task without actual result (D02 + D06)
	repReq := httptest.NewRequest(http.MethodGet, "/api/v1/reports/completed", nil)
	repReq.Header.Set("Authorization", "Bearer "+opTok)
	repRec := httptest.NewRecorder()
	handler.ServeHTTP(repRec, repReq)
	var rep struct {
		Summary struct {
			ActualResultCompleted        int `json:"actual_result_completed"`
			ManuallyClosedWithoutResult  int `json:"manually_closed_without_result"`
		} `json:"summary"`
	}
	_ = json.Unmarshal(repRec.Body.Bytes(), &rep)
	if rep.Summary.ActualResultCompleted != 0 || rep.Summary.ManuallyClosedWithoutResult != 1 {
		t.Fatalf("unexpected report summary before webhook: %+v", rep.Summary)
	}

	// D04: Send webhook 1 with NEWER external_created_at
	now := time.Now().UTC()
	wh1, _ := json.Marshal(map[string]any{
		"task_id":             taskID,
		"external_message_id": "msg-1",
		"result_status":       "COMPLETED",
		"result_payload":      map[string]any{"version": "v1_newer_ts"},
		"external_created_at": now.Add(30 * time.Second),
	})
	whReq1 := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/emulator", bytes.NewReader(wh1))
	whRec1 := httptest.NewRecorder()
	handler.ServeHTTP(whRec1, whReq1)
	if whRec1.Code != http.StatusOK {
		t.Fatalf("webhook 1 failed: %d", whRec1.Code)
	}

	// D04: Send webhook 2 with OLDER external_created_at -> MUST win because it arrived LAST!
	wh2, _ := json.Marshal(map[string]any{
		"task_id":             taskID,
		"external_message_id": "msg-2",
		"result_status":       "COMPLETED",
		"result_payload":      map[string]any{"version": "v2_older_ts_arrived_last"},
		"external_created_at": now.Add(-60 * time.Second),
	})
	whReq2 := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/emulator", bytes.NewReader(wh2))
	whRec2 := httptest.NewRecorder()
	handler.ServeHTTP(whRec2, whReq2)
	if whRec2.Code != http.StatusOK {
		t.Fatalf("webhook 2 failed: %d", whRec2.Code)
	}

	// Check task detail: actual_result_payload must be v2_older_ts_arrived_last AND delivery_status still MANUALLY_CLOSED
	detReq := httptest.NewRequest(http.MethodGet, "/api/v1/tasks/"+taskID.String(), nil)
	detReq.Header.Set("Authorization", "Bearer "+opTok)
	detRec := httptest.NewRecorder()
	handler.ServeHTTP(detRec, detReq)
	var det struct {
		Task models.Task `json:"task"`
	}
	_ = json.Unmarshal(detRec.Body.Bytes(), &det)
	if !det.Task.HasActualResult || det.Task.DeliveryStatus != "MANUALLY_CLOSED" {
		t.Fatalf("expected has_actual_result=true and MANUALLY_CLOSED, got %v / %s", det.Task.HasActualResult, det.Task.DeliveryStatus)
	}
	if !bytes.Contains(det.Task.ActualResultPayload, []byte("v2_older_ts_arrived_last")) {
		t.Fatalf("expected last arrived message to win per D04, got %s", string(det.Task.ActualResultPayload))
	}
}

func TestD07_ServerSideRoleAndInitiatorIsolation(t *testing.T) {
	_, handler, _, _ := setupTestEnv(t)
	tok1 := loginAs(t, handler, "initiator1")
	tok2 := loginAs(t, handler, "initiator2")

	// initiator1 creates a task
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(`{"title":"Secret task 1","payload":{}}`))
	req.Header.Set("Authorization", "Bearer "+tok1)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var created struct {
		Task models.Task `json:"task"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	// initiator2 tries to view initiator1's task -> 403 Forbidden
	detReq := httptest.NewRequest(http.MethodGet, "/api/v1/tasks/"+created.Task.ID.String(), nil)
	detReq.Header.Set("Authorization", "Bearer "+tok2)
	detRec := httptest.NewRecorder()
	handler.ServeHTTP(detRec, detReq)
	if detRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when initiator2 accesses initiator1 task, got %d", detRec.Code)
	}

	// initiator1 tries to access operator queue -> 403 Forbidden
	qReq := httptest.NewRequest(http.MethodGet, "/api/v1/operator/queue", nil)
	qReq.Header.Set("Authorization", "Bearer "+tok1)
	qRec := httptest.NewRecorder()
	handler.ServeHTTP(qRec, qReq)
	if qRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when initiator1 accesses operator queue, got %d", qRec.Code)
	}
}

func TestD03_D04_D05_LiveEmulatorDropResponseAndExactlyOnce(t *testing.T) {
	pool, handler, disp, emuURL := setupTestEnv(t)
	client := &http.Client{Timeout: 3 * time.Second}
	healthResp, err := client.Get(emuURL + "/health")
	if err != nil {
		t.Skipf("skipping live emulator test (emulator unavailable): %v", err)
	}
	healthResp.Body.Close()

	// Reset emulator & set DROP_RESPONSE_AFTER_EXEC
	_, _ = client.Post(emuURL+"/api/v1/reset", "application/json", nil)
	chaosBody, _ := json.Marshal(map[string]any{"mode": "DROP_RESPONSE_AFTER_EXEC", "delay_ms": 500})
	putReq, _ := http.NewRequest(http.MethodPut, emuURL+"/api/v1/chaos", bytes.NewReader(chaosBody))
	putReq.Header.Set("Content-Type", "application/json")
	putResp, err := client.Do(putReq)
	if err != nil {
		t.Fatalf("failed to set chaos mode: %v", err)
	}
	putResp.Body.Close()

	tok := loginAs(t, handler, "initiator1")
	opTok := loginAs(t, handler, "operator1")

	// Create task
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tasks", bytes.NewBufferString(`{"title":"D03 Drop Response Test","payload":{"amount":999}}`))
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var created struct {
		Task models.Task `json:"task"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &created)
	taskID := created.Task.ID

	// Dispatch attempt 1 (emulator executes, then drops response -> 504 -> backend marks RETRYING)
	ctx := context.Background()
	_ = disp.DispatchManual(ctx, taskID, uuid.MustParse("33333333-3333-3333-3333-333333333333"), "OPERATOR")

	// Switch emulator back to NORMAL and manually retry (attempt 2 -> new operation_id!)
	chaosNorm, _ := json.Marshal(map[string]any{"mode": "NORMAL", "delay_ms": 500})
	putReq2, _ := http.NewRequest(http.MethodPut, emuURL+"/api/v1/chaos", bytes.NewReader(chaosNorm))
	putReq2.Header.Set("Content-Type", "application/json")
	putResp2, _ := client.Do(putReq2)
	putResp2.Body.Close()

	// Operator retries
	retReq := httptest.NewRequest(http.MethodPost, "/api/v1/operator/tasks/"+taskID.String()+"/retry", nil)
	retReq.Header.Set("Authorization", "Bearer "+opTok)
	retRec := httptest.NewRecorder()
	handler.ServeHTTP(retRec, retReq)
	if retRec.Code != http.StatusOK {
		t.Fatalf("manual retry failed: %d %s", retRec.Code, retRec.Body.String())
	}

	// Verify 2 distinct operation_ids in backend
	var opCount int
	_ = pool.QueryRow(ctx, `SELECT COUNT(DISTINCT operation_id) FROM dispatch_operations WHERE task_id = $1`, taskID).Scan(&opCount)
	if opCount < 2 {
		t.Fatalf("expected at least 2 distinct operation_ids (D04), got %d", opCount)
	}

	// Independently verify in emulator that execution_count == 1 (D03 + D08)!
	exResp, err := client.Get(emuURL + "/api/v1/executions/" + taskID.String())
	if err != nil {
		t.Fatalf("failed to query emulator execution: %v", err)
	}
	defer exResp.Body.Close()
	var ex struct {
		ExecutionCount       int      `json:"execution_count"`
		ReceivedOperationIDs []string `json:"received_operation_ids"`
	}
	_ = json.NewDecoder(exResp.Body).Decode(&ex)
	if ex.ExecutionCount != 1 {
		t.Fatalf("D03 violation: expected execution_count=1, got %d", ex.ExecutionCount)
	}
	if len(ex.ReceivedOperationIDs) < 2 {
		t.Fatalf("expected >= 2 received_operation_ids in emulator, got %v", ex.ReceivedOperationIDs)
	}
}
