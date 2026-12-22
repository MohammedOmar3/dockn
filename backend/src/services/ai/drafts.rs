//! Drafts: what the AI suggests. It can only store one here. Saving, and taking it back, happen when the user
//! clicks, through the same code as everywhere else in dockn.
use std::collections::BTreeMap;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::{
    refs::{lookup, mentioned, ItemKind, ItemView, Refs},
    without_nul,
};
use crate::{
    error::{AppError, AppResult},
    models::{
        ai::{AiSettings, ChangeAction, DraftContent, DraftState, NewNote, NewTask, TaskChange, TaskPatch},
        note::CreateNoteDto,
        notebook::CreateNotebookDto,
        task::{CreateTaskDto, TaskPriority, TaskStatus, UpdateTaskDto},
    },
    services::{items, rich_text::markdown_to_doc},
};

const MAX_TASKS: usize = 20;
const MAX_NOTES: usize = 10;
const MAX_MARKDOWN: usize = 20_000;

/// Undo is offered this long. After that the old values are erased.
fn undo_time() -> Duration {
    Duration::hours(24)
}

/// Which items a draft made or changed.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DraftResult {
    pub tasks: Vec<Uuid>,
    pub notes: Vec<Uuid>,
    pub notebook: Option<Uuid>,
}

/// A task as it is right now.
#[derive(Debug, Clone, Serialize)]
pub struct TaskNow {
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub status: Option<TaskStatus>,
    pub priority: Option<TaskPriority>,
    pub due_date: Option<NaiveDate>,
    pub deleted: bool,
}

#[derive(Debug, Serialize)]
pub struct DraftView {
    pub id: Uuid,
    pub state: DraftState,
    pub content: DraftContent,
    pub result: Option<DraftResult>,
    pub can_undo: bool,
    /// For changes: the tasks they are about.
    pub now: Vec<TaskNow>,
    /// For notes: whether they join a notebook that is already there.
    pub notebook_exists: bool,
}

#[derive(Debug)]
pub enum ApplyOutcome {
    Applied(Box<DraftView>),
    /// Somebody edited these since the draft was written. Nothing was saved.
    Changed(Vec<TaskNow>),
}

#[derive(Debug, Serialize, Deserialize)]
struct Stamp {
    id: Uuid,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, Deserialize)]
struct OldTask {
    id: Uuid,
    title: String,
    description: Option<String>,
    status: TaskStatus,
    priority: TaskPriority,
    due_date: Option<NaiveDate>,
    completed_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    tags: Vec<Uuid>,
}

/// Everything needed to take a draft back.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Undo {
    tasks: Vec<Stamp>,
    notes: Vec<Stamp>,
    notebook: Option<Uuid>,
    /// The values before, and the `updated_at` the change gave them.
    changed: Vec<(OldTask, DateTime<Utc>)>,
    deleted: Vec<OldTask>,
}

// ---------- What the model may do ----------

#[derive(Deserialize)]
struct Replaces {
    replaces: Option<String>,
}

#[derive(Deserialize)]
struct ChangesArgs {
    changes: Vec<ChangeArg>,
}

#[derive(Deserialize)]
struct ChangeArg {
    r#ref: String,
    action: ChangeAction,
    #[serde(default)]
    set: TaskPatch,
}

/// Stores a draft, or changes one that still waits. The inner error is for the model to read.
pub async fn store(pool: &PgPool, user_id: Uuid, chat_id: Uuid, settings: &AiSettings, refs: &mut Refs, tool: &str, args: &str) -> AppResult<Result<Uuid, String>> {
    macro_rules! parsed {
        ($value:expr) => {
            match serde_json::from_value($value) {
                Ok(v) => v,
                Err(e) => return Ok(Err(format!("Those arguments don't fit: {e}"))),
            }
        };
    }
    let Ok(args) = serde_json::from_str::<Value>(args).map(without_nul) else {
        return Ok(Err("Those arguments are not valid JSON.".into()));
    };
    let args = match with_titles(pool, user_id, settings, refs, args).await? {
        Ok(args) => args,
        Err(why) => return Ok(Err(why)),
    };
    let Replaces { replaces } = parsed!(args.clone());
    let content = match tool {
        "draft_task_changes" => {
            let ChangesArgs { changes } = parsed!(args);
            match resolve(pool, user_id, refs, changes).await? {
                Ok(changes) => DraftContent::TaskChanges { changes },
                Err(why) => return Ok(Err(why)),
            }
        }
        "draft_notes" => {
            let mut args = args;
            args["kind"] = "notes".into();
            parsed!(args)
        }
        _ => {
            let mut args = args;
            args["kind"] = "tasks".into();
            parsed!(args)
        }
    };
    if let Err(why) = check(&content) {
        return Ok(Err(why));
    }

    let Some(name) = replaces.filter(|r| !r.is_empty()) else {
        let id = sqlx::query_scalar!(
            "INSERT INTO ai_drafts (chat_id, user_id, content) VALUES ($1, $2, $3) RETURNING id",
            chat_id,
            user_id,
            json!(content)
        )
        .fetch_one(pool)
        .await?;
        return Ok(Ok(id));
    };
    let replaced = sqlx::query_scalar!(
        "UPDATE ai_drafts SET content = $1 WHERE id = $2 AND chat_id = $3 AND user_id = $4 AND state = 'pending' RETURNING id",
        json!(content),
        refs.uuid(&name, ItemKind::Draft),
        chat_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;
    Ok(replaced.ok_or_else(|| "That draft can't be changed any more: the user already added or cancelled it. Leave out `replaces` to make a new one, or draft changes to the tasks it made.".into()))
}

/// Writes out items the model named as `[[t1]]`. Outside a chat such a name means nothing.
async fn with_titles(pool: &PgPool, user_id: Uuid, settings: &AiSettings, refs: &Refs, args: Value) -> AppResult<Result<Value, String>> {
    let names = mentioned(&args.to_string());
    if names.is_empty() {
        return Ok(Ok(args));
    }
    let mut items = lookup(pool, user_id, refs, Some(&names)).await?;
    items.retain(|_, item| !item.deleted && item.kind.readable(settings));
    if let Some(unknown) = names.iter().find(|n| !items.contains_key(*n)) {
        return Ok(Err(format!("There is no item {unknown} to name here. Write what you mean in plain words.")));
    }
    fn write_out(value: &mut Value, items: &BTreeMap<String, ItemView>) {
        match value {
            Value::String(text) => {
                for name in mentioned(text) {
                    *text = text.replace(&format!("[[{name}]]"), &items[&name].title);
                }
            }
            Value::Array(list) => list.iter_mut().for_each(|v| write_out(v, items)),
            Value::Object(map) => map.values_mut().for_each(|v| write_out(v, items)),
            _ => {}
        }
    }
    let mut args = args;
    write_out(&mut args, &items);
    Ok(Ok(args))
}

async fn resolve(pool: &PgPool, user_id: Uuid, refs: &Refs, changes: Vec<ChangeArg>) -> AppResult<Result<Vec<TaskChange>, String>> {
    let mut out: Vec<TaskChange> = vec![];
    for change in changes {
        let missing = format!("There is no task {}. Use list_tasks or search first.", change.r#ref);
        let Some(task_id) = refs.uuid(&change.r#ref, ItemKind::Task) else { return Ok(Err(missing)) };
        let base = sqlx::query_scalar!("SELECT updated_at FROM tasks WHERE id = $1 AND user_id = $2", task_id, user_id).fetch_optional(pool).await?;
        let Some(base_updated_at) = base else { return Ok(Err(missing)) };
        out.push(TaskChange { task_id, action: change.action, set: change.set, base_updated_at });
    }
    Ok(Ok(out))
}

fn check(content: &DraftContent) -> Result<(), String> {
    let count = |n: usize, max: usize, what: &str| match n {
        0 => Err(format!("There are no {what} in it.")),
        n if n > max => Err(format!("{max} {what} at once is the most.")),
        _ => Ok(()),
    };
    let title = |t: &str| match t.trim().chars().count() {
        0 => Err("Every item needs a title.".to_string()),
        n if n > 500 => Err("A title can have 500 characters at most.".to_string()),
        _ => Ok(()),
    };
    let details = |d: &Option<String>| match d {
        Some(d) if d.chars().count() > 2_000 => Err("Details can have 2,000 characters at most.".to_string()),
        _ => Ok(()),
    };
    match content {
        DraftContent::Tasks { tasks } => {
            count(tasks.len(), MAX_TASKS, "tasks")?;
            tasks.iter().try_for_each(|t| title(&t.title).and_then(|_| details(&t.description)))
        }
        DraftContent::Notes { notebook, notes } => {
            count(notes.len(), MAX_NOTES, "notes")?;
            match notebook.trim().chars().count() {
                0 => return Err("The notebook needs a name.".into()),
                n if n > 100 => return Err("A notebook name can have 100 characters at most.".into()),
                _ => {}
            }
            notes.iter().try_for_each(|n| {
                title(&n.title)?;
                if n.markdown.chars().count() > MAX_MARKDOWN {
                    return Err("A note can have 20,000 characters at most.".into());
                }
                Ok(())
            })
        }
        DraftContent::TaskChanges { changes } => {
            count(changes.len(), MAX_TASKS, "changes")?;
            for (i, change) in changes.iter().enumerate() {
                if changes[..i].iter().any(|c| c.task_id == change.task_id) {
                    return Err("One task is in it twice.".into());
                }
                if change.action == ChangeAction::Update {
                    if change.set == TaskPatch::default() {
                        return Err("One change changes nothing.".into());
                    }
                    change.set.title.as_deref().map_or(Ok(()), title)?;
                    details(&change.set.description)?;
                }
            }
            Ok(())
        }
    }
}

// ---------- What the page shows ----------

pub async fn view(pool: &PgPool, user_id: Uuid, id: Uuid) -> AppResult<DraftView> {
    views(pool, user_id, None, Some(id)).await?.into_values().next().ok_or(AppError::NotFound)
}

pub async fn views(pool: &PgPool, user_id: Uuid, chat_id: Option<Uuid>, id: Option<Uuid>) -> AppResult<BTreeMap<Uuid, DraftView>> {
    let rows = sqlx::query!(
        r#"
        SELECT id, content, state AS "state: DraftState", result, (undo IS NOT NULL) AS "undoable!", applied_at
        FROM ai_drafts WHERE user_id = $1 AND ($2::UUID IS NULL OR chat_id = $2) AND ($3::UUID IS NULL OR id = $3)
        "#,
        user_id,
        chat_id,
        id
    )
    .fetch_all(pool)
    .await?;
    let mut out = BTreeMap::new();
    for row in rows {
        let Ok(content) = serde_json::from_value::<DraftContent>(row.content) else { continue };
        let (mut now, mut notebook_exists) = (vec![], false);
        match &content {
            DraftContent::TaskChanges { changes } => now = tasks_now(&mut *pool.acquire().await?, user_id, changes).await?,
            DraftContent::Notes { notebook, .. } => notebook_exists = find_notebook(&mut *pool.acquire().await?, user_id, notebook).await?.is_some(),
            DraftContent::Tasks { .. } => {}
        }
        let view = DraftView {
            id: row.id,
            state: row.state,
            content,
            result: row.result.and_then(|r| serde_json::from_value(r).ok()),
            can_undo: row.undoable && row.applied_at.is_some_and(|t| t > Utc::now() - undo_time()),
            now,
            notebook_exists,
        };
        out.insert(row.id, view);
    }
    Ok(out)
}

/// The tasks in the order of the changes. One that is gone, or was never this user's, counts as deleted.
async fn tasks_now(c: &mut PgConnection, user_id: Uuid, changes: &[TaskChange]) -> AppResult<Vec<TaskNow>> {
    let ids: Vec<Uuid> = changes.iter().map(|c| c.task_id).collect();
    let mut found: BTreeMap<Uuid, TaskNow> = sqlx::query!(
        r#"
        SELECT id, title, description, status AS "status: TaskStatus", priority AS "priority: TaskPriority", due_date
        FROM tasks WHERE user_id = $1 AND id = ANY($2)
        "#,
        user_id,
        &ids
    )
    .fetch_all(c)
    .await?
    .into_iter()
    .map(|r| {
        let now = TaskNow {
            id: r.id,
            title: r.title,
            description: r.description,
            status: Some(r.status),
            priority: Some(r.priority),
            due_date: r.due_date,
            deleted: false,
        };
        (r.id, now)
    })
    .collect();
    let gone = |id| TaskNow { id, title: String::new(), description: None, status: None, priority: None, due_date: None, deleted: true };
    Ok(ids.into_iter().map(|id| found.remove(&id).unwrap_or_else(|| gone(id))).collect())
}

async fn find_notebook(c: &mut PgConnection, user_id: Uuid, name: &str) -> AppResult<Option<Uuid>> {
    let id = sqlx::query_scalar!(
        "SELECT id FROM notebooks WHERE user_id = $1 AND LOWER(name) = LOWER($2) ORDER BY display_order, created_at LIMIT 1",
        user_id,
        name.trim()
    )
    .fetch_optional(c)
    .await?;
    Ok(id)
}

// ---------- What only the user may do ----------

/// Saves the draft as the user left it: all of it, or nothing.
pub async fn apply(pool: &PgPool, user_id: Uuid, id: Uuid, edited: DraftContent, overwrite: bool) -> AppResult<ApplyOutcome> {
    let edited: DraftContent = serde_json::from_value(without_nul(json!(edited))).map_err(|e| AppError::BadRequest(e.to_string()))?;
    let mut tx = pool.begin().await?;
    // The lock makes a second click wait, and then find the draft already added.
    let row = sqlx::query!(r#"SELECT content, state AS "state: DraftState" FROM ai_drafts WHERE id = $1 AND user_id = $2 FOR UPDATE"#, id, user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    pending(row.state)?;
    let stored: DraftContent = serde_json::from_value(row.content).map_err(|e| AppError::Internal(e.into()))?;
    if std::mem::discriminant(&stored) != std::mem::discriminant(&edited) {
        return Err(AppError::BadRequest("That is a different kind of draft".into()));
    }
    check(&edited).map_err(AppError::BadRequest)?;

    let (mut result, mut undo) = (DraftResult::default(), Undo::default());
    match &edited {
        DraftContent::Tasks { tasks } => {
            for t in tasks.iter().cloned() {
                let dto = CreateTaskDto { title: t.title, description: t.description, status: None, priority: Some(t.priority), due_date: t.due_date };
                let task = items::create_task(&mut tx, user_id, dto).await?;
                result.tasks.push(task.id);
                undo.tasks.push(Stamp { id: task.id, updated_at: task.updated_at });
            }
        }
        DraftContent::Notes { notebook, notes } => {
            let notebook_id = match find_notebook(&mut tx, user_id, notebook).await? {
                Some(id) => id,
                None => {
                    let made = items::create_notebook(&mut tx, user_id, CreateNotebookDto { name: notebook.trim().into(), color: None }).await?;
                    undo.notebook = Some(made.id);
                    made.id
                }
            };
            result.notebook = Some(notebook_id);
            for n in notes {
                let dto = CreateNoteDto { notebook_id, title: Some(n.title.trim().into()), content: Some(markdown_to_doc(&n.markdown)) };
                let note = items::create_note(&mut tx, user_id, dto).await?;
                result.notes.push(note.id);
                undo.notes.push(Stamp { id: note.id, updated_at: note.updated_at });
            }
        }
        DraftContent::TaskChanges { changes } => {
            let DraftContent::TaskChanges { changes: stored } = &stored else { unreachable!("the kinds are the same") };
            let mut current = vec![];
            for change in changes {
                // The date to compare with comes from our own row, never from the request.
                let Some(base) = stored.iter().find(|s| s.task_id == change.task_id).map(|s| s.base_updated_at) else {
                    return Err(AppError::BadRequest("That draft is about other tasks".into()));
                };
                current.push((change, base, lock_task(&mut tx, user_id, change.task_id).await?));
            }
            let untouched = current.iter().all(|(_, base, task)| task.as_ref().is_some_and(|t| t.updated_at == *base));
            if !untouched && !overwrite {
                return Ok(ApplyOutcome::Changed(tasks_now(&mut tx, user_id, changes).await?));
            }
            if current.iter().all(|(_, _, task)| task.is_none()) {
                return Err(AppError::Conflict("Those tasks were deleted".into()));
            }
            for (change, _, task) in current {
                let Some(old) = task else { continue };
                match change.action {
                    ChangeAction::Update => {
                        let set = change.set.clone();
                        let dto = UpdateTaskDto {
                            title: set.title,
                            description: set.description,
                            status: set.status,
                            priority: set.priority,
                            due_date: set.due_date.flatten(),
                            clear_due_date: Some(set.due_date == Some(None)),
                        };
                        let task = items::update_task(&mut tx, user_id, change.task_id, dto).await?;
                        result.tasks.push(task.id);
                        undo.changed.push((old, task.updated_at));
                    }
                    ChangeAction::Delete => {
                        items::delete_task(&mut tx, user_id, change.task_id).await?;
                        undo.deleted.push(old);
                    }
                }
            }
        }
    }
    sqlx::query!(
        "UPDATE ai_drafts SET content = $2, state = 'applied', result = $3, undo = $4, applied_at = NOW() WHERE id = $1",
        id,
        json!(edited),
        json!(result),
        json!(undo)
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(ApplyOutcome::Applied(Box::new(view(pool, user_id, id).await?)))
}

fn pending(state: DraftState) -> AppResult<()> {
    match state {
        // Taking it back brings the card back, to change something and add it again.
        DraftState::Pending | DraftState::Undone => Ok(()),
        DraftState::Cancelled => Err(AppError::Conflict("This draft was cancelled".into())),
        DraftState::Applied => Err(AppError::Conflict("This draft was already added".into())),
    }
}

pub async fn cancel(pool: &PgPool, user_id: Uuid, id: Uuid) -> AppResult<DraftView> {
    let done = sqlx::query!("UPDATE ai_drafts SET state = 'cancelled' WHERE id = $1 AND user_id = $2 AND state IN ('pending', 'undone')", id, user_id).execute(pool).await?;
    let view = view(pool, user_id, id).await?;
    if done.rows_affected() == 0 && view.state != DraftState::Cancelled {
        return Err(AppError::Conflict("This draft was already added".into()));
    }
    Ok(view)
}

/// Takes an added draft back: all of it, or nothing if anything was edited since.
pub async fn undo(pool: &PgPool, user_id: Uuid, id: Uuid) -> AppResult<DraftView> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query!(r#"SELECT content, state AS "state: DraftState", undo, applied_at FROM ai_drafts WHERE id = $1 AND user_id = $2 FOR UPDATE"#, id, user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    if row.state != DraftState::Applied {
        return Err(AppError::Conflict("There is nothing to undo".into()));
    }
    let in_time = row.applied_at.is_some_and(|t| t > Utc::now() - undo_time());
    let Some(undo) = row.undo.filter(|_| in_time) else {
        return Err(AppError::Conflict("Undo works for 24 hours only".into()));
    };
    let undo: Undo = serde_json::from_value(undo).map_err(|e| AppError::Internal(e.into()))?;
    let edited = || AppError::Conflict("You edited this since, so it can't be undone".into());

    // What the user already deleted needs no undoing. What they edited stays.
    for stamp in &undo.tasks {
        if let Some(now) = lock_task(&mut tx, user_id, stamp.id).await? {
            if now.updated_at != stamp.updated_at {
                return Err(edited());
            }
            items::delete_task(&mut tx, user_id, stamp.id).await?;
        }
    }
    for stamp in &undo.notes {
        let now = sqlx::query_scalar!("SELECT updated_at FROM notes WHERE id = $1 AND user_id = $2 FOR UPDATE", stamp.id, user_id).fetch_optional(&mut *tx).await?;
        if now.is_some_and(|t| t != stamp.updated_at) {
            return Err(edited());
        }
        sqlx::query!("DELETE FROM notes WHERE id = $1 AND user_id = $2", stamp.id, user_id).execute(&mut *tx).await?;
    }
    if let Some(notebook) = undo.notebook {
        sqlx::query!(
            "DELETE FROM notebooks b WHERE id = $1 AND user_id = $2 AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.notebook_id = b.id)",
            notebook,
            user_id
        )
        .execute(&mut *tx)
        .await?;
    }
    for (old, stamp) in &undo.changed {
        let now = lock_task(&mut tx, user_id, old.id).await?;
        if now.map(|t| t.updated_at) != Some(*stamp) {
            return Err(edited());
        }
        // Status and finish date in one statement, so the trigger keeps the old date.
        sqlx::query!(
            "UPDATE tasks SET title = $3, description = $4, status = $5, priority = $6, due_date = $7, completed_at = $8 WHERE id = $1 AND user_id = $2",
            old.id,
            user_id,
            old.title,
            old.description,
            old.status.clone() as TaskStatus,
            old.priority.clone() as TaskPriority,
            old.due_date,
            old.completed_at
        )
        .execute(&mut *tx)
        .await?;
    }
    for old in &undo.deleted {
        sqlx::query!(
            r#"
            INSERT INTO tasks (id, user_id, title, description, status, priority, due_date, completed_at, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            "#,
            old.id,
            user_id,
            old.title,
            old.description,
            old.status.clone() as TaskStatus,
            old.priority.clone() as TaskPriority,
            old.due_date,
            old.completed_at,
            old.created_at,
            old.updated_at
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query!("INSERT INTO task_tags (task_id, tag_id) SELECT $1, id FROM tags WHERE user_id = $2 AND id = ANY($3)", old.id, user_id, &old.tags)
            .execute(&mut *tx)
            .await?;
    }
    // Putting a task back changes its date of change, which the next "Add" compares with.
    let mut content: DraftContent = serde_json::from_value(row.content).map_err(|e| AppError::Internal(e.into()))?;
    if let DraftContent::TaskChanges { changes } = &mut content {
        for change in changes {
            if let Some(task) = lock_task(&mut tx, user_id, change.task_id).await? {
                change.base_updated_at = task.updated_at;
            }
        }
    }
    sqlx::query!("UPDATE ai_drafts SET content = $2, state = 'undone', result = NULL, undo = NULL WHERE id = $1", id, json!(content)).execute(&mut *tx).await?;
    tx.commit().await?;
    view(pool, user_id, id).await
}

async fn lock_task(c: &mut PgConnection, user_id: Uuid, id: Uuid) -> AppResult<Option<OldTask>> {
    let task = sqlx::query_as!(
        OldTask,
        r#"
        SELECT id, title, description, status AS "status: TaskStatus", priority AS "priority: TaskPriority", due_date,
               completed_at, created_at, updated_at, ARRAY(SELECT tag_id FROM task_tags WHERE task_id = tasks.id) AS "tags!"
        FROM tasks WHERE id = $1 AND user_id = $2 FOR UPDATE
        "#,
        id,
        user_id
    )
    .fetch_optional(c)
    .await?;
    Ok(task)
}

/// Erases old values that nobody can ask for any more.
pub async fn forget_old_undo(pool: &PgPool) -> AppResult<()> {
    sqlx::query!("UPDATE ai_drafts SET undo = NULL WHERE undo IS NOT NULL AND applied_at < $1", Utc::now() - undo_time()).execute(pool).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        services::ai::fake::{answer, calls},
        test_util::{note, run, task, user, App},
    };

    struct World {
        pool: PgPool,
        me: Uuid,
        chat: Uuid,
        refs: Refs,
    }

    impl World {
        async fn new(pool: PgPool) -> World {
            let me = user(&pool, "a@example.com").await;
            let chat = Uuid::new_v4();
            sqlx::query("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, 'x')").bind(chat).bind(me).execute(&pool).await.unwrap();
            World { pool, me, chat, refs: Refs::default() }
        }

        async fn draft(&mut self, tool: &str, args: Value) -> Uuid {
            self.try_draft(tool, args).await.unwrap()
        }

        async fn try_draft(&mut self, tool: &str, args: Value) -> Result<Uuid, String> {
            store(&self.pool, self.me, self.chat, &AiSettings::default(), &mut self.refs, tool, &args.to_string()).await.unwrap()
        }

        async fn content(&self, id: Uuid) -> DraftContent {
            view(&self.pool, self.me, id).await.unwrap().content
        }

        async fn apply(&self, id: Uuid) -> AppResult<ApplyOutcome> {
            apply(&self.pool, self.me, id, self.content(id).await, false).await
        }

        async fn count(&self, table: &str) -> i64 {
            sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}")).fetch_one(&self.pool).await.unwrap()
        }

        async fn titles(&self) -> Vec<String> {
            sqlx::query_scalar("SELECT title FROM tasks ORDER BY title").fetch_all(&self.pool).await.unwrap()
        }

        async fn row(&self, id: Uuid) -> Value {
            sqlx::query_scalar("SELECT to_jsonb(t) - 'updated_at' || jsonb_build_object('tags', (SELECT jsonb_agg(tag_id) FROM task_tags WHERE task_id = t.id)) FROM tasks t WHERE id = $1")
                .bind(id)
                .fetch_one(&self.pool)
                .await
                .unwrap()
        }
    }

    fn done(outcome: AppResult<ApplyOutcome>) -> DraftView {
        match outcome.unwrap() {
            ApplyOutcome::Applied(view) => *view,
            ApplyOutcome::Changed(now) => panic!("changed: {now:?}"),
        }
    }

    fn changed(outcome: AppResult<ApplyOutcome>) -> Vec<TaskNow> {
        match outcome.unwrap() {
            ApplyOutcome::Applied(_) => panic!("it was applied"),
            ApplyOutcome::Changed(now) => now,
        }
    }

    fn conflict<T>(result: AppResult<T>) {
        assert!(matches!(result, Err(AppError::Conflict(_))));
    }

    fn two_tasks() -> Value {
        json!({ "tasks": [{ "title": "Find the passport", "priority": "high", "due_date": "2026-12-27" }, { "title": "Take photos" }] })
    }

    #[sqlx::test]
    async fn the_model_cannot_save(pool: PgPool) {
        let me = user(&pool, "a@example.com").await;
        run(&pool, "UPDATE users SET is_pro = TRUE WHERE id = $1", me).await;
        let mine = task(&pool, me, "Old", "todo").await;
        let before: Value = sqlx::query_scalar("SELECT to_jsonb(t) FROM tasks t WHERE id = $1").bind(mine).fetch_one(&pool).await.unwrap();
        let app = App::new(
            &pool,
            vec![
                calls(&[("list_tasks", json!({ "match": "open" }))]),
                calls(&[
                    ("draft_tasks", two_tasks()),
                    ("draft_notes", json!({ "notebook": "New", "notes": [{ "title": "A", "markdown": "b" }] })),
                    ("draft_task_changes", json!({ "changes": [{ "ref": "t1", "action": "delete" }] })),
                    ("draft_task_changes", json!({ "changes": [{ "ref": "t7", "action": "delete" }] })),
                ]),
                answer("Three drafts."),
            ],
        )
        .await;
        let chat = Uuid::new_v4();
        let res = app.send(Some(me), "POST", &format!("/api/ai/chats/{chat}/messages"), json!({ "text": "Do it all", "tz": "UTC" })).await;
        crate::test_util::body_text(res).await;

        let after: Value = sqlx::query_scalar("SELECT to_jsonb(t) FROM tasks t").fetch_one(&pool).await.unwrap();
        assert_eq!(after, before);
        let written: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM notes) + (SELECT COUNT(*) FROM notebooks) + (SELECT COUNT(*) FROM activities)").fetch_one(&pool).await.unwrap();
        assert_eq!(written, 0);

        let view = app.call(me, "GET", &format!("/api/ai/chats/{chat}"), Value::Null).await.1;
        let shown: Vec<_> = view["messages"][1]["parts"].as_array().unwrap().iter().filter(|p| p["type"] == "draft").map(|p| p["draft_id"].as_str().unwrap().to_string()).collect();
        assert_eq!(shown.len(), 3);
        assert_eq!(view["drafts"][&shown[0]]["state"], "pending");
        assert_eq!(view["drafts"][&shown[2]]["now"][0]["title"], "Old");
        let told = app.fake.requests()[2]["messages"].to_string();
        assert!(told.contains("d1") && told.contains("t7"), "{told}");

        // Only the user's click saves, and it needs neither Pro nor allowance.
        run(&pool, "UPDATE users SET is_pro = FALSE WHERE id = $1", me).await;
        let body = json!({ "content": view["drafts"][&shown[2]]["content"] });
        run(&pool, "UPDATE tasks SET title = 'Newer' WHERE id = $1", mine).await;
        let at = |id: &str, what: &str| format!("/api/ai/drafts/{id}/{what}");
        let (code, answer) = app.call(me, "POST", &at(&shown[2], "apply"), body.clone()).await;
        assert_eq!((code, answer["changed"][0]["title"].as_str()), (409, Some("Newer")));
        let mut sure = body;
        sure["overwrite"] = true.into();
        assert_eq!(app.call(me, "POST", &at(&shown[2], "apply"), sure).await.1["state"], "applied");
        assert_eq!(app.call(me, "POST", &at(&shown[2], "undo"), Value::Null).await.1["state"], "undone");
        assert_eq!(app.call(me, "POST", &at(&shown[0], "cancel"), Value::Null).await.1["state"], "cancelled");
        let other = user(&pool, "b@example.com").await;
        for what in ["cancel", "undo"] {
            assert_eq!(app.call(other, "POST", &at(&shown[1], what), Value::Null).await.0, 404);
        }
        let theirs = json!({ "content": view["drafts"][&shown[1]]["content"] });
        assert_eq!(app.call(other, "POST", &at(&shown[1], "apply"), theirs).await.0, 404);
    }

    #[sqlx::test]
    async fn a_draft_is_added_once_with_the_users_edits(pool: PgPool) {
        let mut w = World::new(pool).await;
        let id = w.draft("draft_tasks", two_tasks()).await;
        let DraftContent::Tasks { mut tasks } = w.content(id).await else { panic!() };
        tasks[1].title = "Take new photos ".into();
        let edited = DraftContent::Tasks { tasks };
        let (a, b) = tokio::join!(apply(&w.pool, w.me, id, edited.clone(), false), apply(&w.pool, w.me, id, edited.clone(), false));
        let (won, lost) = if a.is_ok() { (a, b) } else { (b, a) };
        let view = done(won);
        conflict(lost);
        assert_eq!(w.titles().await, ["Find the passport", "Take new photos"]);
        assert_eq!(w.row(view.result.as_ref().unwrap().tasks[0]).await["due_date"], "2026-12-27");
        assert_eq!((view.state, view.can_undo), (DraftState::Applied, true));
        assert_eq!(w.count("activities").await, 2);
        // The kept draft shows what was saved.
        let DraftContent::Tasks { tasks } = view.content else { panic!() };
        assert_eq!(tasks[1].title.trim(), "Take new photos");
        conflict(cancel(&w.pool, w.me, id).await);

        let undone = undo(&w.pool, w.me, id).await.unwrap();
        assert_eq!((undone.state, undone.can_undo), (DraftState::Undone, false));
        assert_eq!(w.count("tasks").await, 0);
        conflict(undo(&w.pool, w.me, id).await);
        // It can be added again, and once.
        assert_eq!(done(apply(&w.pool, w.me, id, edited.clone(), false).await).state, DraftState::Applied);
        conflict(apply(&w.pool, w.me, id, edited, false).await);
        assert_eq!(w.count("tasks").await, 2);
    }

    #[sqlx::test]
    async fn one_bad_item_saves_nothing(pool: PgPool) {
        let mut w = World::new(pool).await;
        let id = w.draft("draft_tasks", two_tasks()).await;
        let new = |title: String| NewTask { title, description: None, priority: TaskPriority::Low, due_date: None };
        let mine = task(&w.pool, w.me, "Mine", "todo").await;
        let foreign = TaskChange { task_id: mine, action: ChangeAction::Delete, set: TaskPatch::default(), base_updated_at: Utc::now() };
        for bad in [
            DraftContent::Tasks { tasks: vec![new("Good".into()), new("x".repeat(501))] },
            DraftContent::Tasks { tasks: vec![new(" ".into())] },
            DraftContent::Tasks { tasks: vec![] },
            DraftContent::Tasks { tasks: vec![new("Many".into()); 21] },
            DraftContent::Notes { notebook: "Other kind".into(), notes: vec![NewNote { title: "a".into(), markdown: "b".into() }] },
        ] {
            assert!(matches!(apply(&w.pool, w.me, id, bad.clone(), true).await, Err(AppError::BadRequest(_))), "{bad:?}");
        }
        assert_eq!(w.titles().await, ["Mine"]);

        // A change can only touch the tasks the draft was about.
        w.refs.name(ItemKind::Task, task(&w.pool, w.me, "Asked", "todo").await);
        let id = w.draft("draft_task_changes", json!({ "changes": [{ "ref": "t1", "action": "delete" }] })).await;
        assert!(matches!(apply(&w.pool, w.me, id, DraftContent::TaskChanges { changes: vec![foreign] }, true).await, Err(AppError::BadRequest(_))));
        assert_eq!(w.titles().await, ["Asked", "Mine"]);
    }

    #[sqlx::test]
    async fn the_models_mistakes_come_back_to_it(pool: PgPool) {
        let mut w = World::new(pool).await;
        let other = user(&w.pool, "b@example.com").await;
        let theirs = task(&w.pool, other, "Theirs", "todo").await;
        w.refs.name(ItemKind::Task, theirs);
        w.refs.name(ItemKind::Task, task(&w.pool, w.me, "Mine", "todo").await);
        for (tool, args) in [
            ("draft_tasks", json!({ "tasks": [] })),
            ("draft_tasks", json!({ "tasks": [{ "title": "x".repeat(501) }] })),
            ("draft_tasks", json!({ "tasks": [{ "title": "a", "due_date": "Friday" }] })),
            ("draft_notes", json!({ "notebook": " ", "notes": [{ "title": "a", "markdown": "b" }] })),
            ("draft_notes", json!({ "notebook": "A", "notes": [{ "title": "a", "markdown": "x".repeat(20_001) }] })),
            ("draft_task_changes", json!({ "changes": [{ "ref": "t1", "action": "delete" }] })),
            ("draft_task_changes", json!({ "changes": [{ "ref": "t2", "action": "update", "set": {} }] })),
            ("draft_task_changes", json!({ "changes": [{ "ref": "t2", "action": "delete" }, { "ref": "t2", "action": "update", "set": { "title": "b" } }] })),
            ("draft_tasks", json!({ "tasks": [{ "title": "a" }], "replaces": "d4" })),
        ] {
            assert!(w.try_draft(tool, args.clone()).await.is_err(), "{tool} {args}");
        }
        assert_eq!(w.count("ai_drafts").await, 0);

        // "Make it Friday" changes the same card, until it was added.
        let first = w.draft("draft_tasks", two_tasks()).await;
        let name = w.refs.name(ItemKind::Draft, first);
        let friday = json!({ "tasks": [{ "title": "Find the passport", "due_date": "2026-12-25" }], "replaces": name });
        assert_eq!(w.draft("draft_tasks", friday.clone()).await, first);
        assert!(matches!(w.content(first).await, DraftContent::Tasks { tasks } if tasks.len() == 1));
        done(w.apply(first).await);
        assert!(w.try_draft("draft_tasks", friday).await.is_err());
    }

    #[sqlx::test]
    async fn names_in_a_draft_become_titles(pool: PgPool) {
        let mut w = World::new(pool).await;
        let ship = task(&w.pool, w.me, "Ship \"it\"", "done").await;
        let gone = task(&w.pool, w.me, "Gone", "todo").await;
        let (t1, t2) = (w.refs.name(ItemKind::Task, ship), w.refs.name(ItemKind::Task, gone));
        run(&w.pool, "DELETE FROM tasks WHERE id = $1", gone).await;
        let id = w.draft("draft_notes", json!({ "notebook": "Weeks", "notes": [{ "title": "Week", "markdown": format!("Done:\n\n- [[{t1}]]\n- [x]") }] })).await;
        let DraftContent::Notes { notes, .. } = w.content(id).await else { panic!() };
        assert_eq!(notes[0].markdown, "Done:\n\n- Ship \"it\"\n- [x]");
        let id = w.draft("draft_tasks", json!({ "tasks": [{ "title": format!("Follow up on [[{t1}]]") }] })).await;
        let DraftContent::Tasks { tasks } = w.content(id).await else { panic!() };
        assert_eq!(tasks[0].title, "Follow up on Ship \"it\"");
        // Nothing to write for these, so the model has to say it another way.
        for name in [t2.as_str(), "t9"] {
            let why = w.try_draft("draft_tasks", json!({ "tasks": [{ "title": format!("Do [[{name}]]") }] })).await.unwrap_err();
            assert!(why.contains(name), "{why}");
        }
        // A title from a source that is switched off stays out, because the draft goes back to the model.
        let args = json!({ "tasks": [{ "title": format!("Do [[{t1}]]") }] }).to_string();
        let off = AiSettings { read_tasks: false, ..Default::default() };
        assert!(store(&w.pool, w.me, w.chat, &off, &mut w.refs, "draft_tasks", &args).await.unwrap().is_err());
    }

    #[sqlx::test]
    async fn notes_go_to_the_notebook_with_that_name(pool: PgPool) {
        let mut w = World::new(pool).await;
        note(&w.pool, w.me, "Weekly Summaries", "Old", "").await;
        let args = |book: &str| json!({ "notebook": book, "notes": [{ "title": "This week", "markdown": "# Done\n- One" }] });
        let id = w.draft("draft_notes", args("weekly summaries")).await;
        assert!(view(&w.pool, w.me, id).await.unwrap().notebook_exists);
        let added = done(w.apply(id).await);
        assert_eq!((w.count("notebooks").await, w.count("notes").await), (1, 2));
        let content: Value = sqlx::query_scalar("SELECT content FROM notes WHERE id = $1").bind(added.result.unwrap().notes[0]).fetch_one(&w.pool).await.unwrap();
        assert_eq!(content["content"][0]["type"], "heading");
        undo(&w.pool, w.me, id).await.unwrap();
        assert_eq!((w.count("notebooks").await, w.count("notes").await), (1, 1));

        let id = w.draft("draft_notes", args("Brand new")).await;
        assert!(!view(&w.pool, w.me, id).await.unwrap().notebook_exists);
        let result = done(w.apply(id).await).result.unwrap();
        assert_eq!(w.count("notebooks").await, 2);
        // The user put something of their own in it, so the notebook stays.
        sqlx::query("INSERT INTO notes (user_id, notebook_id, title) VALUES ($1, $2, 'Own')").bind(w.me).bind(result.notebook).execute(&w.pool).await.unwrap();
        undo(&w.pool, w.me, id).await.unwrap();
        assert_eq!((w.count("notebooks").await, w.count("notes").await), (2, 2));

        let id = w.draft("draft_notes", args("Third")).await;
        done(w.apply(id).await);
        undo(&w.pool, w.me, id).await.unwrap();
        assert_eq!(w.count("notebooks").await, 2);
    }

    #[sqlx::test]
    async fn changes_apply_and_can_be_taken_back(pool: PgPool) {
        let mut w = World::new(pool).await;
        let (finished, gone) = (task(&w.pool, w.me, "Finished", "done").await, task(&w.pool, w.me, "Gone", "in_progress").await);
        run(&w.pool, "UPDATE tasks SET completed_at = '2026-12-01T10:00:00Z', due_date = '2026-12-02', description = 'd' WHERE id = $1", finished).await;
        run(&w.pool, "WITH t AS (INSERT INTO tags (user_id, name) SELECT user_id, 'home' FROM tasks WHERE id = $1 RETURNING id) INSERT INTO task_tags SELECT $1, id FROM t", gone).await;
        let before = (w.row(finished).await, w.row(gone).await);
        w.refs.name(ItemKind::Task, finished);
        w.refs.name(ItemKind::Task, gone);
        let id = w.draft("draft_task_changes", json!({ "changes": [
            { "ref": "t1", "action": "update", "set": { "status": "todo", "title": "Reopened", "due_date": null } },
            { "ref": "t2", "action": "delete" }
        ] })).await;
        done(w.apply(id).await);
        let now = w.row(finished).await;
        assert_eq!((&now["title"], &now["status"], &now["due_date"], &now["completed_at"], &now["description"]), (&json!("Reopened"), &json!("todo"), &Value::Null, &Value::Null, &json!("d")));
        assert_eq!(w.count("tasks").await, 1);
        undo(&w.pool, w.me, id).await.unwrap();
        assert_eq!((w.row(finished).await, w.row(gone).await), before);
        // Our own undo is not somebody else's edit: it can be added again without a warning.
        done(w.apply(id).await);
        assert_eq!(w.count("tasks").await, 1);
    }

    #[sqlx::test]
    async fn an_edit_since_the_draft_is_never_overwritten_silently(pool: PgPool) {
        let mut w = World::new(pool).await;
        let (a, b) = (task(&w.pool, w.me, "A", "todo").await, task(&w.pool, w.me, "B", "todo").await);
        w.refs.name(ItemKind::Task, a);
        w.refs.name(ItemKind::Task, b);
        let id = w.draft("draft_task_changes", json!({ "changes": [
            { "ref": "t1", "action": "update", "set": { "title": "A2" } },
            { "ref": "t2", "action": "update", "set": { "title": "B2" } }
        ] })).await;
        run(&w.pool, "UPDATE tasks SET title = 'Edited' WHERE id = $1", a).await;
        run(&w.pool, "DELETE FROM tasks WHERE id = $1", b).await;
        let now = changed(w.apply(id).await);
        assert_eq!(now.iter().map(|t| (t.id, t.title.as_str(), t.deleted)).collect::<Vec<_>>(), [(a, "Edited", false), (b, "", true)]);
        assert_eq!(w.titles().await, ["Edited"]);
        // Claiming a newer date in the request changes nothing: the stored one counts.
        let DraftContent::TaskChanges { mut changes } = w.content(id).await else { panic!() };
        changes[0].base_updated_at = Utc::now() + chrono::Duration::days(1);
        changed(apply(&w.pool, w.me, id, DraftContent::TaskChanges { changes: changes.clone() }, false).await);
        done(apply(&w.pool, w.me, id, DraftContent::TaskChanges { changes }, true).await);
        assert_eq!(w.titles().await, ["A2"]);

        // Every task is gone: there is nothing left to change.
        let id = w.draft("draft_task_changes", json!({ "changes": [{ "ref": "t1", "action": "delete" }] })).await;
        run(&w.pool, "DELETE FROM tasks WHERE id = $1", a).await;
        conflict(apply(&w.pool, w.me, id, w.content(id).await, true).await);
    }

    #[sqlx::test]
    async fn undo_never_loses_later_work_and_ends_after_a_day(pool: PgPool) {
        let mut w = World::new(pool).await;
        let id = w.draft("draft_tasks", two_tasks()).await;
        let ids = done(w.apply(id).await).result.unwrap().tasks;
        run(&w.pool, "UPDATE tasks SET title = 'Edited later' WHERE id = $1", ids[1]).await;
        conflict(undo(&w.pool, w.me, id).await);
        assert_eq!(w.titles().await, ["Edited later", "Find the passport"]);

        w.refs.name(ItemKind::Task, ids[0]);
        let change = w.draft("draft_task_changes", json!({ "changes": [{ "ref": "t1", "action": "update", "set": { "priority": "low" } }] })).await;
        done(w.apply(change).await);
        run(&w.pool, "UPDATE tasks SET title = 'Mine now' WHERE id = $1", ids[0]).await;
        conflict(undo(&w.pool, w.me, change).await);

        let late = w.draft("draft_tasks", two_tasks()).await;
        done(w.apply(late).await);
        run(&w.pool, "UPDATE ai_drafts SET applied_at = NOW() - INTERVAL '25 hours' WHERE id = $1", late).await;
        assert!(!view(&w.pool, w.me, late).await.unwrap().can_undo);
        conflict(undo(&w.pool, w.me, late).await);
        forget_old_undo(&w.pool).await.unwrap();
        let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_drafts WHERE undo IS NOT NULL").fetch_one(&w.pool).await.unwrap();
        assert_eq!(kept, 2);
    }

    #[sqlx::test]
    async fn the_model_learns_what_became_of_a_draft(pool: PgPool) {
        let mut w = World::new(pool).await;
        let id = w.draft("draft_tasks", two_tasks()).await;
        done(w.apply(id).await);
        for (role, parts) in [("user", json!([{ "type": "text", "text": "Plan it" }])), ("assistant", json!([{ "type": "draft", "draft_id": id }])), ("user", json!([{ "type": "text", "text": "Finish the first" }]))] {
            sqlx::query("INSERT INTO ai_messages (chat_id, role, parts) VALUES ($1, $2, $3)").bind(w.chat).bind(role).bind(parts).execute(&w.pool).await.unwrap();
        }
        let h = super::super::history::build(&w.pool, w.me, w.chat, &Default::default(), &mut w.refs).await.unwrap();
        assert!(h.messages[2]["content"].as_str().unwrap().contains("[[t1]], [[t2]]"), "{}", h.messages[2]);
        assert!(h.legend.contains("Take photos"));
    }
}
