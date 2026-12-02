-- 001_init.sql for app_db

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('INITIATOR', 'OPERATOR', 'MANAGER')),
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tasks (
    id UUID PRIMARY KEY,
    initiator_id UUID NOT NULL REFERENCES users(id),
    idempotency_key TEXT NOT NULL,
    title TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    delivery_status TEXT NOT NULL CHECK (
        delivery_status IN (
            'NEW',
            'DISPATCHING',
            'RETRYING',
            'ACCEPTED',
            'FAILED_PERMANENT',
            'MANUALLY_CLOSED'
        )
    ),
    has_actual_result BOOLEAN NOT NULL DEFAULT FALSE,
    actual_result_status TEXT,
    actual_result_payload JSONB,
    last_result_received_at TIMESTAMPTZ,
    last_result_external_created_at TIMESTAMPTZ,
    next_retry_at TIMESTAMPTZ,
    retry_count INT NOT NULL DEFAULT 0,
    last_error TEXT,
    operator_note TEXT,
    closed_by_operator_id UUID REFERENCES users(id),
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tasks_initiator_idempotency UNIQUE (initiator_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_tasks_dispatch_queue
    ON tasks (next_retry_at)
    WHERE delivery_status IN ('NEW', 'RETRYING');

CREATE INDEX IF NOT EXISTS idx_tasks_initiator_created
    ON tasks (initiator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tasks_delivery_status_created
    ON tasks (delivery_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tasks_actual_result
    ON tasks (has_actual_result, last_result_received_at DESC)
    WHERE has_actual_result = TRUE;

CREATE INDEX IF NOT EXISTS idx_tasks_operator_queue
    ON tasks (updated_at DESC)
    WHERE delivery_status IN ('FAILED_PERMANENT', 'RETRYING')
       OR (delivery_status = 'ACCEPTED' AND has_actual_result = FALSE);

CREATE TABLE IF NOT EXISTS dispatch_operations (
    operation_id UUID PRIMARY KEY,
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    attempt_number INT NOT NULL,
    trigger_type TEXT NOT NULL CHECK (trigger_type IN ('AUTO', 'MANUAL')),
    status TEXT NOT NULL CHECK (
        status IN (
            'STARTED',
            'ACCEPTED',
            'TRANSIENT_ERROR',
            'PERMANENT_ERROR',
            'RESPONSE_LOST'
        )
    ),
    http_status INT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dispatch_ops_task_id
    ON dispatch_operations (task_id, attempt_number DESC);

CREATE TABLE IF NOT EXISTS incoming_results (
    id UUID PRIMARY KEY,
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    operation_id UUID,
    external_message_id TEXT NOT NULL,
    result_status TEXT NOT NULL,
    result_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    external_created_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
    applied_as_current BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_incoming_results_task_id
    ON incoming_results (task_id, received_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users(id),
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_task_id
    ON audit_logs (task_id, created_at DESC);
