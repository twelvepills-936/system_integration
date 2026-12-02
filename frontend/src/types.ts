export type Role = 'INITIATOR' | 'OPERATOR' | 'MANAGER';

export interface User {
  id: string;
  username: string;
  display_name: string;
  role: Role;
}

export interface Task {
  id: string;
  initiator_id: string;
  initiator_name?: string;
  idempotency_key: string;
  title: string;
  payload: Record<string, unknown>;
  delivery_status: 'NEW' | 'DISPATCHING' | 'RETRYING' | 'ACCEPTED' | 'FAILED_PERMANENT' | 'MANUALLY_CLOSED';
  initiator_display_status: string;
  initiator_display_tone: 'green' | 'amber' | 'red';
  requires_initiator_action: boolean;
  has_actual_result: boolean;
  actual_result_status?: string;
  actual_result_payload?: Record<string, unknown>;
  last_result_received_at?: string;
  last_result_external_created_at?: string;
  next_retry_at?: string;
  retry_count: number;
  last_error?: string;
  operator_note?: string;
  closed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface DispatchOperation {
  operation_id: string;
  task_id: string;
  attempt_number: number;
  trigger_type: 'AUTO' | 'MANUAL';
  status: string;
  http_status?: number;
  error_message?: string;
  created_at: string;
  completed_at?: string;
}

export interface IncomingResult {
  id: string;
  task_id: string;
  operation_id?: string;
  external_message_id: string;
  result_status: string;
  result_payload: Record<string, unknown>;
  external_created_at: string;
  received_at: string;
  is_duplicate: boolean;
  applied_as_current: boolean;
}

export interface AuditLog {
  id: number;
  task_id: string;
  actor_id?: string;
  actor_role: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface ReconciliationItem {
  task_id: string;
  title: string;
  app_delivery_status: string;
  has_actual_result: boolean;
  app_retry_count: number;
  in_emulator: boolean;
  emulator_execution_count: number;
  emulator_received_operations: number;
  emulator_status?: string;
  discrepancy: string;
}

export type ChaosMode =
  | 'NORMAL'
  | 'UNAVAILABLE'
  | 'DROP_RESPONSE_AFTER_EXEC'
  | 'TRANSIENT_ERROR'
  | 'PERMANENT_ERROR'
  | 'DELAY_RESULT'
  | 'DUPLICATE_AND_OUT_OF_ORDER';
