-- Photos people add to their journal or use as a cover. Bytes live in object storage.
CREATE TABLE uploads (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('journal', 'cover')),
    content_type TEXT NOT NULL,
    width        INT  NOT NULL,
    height       INT  NOT NULL,
    bytes        INT  NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_uploads_user_id ON uploads (user_id);
