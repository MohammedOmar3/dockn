-- docknAI: what it may read, saved chats, drafts waiting for the user, and monthly spending.
CREATE TABLE ai_settings (
    user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    read_tasks   BOOLEAN NOT NULL DEFAULT TRUE,
    read_notes   BOOLEAN NOT NULL DEFAULT TRUE,
    read_journal BOOLEAN NOT NULL DEFAULT TRUE,
    read_boards  BOOLEAN NOT NULL DEFAULT TRUE,
    web_search   BOOLEAN NOT NULL DEFAULT TRUE,
    model        TEXT    NOT NULL DEFAULT 'fast' CHECK (model IN ('fast', 'thorough'))
);

CREATE TABLE ai_chats (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    -- Short names the model uses for items ("t1"), each with the kind and id. Never item contents.
    refs       JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ai_chats_user ON ai_chats (user_id, updated_at DESC);

CREATE TABLE ai_messages (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id    UUID NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
    seq        BIGINT GENERATED ALWAYS AS IDENTITY,
    role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    parts      JSONB NOT NULL DEFAULT '[]',
    -- Which sources the answer was built from, so switching one off also covers old answers.
    used       TEXT[] NOT NULL DEFAULT '{}',
    status     TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('running', 'done', 'stopped', 'failed', 'limit')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ai_messages_chat ON ai_messages (chat_id, seq);
CREATE UNIQUE INDEX idx_ai_messages_one_running ON ai_messages (chat_id) WHERE status = 'running';

CREATE TABLE ai_drafts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    chat_id    UUID NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content    JSONB NOT NULL,
    state      TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'applied', 'cancelled', 'undone')),
    result     JSONB,
    -- Old values, kept for 24 hours so the change can be taken back.
    undo       JSONB,
    applied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ai_drafts_chat ON ai_drafts (chat_id);

CREATE TABLE ai_usage (
    user_id     UUID   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month       DATE   NOT NULL,
    used_micros BIGINT NOT NULL DEFAULT 0 CHECK (used_micros >= 0),
    PRIMARY KEY (user_id, month)
);
