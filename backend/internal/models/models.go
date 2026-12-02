package models

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

type User struct {
	ID          uuid.UUID `json:"id"`
	Username    string    `json:"username"`
	DisplayName string    `json:"display_name"`
	Role        string    `json:"role"`
	CreatedAt   time.Time `json:"created_at"`
}

type Task struct {
	ID                           uuid.UUID       `json:"id"`
	InitiatorID                  uuid.UUID       `json:"initiator_id"`
	InitiatorName                string          `json:"initiator_name,omitempty"`
	IdempotencyKey               string          `json:"idempotency_key"`
	Title                        string          `json:"title"`
	Payload                      json.RawMessage `json:"payload"`
	DeliveryStatus               string          `json:"delivery_status"`
	InitiatorDisplayStatus       string          `json:"initiator_display_status"`
	InitiatorDisplayTone         string          `json:"initiator_display_tone"`
	RequiresInitiatorAction      bool            `json:"requires_initiator_action"`
	HasActualResult              bool            `json:"has_actual_result"`
	ActualResultStatus           *string         `json:"actual_result_status,omitempty"`
	ActualResultPayload          json.RawMessage `json:"actual_result_payload,omitempty"`
	LastResultReceivedAt         *time.Time      `json:"last_result_received_at,omitempty"`
	LastResultExternalCreatedAt  *time.Time      `json:"last_result_external_created_at,omitempty"`
	NextRetryAt                  *time.Time      `json:"next_retry_at,omitempty"`
	RetryCount                   int             `json:"retry_count"`
	LastError                    *string         `json:"last_error,omitempty"`
	OperatorNote                 *string         `json:"operator_note,omitempty"`
	ClosedByOperatorID           *uuid.UUID      `json:"closed_by_operator_id,omitempty"`
	ClosedAt                     *time.Time      `json:"closed_at,omitempty"`
	CreatedAt                    time.Time       `json:"created_at"`
	UpdatedAt                    time.Time       `json:"updated_at"`
}

type DispatchOperation struct {
	OperationID   uuid.UUID  `json:"operation_id"`
	TaskID        uuid.UUID  `json:"task_id"`
	AttemptNumber int        `json:"attempt_number"`
	TriggerType   string     `json:"trigger_type"`
	Status        string     `json:"status"`
	HTTPStatus    *int       `json:"http_status,omitempty"`
	ErrorMessage  *string    `json:"error_message,omitempty"`
	CreatedAt     time.Time  `json:"created_at"`
	CompletedAt   *time.Time `json:"completed_at,omitempty"`
}

type IncomingResult struct {
	ID                uuid.UUID       `json:"id"`
	TaskID            uuid.UUID       `json:"task_id"`
	OperationID       *uuid.UUID      `json:"operation_id,omitempty"`
	ExternalMessageID string          `json:"external_message_id"`
	ResultStatus      string          `json:"result_status"`
	ResultPayload     json.RawMessage `json:"result_payload"`
	ExternalCreatedAt time.Time       `json:"external_created_at"`
	ReceivedAt        time.Time       `json:"received_at"`
	IsDuplicate       bool            `json:"is_duplicate"`
	AppliedAsCurrent  bool            `json:"applied_as_current"`
}

type AuditLog struct {
	ID        int64           `json:"id"`
	TaskID    uuid.UUID       `json:"task_id"`
	ActorID   *uuid.UUID      `json:"actor_id,omitempty"`
	ActorRole string          `json:"actor_role"`
	Action    string          `json:"action"`
	Details   json.RawMessage `json:"details"`
	CreatedAt time.Time       `json:"created_at"`
}

func ComputeInitiatorView(deliveryStatus string, hasActualResult bool) (label string, tone string, requiresAction bool) {
	switch deliveryStatus {
	case "ACCEPTED":
		// D02: Green "Выполнено" as soon as external system confirmed receipt
		return "Выполнено", "green", false
	case "MANUALLY_CLOSED":
		return "Выполнено", "green", false
	case "FAILED_PERMANENT":
		return "Требует уточнения", "red", true
	case "NEW", "DISPATCHING", "RETRYING":
		if hasActualResult {
			return "Выполнено", "green", false
		}
		return "В обработке", "amber", false
	default:
		return "В обработке", "amber", false
	}
}
