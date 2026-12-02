-- Сохраняем исходные байты POST, а не jsonb: шлюз сравнивает хеш тела запроса.
ALTER TABLE paid_payment_attempts
    ADD COLUMN IF NOT EXISTS request_body text,
    ADD COLUMN IF NOT EXISTS gateway_payment_id uuid UNIQUE,
    ADD COLUMN IF NOT EXISTS creation_response jsonb;
