-- Appearance preferences and the Pro flag (no billing yet).
ALTER TABLE users
    ADD COLUMN theme  TEXT    NOT NULL DEFAULT 'lyngen',
    ADD COLUMN mode   TEXT    NOT NULL DEFAULT 'dark' CHECK (mode IN ('light', 'dark', 'system')),
    ADD COLUMN cover  TEXT,
    ADD COLUMN is_pro BOOLEAN NOT NULL DEFAULT FALSE;
