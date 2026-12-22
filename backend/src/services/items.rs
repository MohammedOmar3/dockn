//! Creating and changing tasks, notes and notebooks. The routes and docknAI's drafts both write through
//! here, inside a transaction, so the same rules hold and the activity feed never disagrees with the data.
use sqlx::PgConnection;
use uuid::Uuid;
use validator::Validate;

use crate::{
    error::{AppError, AppResult},
    models::{
        note::{empty_note_content, CreateNoteDto, Note},
        notebook::{CreateNotebookDto, Notebook},
        task::{CreateTaskDto, Task, TaskPriority, TaskStatus, UpdateTaskDto},
    },
    services::activity_service::write_activity,
};

fn valid(dto: &impl Validate) -> AppResult<()> {
    dto.validate().map_err(|e| AppError::BadRequest(e.to_string()))
}

fn named<'a>(text: &'a str, what: &str) -> AppResult<&'a str> {
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest(format!("Give the {what} a name")));
    }
    Ok(text)
}

pub async fn create_task(c: &mut PgConnection, user_id: Uuid, dto: CreateTaskDto) -> AppResult<Task> {
    valid(&dto)?;
    let description = dto.description.as_deref().map(str::trim).filter(|s| !s.is_empty());

    let task = sqlx::query_as!(
        Task,
        r#"
        INSERT INTO tasks (user_id, title, description, status, priority, due_date)
        VALUES ($1, $2, $3,
            COALESCE($4, 'todo'::task_status),
            COALESCE($5, 'medium'::task_priority),
            $6)
        RETURNING id, user_id, title, description,
                  status AS "status: TaskStatus",
                  priority AS "priority: TaskPriority",
                  due_date, created_at, updated_at
        "#,
        user_id,
        named(&dto.title, "task")?,
        description,
        dto.status as Option<TaskStatus>,
        dto.priority as Option<TaskPriority>,
        dto.due_date
    )
    .fetch_one(&mut *c)
    .await?;

    write_activity(&mut *c, user_id, "task_created", Some(task.id), "task", &format!("Created task: {}", task.title)).await?;
    Ok(task)
}

pub async fn update_task(c: &mut PgConnection, user_id: Uuid, id: Uuid, dto: UpdateTaskDto) -> AppResult<Task> {
    valid(&dto)?;
    let title = dto.title.as_deref().map(|t| named(t, "task")).transpose()?;
    let due_date = if dto.clear_due_date == Some(true) { None } else { dto.due_date };

    let task = sqlx::query_as!(
        Task,
        r#"
        UPDATE tasks
        SET
            title       = COALESCE($1, title),
            description = COALESCE($2, description),
            status      = COALESCE($3, status),
            priority    = COALESCE($4, priority),
            due_date    = CASE WHEN $5 = TRUE THEN NULL
                               WHEN $6::DATE IS NOT NULL THEN $6::DATE
                               ELSE due_date END
        WHERE id = $7 AND user_id = $8
        RETURNING id, user_id, title, description,
                  status AS "status: TaskStatus",
                  priority AS "priority: TaskPriority",
                  due_date, created_at, updated_at
        "#,
        title,
        dto.description,
        dto.status as Option<TaskStatus>,
        dto.priority as Option<TaskPriority>,
        dto.clear_due_date,
        due_date,
        id,
        user_id
    )
    .fetch_optional(&mut *c)
    .await?
    .ok_or(AppError::NotFound)?;

    write_activity(&mut *c, user_id, "task_updated", Some(task.id), "task", &format!("Updated task: {}", task.title)).await?;
    Ok(task)
}

pub async fn delete_task(c: &mut PgConnection, user_id: Uuid, id: Uuid) -> AppResult<()> {
    let result = sqlx::query!("DELETE FROM tasks WHERE id = $1 AND user_id = $2", id, user_id).execute(c).await?;
    if result.rows_affected() == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

pub async fn create_notebook(c: &mut PgConnection, user_id: Uuid, dto: CreateNotebookDto) -> AppResult<Notebook> {
    valid(&dto)?;
    let max_order = sqlx::query_scalar!(
        "SELECT COALESCE(MAX(display_order), -1) FROM notebooks WHERE user_id = $1",
        user_id
    )
    .fetch_one(&mut *c)
    .await?
    .unwrap_or(-1);

    let notebook = sqlx::query_as!(
        Notebook,
        r#"
        INSERT INTO notebooks (user_id, name, color, display_order, is_inbox)
        VALUES ($1, $2, $3, $4, FALSE)
        RETURNING *
        "#,
        user_id,
        named(&dto.name, "notebook")?,
        dto.color.as_deref().unwrap_or("#6366f1"),
        max_order + 1
    )
    .fetch_one(&mut *c)
    .await?;
    Ok(notebook)
}

pub async fn create_note(c: &mut PgConnection, user_id: Uuid, dto: CreateNoteDto) -> AppResult<Note> {
    valid(&dto)?;
    let owned = sqlx::query_scalar!(
        "SELECT COUNT(*) FROM notebooks WHERE id = $1 AND user_id = $2",
        dto.notebook_id,
        user_id
    )
    .fetch_one(&mut *c)
    .await?
    .unwrap_or(0);
    if owned == 0 {
        return Err(AppError::NotFound);
    }

    let max_order = sqlx::query_scalar!(
        "SELECT COALESCE(MAX(display_order), -1) FROM notes WHERE notebook_id = $1",
        dto.notebook_id
    )
    .fetch_one(&mut *c)
    .await?
    .unwrap_or(-1);

    let note = sqlx::query_as!(
        Note,
        r#"
        INSERT INTO notes (user_id, notebook_id, title, content, display_order)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING *
        "#,
        user_id,
        dto.notebook_id,
        dto.title.as_deref().unwrap_or("Untitled"),
        dto.content.unwrap_or_else(empty_note_content),
        max_order + 1
    )
    .fetch_one(&mut *c)
    .await?;

    write_activity(&mut *c, user_id, "note_created", Some(note.id), "note", &format!("Created note: {}", note.title)).await?;
    Ok(note)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::user;
    use sqlx::PgPool;

    fn new_task(title: &str) -> CreateTaskDto {
        CreateTaskDto { title: title.into(), description: None, status: None, priority: None, due_date: None }
    }

    async fn count(pool: &PgPool, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}")).fetch_one(pool).await.unwrap()
    }

    #[sqlx::test]
    async fn a_rolled_back_task_leaves_no_trace(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let mut tx = pool.begin().await.unwrap();
        create_task(&mut tx, uid, new_task(" Ship it ")).await.unwrap();
        tx.rollback().await.unwrap();
        assert_eq!((count(&pool, "tasks").await, count(&pool, "activities").await), (0, 0));

        let mut tx = pool.begin().await.unwrap();
        let task = create_task(&mut tx, uid, new_task(" Ship it ")).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(task.title, "Ship it");
        assert_eq!((count(&pool, "tasks").await, count(&pool, "activities").await), (1, 1));
    }

    #[sqlx::test]
    async fn blank_and_overlong_titles_are_refused(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let mut c = pool.acquire().await.unwrap();
        for title in ["  ".to_string(), "x".repeat(501)] {
            assert!(matches!(create_task(&mut c, uid, new_task(&title)).await, Err(AppError::BadRequest(_))));
        }
        assert!(matches!(create_notebook(&mut c, uid, CreateNotebookDto { name: " ".into(), color: None }).await, Err(AppError::BadRequest(_))));
    }

    #[sqlx::test]
    async fn other_peoples_things_are_not_found(pool: PgPool) {
        let (mine, theirs) = (user(&pool, "a@example.com").await, user(&pool, "b@example.com").await);
        let mut c = pool.acquire().await.unwrap();
        let book = create_notebook(&mut c, theirs, CreateNotebookDto { name: "Private".into(), color: None }).await.unwrap();
        let task = create_task(&mut c, theirs, new_task("Private")).await.unwrap();
        let note = CreateNoteDto { notebook_id: book.id, title: None, content: None };
        assert!(matches!(create_note(&mut c, mine, note).await, Err(AppError::NotFound)));
        let change = UpdateTaskDto { title: Some("Mine now".into()), description: None, status: None, priority: None, due_date: None, clear_due_date: None };
        assert!(matches!(update_task(&mut c, mine, task.id, change).await, Err(AppError::NotFound)));
    }
}
