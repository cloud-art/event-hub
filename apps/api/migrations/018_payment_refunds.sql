CREATE TABLE IF NOT EXISTS payment_refunds (
    payment_id uuid PRIMARY KEY REFERENCES paid_payment_attempts(gateway_payment_id),
    operation_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    request_body text NOT NULL,
    refund_id uuid UNIQUE,
    available_at timestamptz NOT NULL DEFAULT now(),
    review_required boolean NOT NULL DEFAULT false,
    mail_available_at timestamptz NOT NULL DEFAULT now(),
    mail_sent_at timestamptz
);

-- Включаем также ранее обработанные отказы. Конфликты своевременного подтверждения сюда не попадают.
INSERT INTO payment_refunds(payment_id,request_body)
SELECT p.gateway_payment_id,json_build_object('payment_id',p.gateway_payment_id,'amount',p.request_body::json->'amount')::text
FROM gateway_notifications n JOIN paid_payment_attempts p
    ON p.gateway_payment_id::text=n.payload->'object'->>'id'
    AND p.hold_id::text=n.payload->'object'->'metadata'->>'order_id'
WHERE n.outcome IN ('refund_required_insufficient','refund_required_duplicate','refund_required_group_limit','refund_required_unsupported_mode')
    AND p.captured_at IS NOT NULL
ON CONFLICT DO NOTHING;
