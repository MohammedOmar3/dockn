use std::sync::Arc;

use axum::{
    extract::{Query, State},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/", get(search))
}

#[derive(Debug, Deserialize)]
struct SearchQuery {
    q: String,
    #[serde(rename = "type", default = "default_type")]
    entity_type: SearchType,
}

#[derive(Debug, Deserialize, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
enum SearchType {
    #[default]
    All,
    Tasks,
    Notes,
    Logs,
    Boards,
}

fn default_type() -> SearchType {
    SearchType::All
}

#[derive(Debug, Serialize)]
pub struct SearchResult {
    pub tasks: Vec<TaskResult>,
    pub notes: Vec<NoteResult>,
    pub logs: Vec<LogResult>,
    pub boards: Vec<BoardResult>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TaskResult {
    pub id: Uuid,
    pub title: String,
    #[sqlx(rename = "status")]
    pub status: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct NoteResult {
    pub id: Uuid,
    pub title: String,
    pub notebook_id: Uuid,
    pub content_snippet: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct BoardResult {
    pub id: Uuid,
    pub title: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct LogResult {
    pub id: Uuid,
    pub log_date: chrono::NaiveDate,
    pub content_snippet: String,
}

/// A `LIKE` pattern that finds `q` literally anywhere, whatever wildcards it contains.
pub fn contains_pattern(q: &str) -> String {
    let escaped = q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
    format!("%{escaped}%")
}

async fn search(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Query(params): Query<SearchQuery>,
) -> AppResult<Json<SearchResult>> {
    if params.q.trim().is_empty() {
        return Err(AppError::BadRequest("Query cannot be empty".to_string()));
    }
    let wanted = |t: SearchType| params.entity_type == SearchType::All || params.entity_type == t;
    let kinds = Kinds {
        tasks: wanted(SearchType::Tasks),
        notes: wanted(SearchType::Notes),
        logs: wanted(SearchType::Logs),
        boards: wanted(SearchType::Boards),
    };
    Ok(Json(find(&state.pool, auth.user_id, &params.q, kinds).await?))
}

/// What to look through.
#[derive(Debug, Clone, Copy)]
pub struct Kinds {
    pub tasks: bool,
    pub notes: bool,
    pub logs: bool,
    pub boards: bool,
}

/// Everything of this user that contains `q`.
pub async fn find(pool: &sqlx::PgPool, user_id: Uuid, q: &str, kinds: Kinds) -> AppResult<SearchResult> {
    let q = q.trim();
    let pattern = contains_pattern(q);

    let tasks = if kinds.tasks {
        sqlx::query_as!(
            TaskResult,
            r#"
            SELECT id, title, status::TEXT AS "status!"
            FROM tasks
            WHERE user_id = $1 AND title ILIKE $2
            ORDER BY updated_at DESC
            LIMIT 20
            "#,
            user_id,
            pattern
        )
        .fetch_all(pool)
        .await?
    } else {
        vec![]
    };

    let notes = if kinds.notes {
        sqlx::query_as!(
            NoteResult,
            r#"
            SELECT n.id, n.title, n.notebook_id,
                   SUBSTRING(t.body FROM GREATEST(POSITION(LOWER($3) IN LOWER(t.body)) - 40, 1) FOR 150) AS "content_snippet!"
            FROM notes n
            CROSS JOIN LATERAL (
                SELECT COALESCE(STRING_AGG(v #>> '{}', ' '), '') AS body
                FROM jsonb_path_query(n.content, 'strict $.** ? (@.type() == "object" && exists(@.text)).text', '{}', TRUE) AS v
            ) t
            WHERE n.user_id = $1 AND (n.title ILIKE $2 OR t.body ILIKE $2)
            ORDER BY (n.title ILIKE $2) DESC, n.updated_at DESC
            LIMIT 20
            "#,
            user_id,
            pattern,
            q
        )
        .fetch_all(pool)
        .await?
    } else {
        vec![]
    };

    let logs = if kinds.logs {
        sqlx::query_as!(
            LogResult,
            r#"
            SELECT l.id, l.log_date,
                   SUBSTRING(t.body FROM GREATEST(POSITION(LOWER($3) IN LOWER(t.body)) - 40, 1) FOR 150) AS "content_snippet!"
            FROM daily_logs l
            CROSS JOIN LATERAL (
                SELECT CASE WHEN jsonb_typeof(l.content) = 'string' THEN l.content #>> '{}'
                       ELSE COALESCE(STRING_AGG(v #>> '{}', ' '), '') END AS body
                FROM jsonb_path_query(l.content, 'strict $.** ? (@.type() == "object" && (exists(@.text) || exists(@.caption))).keyvalue() ? (@.key == "text" || @.key == "caption").value', '{}', TRUE) AS v
            ) t
            WHERE l.user_id = $1 AND t.body ILIKE $2
            ORDER BY l.log_date DESC
            LIMIT 10
            "#,
            user_id,
            pattern,
            q
        )
        .fetch_all(pool)
        .await?
    } else {
        vec![]
    };

    let boards = if kinds.boards {
        sqlx::query_as!(
            BoardResult,
            "SELECT id, title FROM whiteboards WHERE user_id = $1 AND title ILIKE $2 ORDER BY updated_at DESC LIMIT 10",
            user_id,
            pattern
        )
        .fetch_all(pool)
        .await?
    } else {
        vec![]
    };

    Ok(SearchResult { tasks, notes, logs, boards })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wildcards_in_the_query_are_literal() {
        assert_eq!(contains_pattern("100%"), r"%100\%%");
        assert_eq!(contains_pattern("a_b"), r"%a\_b%");
        assert_eq!(contains_pattern(r"c:\x"), r"%c:\\x%");
    }
}
