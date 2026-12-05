CREATE TABLE IF NOT EXISTS bitrix_staff_links (
    bitrix_user_id bigint PRIMARY KEY CHECK (bitrix_user_id > 0),
    account_id bigint NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE
);
