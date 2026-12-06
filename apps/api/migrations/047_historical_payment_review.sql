CREATE TABLE IF NOT EXISTS historical_payment_review (
    kind text NOT NULL,
    candidate uuid NOT NULL,
    approval text NOT NULL,
    checked_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    result text NOT NULL,
    facts jsonb NOT NULL,
    refund_operation uuid REFERENCES payment_refunds(operation_key),
    PRIMARY KEY (kind, candidate, approval, result)
);
