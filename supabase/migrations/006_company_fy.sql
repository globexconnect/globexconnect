-- The financial year the company portal works in. Finance screens and
-- reports open on it; admins change it on the Company page.
ALTER TABLE company ADD COLUMN IF NOT EXISTS current_fy VARCHAR(7)
    CHECK (current_fy IS NULL OR current_fy ~ '^[0-9]{4}-[0-9]{2}$');
