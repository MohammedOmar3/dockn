use std::sync::Arc;

use axum::{
    extract::State,
    http::StatusCode,
    routing::post,
    Json, Router,
};
use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    models::{note::Note, task::{Task, TaskPriority, TaskStatus}},
    services::activity_service,
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/", post(capture))
}

#[derive(Debug, Deserialize)]
struct CaptureDto {
    text: String,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum CaptureResult {
    Task { entity: Task },
    Note { entity: Note },
}

const MAX_TITLE_CHARS: usize = 120;

/// Splits captured text into a note title (its first line) and a TipTap body (the rest).
/// A first line too long for a title is shortened there and kept whole in the body.
fn split_note(text: &str) -> (String, serde_json::Value) {
    let text = text.trim();
    if text.is_empty() {
        return ("New Note".to_string(), crate::models::note::empty_note_content());
    }
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let first = first.trim();
    let (title, body) = if first.chars().count() > MAX_TITLE_CHARS {
        let short: String = first.chars().take(MAX_TITLE_CHARS - 1).collect();
        (format!("{}…", short.trim_end()), text)
    } else {
        (first.to_string(), rest)
    };
    let paragraphs: Vec<serde_json::Value> = body
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| serde_json::json!({ "type": "paragraph", "content": [{ "type": "text", "text": l }] }))
        .collect();
    if paragraphs.is_empty() {
        return (title, crate::models::note::empty_note_content());
    }
    (title, serde_json::json!({ "type": "doc", "content": paragraphs }))
}

async fn capture(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Json(body): Json<CaptureDto>,
) -> AppResult<(StatusCode, Json<CaptureResult>)> {
    let text = body.text.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest("Text cannot be empty".to_string()));
    }

    if let Some(title) = text.strip_prefix("@task").map(|s| s.trim()) {
        // Create task
        let task = sqlx::query_as!(
            Task,
            r#"
            INSERT INTO tasks (user_id, title, status, priority)
            VALUES ($1, $2, 'todo'::task_status, 'medium'::task_priority)
            RETURNING id, user_id, title, description,
                      status AS "status: TaskStatus",
                      priority AS "priority: TaskPriority",
                      due_date, created_at, updated_at
            "#,
            auth.user_id,
            if title.is_empty() { "New Task" } else { title }
        )
        .fetch_one(&state.pool)
        .await?;

        let _ = activity_service::write_activity(
            &state.pool,
            auth.user_id,
            "task_created",
            Some(task.id),
            "task",
            &format!("Captured task: {}", task.title),
        )
        .await;

        return Ok((StatusCode::CREATED, Json(CaptureResult::Task { entity: task })));
    }

    // Default: create a note in the Inbox notebook, first line as its title.
    let note_title = text
        .strip_prefix("@note")
        .map(|s| s.trim())
        .unwrap_or(text);

    let (title, content) = split_note(note_title);

    let inbox_id = sqlx::query_scalar!(
        "SELECT id FROM notebooks WHERE user_id = $1 AND is_inbox = TRUE LIMIT 1",
        auth.user_id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::Internal(anyhow::anyhow!("Inbox notebook not found")))?;

    let note = sqlx::query_as!(
        Note,
        r#"
        INSERT INTO notes (user_id, notebook_id, title, content)
        VALUES ($1, $2, $3, $4)
        RETURNING *
        "#,
        auth.user_id,
        inbox_id,
        title,
        content
    )
    .fetch_one(&state.pool)
    .await?;

    let _ = activity_service::write_activity(
        &state.pool,
        auth.user_id,
        "note_created",
        Some(note.id),
        "note",
        &format!("Captured note: {}", note.title),
    )
    .await;

    Ok((StatusCode::CREATED, Json(CaptureResult::Note { entity: note })))
}

#[cfg(test)]
mod tests {
    use super::split_note;

    #[test]
    fn first_line_is_the_title_and_the_rest_is_the_body() {
        let (title, content) = split_note("Trip ideas\n\nLake first\nThen the city");
        assert_eq!(title, "Trip ideas");
        assert_eq!(content["content"].as_array().unwrap().len(), 2);
        assert_eq!(content["content"][0]["content"][0]["text"], "Lake first");
    }

    #[test]
    fn a_long_line_is_kept_whole_in_the_body() {
        let long = "word ".repeat(60);
        let (title, content) = split_note(&long);
        assert!(title.chars().count() <= 120 && title.ends_with('…'));
        assert_eq!(content["content"][0]["content"][0]["text"], long.trim());
    }

    #[test]
    fn one_short_line_has_an_empty_valid_body() {
        let (title, content) = split_note("Call the bank");
        assert_eq!(title, "Call the bank");
        assert_eq!(content["type"], "doc");
        assert_eq!(content["content"][0]["type"], "paragraph");
    }
}
