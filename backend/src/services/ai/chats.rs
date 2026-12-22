//! Saved chats as the page shows them, and the user's AI settings.
use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use super::{
    drafts::{self, DraftView},
    refs::{lookup, mentioned, ItemView, Refs},
};
use crate::{
    error::{AppError, AppResult},
    models::ai::{AiModel, AiSettings, MessageStatus, Part},
};

#[derive(Debug, Serialize)]
pub struct ChatView {
    pub id: Uuid,
    pub title: String,
    pub messages: Vec<MessageView>,
    pub drafts: BTreeMap<Uuid, DraftView>,
    /// Every item the chat names, as it is right now.
    pub items: BTreeMap<String, ItemView>,
}

#[derive(Debug, Serialize)]
pub struct MessageView {
    pub id: Uuid,
    pub role: String,
    pub parts: Vec<Part>,
    pub status: MessageStatus,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct ChatEntry {
    pub id: Uuid,
    pub title: String,
    pub updated_at: DateTime<Utc>,
}

pub async fn view(pool: &PgPool, user_id: Uuid, chat_id: Uuid) -> AppResult<ChatView> {
    let chat = sqlx::query!("SELECT title, refs FROM ai_chats WHERE id = $1 AND user_id = $2", chat_id, user_id)
        .fetch_optional(pool)
        .await?
        .ok_or(AppError::NotFound)?;
    let messages: Vec<MessageView> = sqlx::query!(
        r#"SELECT id, role, parts, status AS "status: MessageStatus", created_at FROM ai_messages WHERE chat_id = $1 ORDER BY seq"#,
        chat_id
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .map(|r| MessageView {
        id: r.id,
        role: r.role,
        parts: serde_json::from_value(r.parts).unwrap_or_default(),
        status: r.status,
        created_at: r.created_at,
    })
    .collect();

    let names: Vec<String> = messages
        .iter()
        .flat_map(|m| &m.parts)
        .flat_map(|p| match p {
            Part::Text { text } => mentioned(text),
            Part::Read { refs, .. } => refs.clone(),
            _ => vec![],
        })
        .collect();
    let refs: Refs = serde_json::from_value(chat.refs).unwrap_or_default();
    let items = lookup(pool, user_id, &refs, Some(&names)).await?;
    let drafts = drafts::views(pool, user_id, Some(chat_id), None).await?;
    Ok(ChatView { id: chat_id, title: chat.title, messages, drafts, items })
}

/// The newest chats, or the newest that contain `query` in the title or in what was said.
pub async fn list(pool: &PgPool, user_id: Uuid, query: Option<&str>, limit: i64) -> AppResult<Vec<ChatEntry>> {
    let pattern = query.map(str::trim).filter(|q| !q.is_empty()).map(crate::routes::search::contains_pattern);
    let rows = sqlx::query_as!(
        ChatEntry,
        r#"
        SELECT id, title, updated_at FROM ai_chats c
        WHERE user_id = $1 AND ($2::TEXT IS NULL OR title ILIKE $2 OR EXISTS (
            SELECT 1 FROM ai_messages m, jsonb_array_elements(m.parts) p
            WHERE m.chat_id = c.id AND p->>'type' = 'text' AND p->>'text' ILIKE $2
        ))
        ORDER BY updated_at DESC LIMIT $3
        "#,
        user_id,
        pattern,
        limit
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// The first message on one line, cut at a word.
pub fn title_of(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let Some((at, _)) = line.char_indices().nth(60) else { return line };
    let cut = &line[..at];
    // One very long word has no better place to cut.
    let cut = if line[at..].starts_with(' ') { cut } else { cut.rsplit_once(' ').map_or(cut, |(words, _)| words) };
    format!("{}…", cut.trim_end_matches([',', '.', ';', ':', ' ']))
}

pub async fn settings(pool: &PgPool, user_id: Uuid) -> AppResult<AiSettings> {
    let row = sqlx::query_as!(
        AiSettings,
        r#"SELECT read_tasks, read_notes, read_journal, read_boards, web_search, model AS "model: AiModel" FROM ai_settings WHERE user_id = $1"#,
        user_id
    )
    .fetch_optional(pool)
    .await?;
    Ok(row.unwrap_or_default())
}

/// Whatever is absent stays as it is.
#[derive(Debug, Deserialize)]
pub struct SettingsPatch {
    read_tasks: Option<bool>,
    read_notes: Option<bool>,
    read_journal: Option<bool>,
    read_boards: Option<bool>,
    web_search: Option<bool>,
    model: Option<AiModel>,
}

pub async fn save_settings(pool: &PgPool, user_id: Uuid, p: SettingsPatch) -> AppResult<AiSettings> {
    let model = p.model.map(|m| match m {
        AiModel::Fast => "fast",
        AiModel::Thorough => "thorough",
    });
    let saved = sqlx::query_as!(
        AiSettings,
        r#"
        INSERT INTO ai_settings AS s (user_id, read_tasks, read_notes, read_journal, read_boards, web_search, model)
        VALUES ($1, COALESCE($2, TRUE), COALESCE($3, TRUE), COALESCE($4, TRUE), COALESCE($5, TRUE), COALESCE($6, TRUE), COALESCE($7, 'fast'))
        ON CONFLICT (user_id) DO UPDATE SET
            read_tasks   = COALESCE($2, s.read_tasks),
            read_notes   = COALESCE($3, s.read_notes),
            read_journal = COALESCE($4, s.read_journal),
            read_boards  = COALESCE($5, s.read_boards),
            web_search   = COALESCE($6, s.web_search),
            model        = COALESCE($7, s.model)
        RETURNING read_tasks, read_notes, read_journal, read_boards, web_search, model AS "model: AiModel"
        "#,
        user_id,
        p.read_tasks,
        p.read_notes,
        p.read_journal,
        p.read_boards,
        p.web_search,
        model
    )
    .fetch_one(pool)
    .await?;
    Ok(saved)
}
