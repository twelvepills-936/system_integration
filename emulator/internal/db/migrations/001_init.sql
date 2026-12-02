-- 001_init.sql for emulator_db

CREATE TABLE IF NOT EXISTS emulator_executions (
    business_key UUID PRIMARY KEY,
    execution_count INT NOT NULL DEFAULT 1,
    first_operation_id UUID NOT NULL,
    last_operation_id UUID NOT NULL,
    received_operation_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    title TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL CHECK (status IN ('ACCEPTED_PENDING_EXEC', 'EXECUTED', 'REJECTED')),
    result_status TEXT,
    result_payload JSONB,
    executed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emulator_exec_created
    ON emulator_executions (created_at DESC);

CREATE TABLE IF NOT EXISTS emulator_chaos_config (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    mode TEXT NOT NULL DEFAULT 'NORMAL' CHECK (
        mode IN (
            'NORMAL',
            'UNAVAILABLE',
            'DROP_RESPONSE_AFTER_EXEC',
            'TRANSIENT_ERROR',
            'PERMANENT_ERROR',
            'DELAY_RESULT',
            'DUPLICATE_AND_OUT_OF_ORDER'
        )
    ),
    delay_ms INT NOT NULL DEFAULT 2500,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO emulator_chaos_config (id, mode, delay_ms)
VALUES (1, 'NORMAL', 2500)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS emulator_pending_callbacks (
    id UUID PRIMARY KEY,
    business_key UUID NOT NULL REFERENCES emulator_executions(business_key) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    external_message_id TEXT NOT NULL,
    result_status TEXT NOT NULL,
    result_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    external_created_at TIMESTAMPTZ NOT NULL,
    deliver_after TIMESTAMPTZ NOT NULL,
    delivered BOOLEAN NOT NULL DEFAULT FALSE,
    attempts INT NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emulator_callbacks_due
    ON emulator_pending_callbacks (deliver_after)
    WHERE delivered = FALSE;
