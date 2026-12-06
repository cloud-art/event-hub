-- Старый отказ не доказывает согласия на отмену уже оплаченных мест.
ALTER TABLE paid_hold_requests ADD COLUMN IF NOT EXISTS accepted_paid_outcome text
    CHECK (accepted_paid_outcome IN ('cancel_full_refund', 'cancel_no_refund', 'keep_paid_group'));
