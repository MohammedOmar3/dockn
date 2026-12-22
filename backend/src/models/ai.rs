use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use super::task::{TaskPriority, TaskStatus};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum AiModel {
    Fast,
    Thorough,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum MessageStatus {
    Running,
    Done,
    Stopped,
    Failed,
    Limit,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum DraftState {
    Pending,
    Applied,
    Cancelled,
    Undone,
}

/// What docknAI may read and use, chosen in Settings.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AiSettings {
    pub read_tasks: bool,
    pub read_notes: bool,
    pub read_journal: bool,
    pub read_boards: bool,
    pub web_search: bool,
    pub model: AiModel,
}

impl Default for AiSettings {
    fn default() -> Self {
        AiSettings { read_tasks: true, read_notes: true, read_journal: true, read_boards: true, web_search: true, model: AiModel::Fast }
    }
}

/// One piece of a saved message. Items are named by their short ref, never copied.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Part {
    Text { text: String },
    Read { label: String, refs: Vec<String> },
    Web { query: String },
    Sources { sources: Vec<WebSource> },
    Draft { draft_id: Uuid },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WebSource {
    pub n: u32,
    pub title: String,
    pub url: String,
}

/// What the AI suggests, and what the user sends back after editing it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DraftContent {
    Tasks { tasks: Vec<NewTask> },
    Notes { notebook: String, notes: Vec<NewNote> },
    TaskChanges { changes: Vec<TaskChange> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NewTask {
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default = "medium")]
    pub priority: TaskPriority,
    #[serde(default)]
    pub due_date: Option<NaiveDate>,
}

fn medium() -> TaskPriority {
    TaskPriority::Medium
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NewNote {
    pub title: String,
    pub markdown: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeAction {
    Update,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TaskChange {
    pub task_id: Uuid,
    pub action: ChangeAction,
    #[serde(default)]
    pub set: TaskPatch,
    /// The task's `updated_at` when the draft was written: a later one means somebody edited it since.
    pub base_updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TaskPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<TaskStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<TaskPriority>,
    /// Absent leaves the date alone; `null` clears it.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "present")]
    pub due_date: Option<Option<NaiveDate>>,
}

fn present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Option<NaiveDate>>, D::Error> {
    Option::<NaiveDate>::deserialize(d).map(Some)
}

#[cfg(test)]
mod tests {
    use crate::test_util::{task, user};
    use chrono::{DateTime, Utc};
    use sqlx::PgPool;
    use uuid::Uuid;

    async fn completed_at(pool: &PgPool, id: Uuid) -> Option<DateTime<Utc>> {
        sqlx::query_scalar("SELECT completed_at FROM tasks WHERE id = $1").bind(id).fetch_one(pool).await.unwrap()
    }

    async fn set(pool: &PgPool, id: Uuid, change: &str) {
        sqlx::query(&format!("UPDATE tasks SET {change} WHERE id = $1")).bind(id).execute(pool).await.unwrap();
    }

    #[test]
    fn a_patch_tells_a_cleared_date_from_an_untouched_one() {
        use super::TaskPatch;
        let untouched: TaskPatch = serde_json::from_str("{}").unwrap();
        let cleared: TaskPatch = serde_json::from_str(r#"{"due_date":null}"#).unwrap();
        assert_eq!(untouched.due_date, None);
        assert_eq!(cleared.due_date, Some(None));
        assert_eq!(serde_json::to_string(&cleared).unwrap(), r#"{"due_date":null}"#);
        assert_eq!(serde_json::to_string(&untouched).unwrap(), "{}");
    }

    #[sqlx::test]
    async fn finishing_sets_completed_at_and_reopening_clears_it(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let id = task(&pool, uid, "Ship it", "todo").await;
        assert_eq!(completed_at(&pool, id).await, None);
        set(&pool, id, "status = 'done'").await;
        let finished = completed_at(&pool, id).await.expect("a finished task has a finish date");
        set(&pool, id, "title = 'Shipped', status = 'done'").await;
        assert_eq!(completed_at(&pool, id).await, Some(finished));
        set(&pool, id, "status = 'todo'").await;
        assert_eq!(completed_at(&pool, id).await, None);
        let born_done = task(&pool, uid, "Already done", "done").await;
        assert!(completed_at(&pool, born_done).await.is_some());
    }

    async fn chat(pool: &PgPool, uid: Uuid) -> Uuid {
        sqlx::query_scalar("INSERT INTO ai_chats (id, user_id, title) VALUES (gen_random_uuid(), $1, 'Chat') RETURNING id")
            .bind(uid)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    async fn running(pool: &PgPool, chat: Uuid) -> Result<sqlx::postgres::PgQueryResult, sqlx::Error> {
        sqlx::query("INSERT INTO ai_messages (chat_id, role, status) VALUES ($1, 'assistant', 'running')").bind(chat).execute(pool).await
    }

    #[sqlx::test]
    async fn one_running_message_per_chat(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let (first, second) = (chat(&pool, uid).await, chat(&pool, uid).await);
        running(&pool, first).await.unwrap();
        let err = running(&pool, first).await.unwrap_err();
        assert_eq!(err.as_database_error().unwrap().code().as_deref(), Some("23505"));
        running(&pool, second).await.unwrap();
    }

    #[sqlx::test]
    async fn deleting_a_chat_removes_its_rows(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let id = chat(&pool, uid).await;
        running(&pool, id).await.unwrap();
        sqlx::query("INSERT INTO ai_drafts (chat_id, user_id, content) VALUES ($1, $2, '{}')").bind(id).bind(uid).execute(&pool).await.unwrap();
        sqlx::query("DELETE FROM ai_chats WHERE id = $1").bind(id).execute(&pool).await.unwrap();
        let left: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM ai_messages) + (SELECT COUNT(*) FROM ai_drafts)").fetch_one(&pool).await.unwrap();
        assert_eq!(left, 0);
    }
}
