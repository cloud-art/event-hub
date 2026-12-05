ALTER TABLE accounts ADD COLUMN IF NOT EXISTS verification_lang text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS verification_return_path text;
