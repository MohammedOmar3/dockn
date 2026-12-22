//! What the model may look up. Every query is limited to the signed-in user, whom the model can neither name
//! nor change, and to the sources switched on in Settings.
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sqlx::PgPool;
use uuid::Uuid;

use super::refs::{ItemKind, Refs};
use crate::{
    error::AppResult,
    models::ai::AiSettings,
    routes::{days::day_bounds, search},
    services::rich_text::{doc_to_text, journal_to_text},
};

const MAX_TASKS: i64 = 50;
const MAX_HITS: usize = 10;
const MAX_TEXT: usize = 12_000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DataSource {
    Tasks,
    Notes,
    Journal,
    Boards,
}

impl DataSource {
    pub const ALL: [DataSource; 4] = [DataSource::Tasks, DataSource::Notes, DataSource::Journal, DataSource::Boards];

    /// As stored in `ai_messages.used`, and as the user knows it.
    pub fn key(self) -> &'static str {
        match self {
            DataSource::Tasks => "tasks",
            DataSource::Notes => "notes",
            DataSource::Journal => "journal",
            DataSource::Boards => "whiteboards",
        }
    }

    pub fn enabled(self, s: &AiSettings) -> bool {
        match self {
            DataSource::Tasks => s.read_tasks,
            DataSource::Notes => s.read_notes,
            DataSource::Journal => s.read_journal,
            DataSource::Boards => s.read_boards,
        }
    }
}

pub struct ToolCtx<'a> {
    pub pool: &'a PgPool,
    pub user_id: Uuid,
    pub tz: Tz,
    pub now: DateTime<Utc>,
    pub settings: &'a AiSettings,
    pub refs: &'a mut Refs,
}

#[derive(Debug, Default)]
pub struct ToolOutput {
    pub json: Value,
    /// What was read, for the "Read 9 tasks" line.
    pub refs: Vec<String>,
    /// Which sources the output holds something from.
    pub sources: Vec<DataSource>,
}

/// A mistake the model can read and put right.
pub fn mistake(text: impl Into<String>) -> ToolOutput {
    ToolOutput { json: json!({ "error": text.into() }), ..Default::default() }
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({ "type": "function", "function": {
        "name": name,
        "description": description,
        "parameters": { "type": "object", "properties": properties, "required": required }
    } })
}

pub fn definitions(s: &AiSettings) -> Vec<Value> {
    let date = |what: &str| json!({ "type": "string", "description": format!("{what}, as YYYY-MM-DD") });
    let any = DataSource::ALL.iter().any(|d| d.enabled(s));
    let mut tools = vec![];
    if s.read_tasks {
        tools.push(tool(
            "list_tasks",
            "Lists the user's tasks. finished: finished in the period. worked_on: finished, edited or in progress in the period. due: due in the period. open and overdue need no period; tasks left over from earlier days are the overdue ones. Without a period it means today.",
            json!({
                "match": { "type": "string", "enum": ["finished", "worked_on", "due", "open", "overdue"] },
                "from": date("First day"),
                "to": date("Last day, included")
            }),
            &["match"],
        ));
    }
    if any {
        tools.push(tool(
            "search",
            "Finds the user's items that contain a word or phrase exactly as written. One short word works best.",
            json!({ "query": { "type": "string" } }),
            &["query"],
        ));
    }
    if s.read_notes {
        tools.push(tool("read_note", "Reads one note in full.", json!({ "ref": { "type": "string", "description": "The note's name, such as n1" } }), &["ref"]));
        tools.push(tool("list_notebooks", "Lists the user's notebooks and the titles of the notes in them.", json!({}), &[]));
    }
    if any {
        tools.push(tool("read_day", "Reads one day: what the user wrote in the journal and what they did in dockn.", json!({ "date": date("The day") }), &["date"]));
    }
    if s.read_boards {
        tools.push(tool("list_boards", "Lists the names of the user's whiteboards. Their drawings can't be read.", json!({}), &[]));
    }
    if s.web_search {
        tools.push(tool(
            "web_search",
            "Searches the web. The words go to an outside search company: write a short general query and never put anything from the user's items or anything private in it.",
            json!({ "query": { "type": "string", "description": "At most 200 characters" } }),
            &["query"],
        ));
    }
    let replaces = json!({ "type": "string", "description": "The name of a draft the user has not added yet, such as d1, to change it instead of making another" });
    let priority = json!({ "type": "string", "enum": ["low", "medium", "high", "urgent"] });
    tools.push(tool(
        "draft_tasks",
        "Shows the user new tasks to add. Saves nothing.",
        json!({
            "tasks": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "required": ["title"], "properties": {
                "title": { "type": "string" },
                "description": { "type": "string", "description": "Only what the title can't hold" },
                "priority": priority,
                "due_date": date("When it is due")
            } } },
            "replaces": replaces
        }),
        &["tasks"],
    ));
    tools.push(tool(
        "draft_notes",
        "Shows the user new notes to add to a notebook. A notebook with that name is used, or made if there is none. Saves nothing.",
        json!({
            "notebook": { "type": "string", "description": "The notebook's name" },
            "notes": { "type": "array", "minItems": 1, "maxItems": 10, "items": { "type": "object", "required": ["title", "markdown"], "properties": {
                "title": { "type": "string" },
                "markdown": { "type": "string", "description": "The whole note as Markdown, without the title. Write the titles of items in full. Names like [[t1]] only work in your answer, not here." }
            } } },
            "replaces": replaces
        }),
        &["notebook", "notes"],
    ));
    if s.read_tasks {
        tools.push(tool(
            "draft_task_changes",
            "Shows the user changes to tasks that exist: edit, finish, reopen or delete them. Saves nothing.",
            json!({
                "changes": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "required": ["ref", "action"], "properties": {
                    "ref": { "type": "string", "description": "The task's name, such as t1" },
                    "action": { "type": "string", "enum": ["update", "delete"] },
                    "set": { "type": "object", "description": "For update: only the fields that change", "properties": {
                        "title": { "type": "string" },
                        "description": { "type": "string" },
                        "status": { "type": "string", "enum": ["todo", "in_progress", "done", "cancelled"] },
                        "priority": priority,
                        "due_date": { "type": ["string", "null"], "description": "YYYY-MM-DD, or null for no date" }
                    } }
                } } },
                "replaces": replaces
            }),
            &["changes"],
        ));
    }
    tools
}

/// Whether this is a draft tool the model was offered.
pub fn is_draft(name: &str, s: &AiSettings) -> bool {
    matches!(name, "draft_tasks" | "draft_notes") || (name == "draft_task_changes" && s.read_tasks)
}

/// Runs a reading tool. Mistakes by the model come back as an `error` it can read; only trouble with the
/// database is an `Err`.
pub async fn read(ctx: &mut ToolCtx<'_>, name: &str, args: &str) -> AppResult<ToolOutput> {
    // Some models send nothing at all for a tool without arguments.
    let args = if args.trim().is_empty() { "{}" } else { args };
    let s = ctx.settings;
    let any = DataSource::ALL.iter().any(|d| d.enabled(s));
    macro_rules! parsed {
        () => {
            match serde_json::from_str(args) {
                Ok(a) => a,
                Err(e) => return Ok(mistake(format!("Those arguments don't fit: {e}"))),
            }
        };
    }
    match name {
        "list_tasks" if s.read_tasks => list_tasks(ctx, parsed!()).await,
        "search" if any => find(ctx, parsed!()).await,
        "read_note" if s.read_notes => read_note(ctx, parsed!()).await,
        "list_notebooks" if s.read_notes => list_notebooks(ctx).await,
        "read_day" if any => read_day(ctx, parsed!()).await,
        "list_boards" if s.read_boards => list_boards(ctx).await,
        _ => Ok(mistake("There is no such tool, or the user switched it off in Settings.")),
    }
}

#[derive(Deserialize)]
struct ListTasks {
    r#match: Match,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Match {
    Finished,
    WorkedOn,
    Due,
    Open,
    Overdue,
}

async fn list_tasks(ctx: &mut ToolCtx<'_>, args: ListTasks) -> AppResult<ToolOutput> {
    let today = ctx.now.with_timezone(&ctx.tz).date_naive();
    let from = args.from.unwrap_or_else(|| args.to.unwrap_or(today));
    let to = args.to.unwrap_or_else(|| today.max(from));
    if from > to {
        return Ok(mistake("`from` is after `to`"));
    }
    let (Ok((start, _)), Ok((_, end))) = (day_bounds(from, ctx.tz.name()), day_bounds(to, ctx.tz.name())) else {
        return Ok(mistake("Those dates are out of range"));
    };
    let by = match args.r#match {
        Match::Finished => "finished",
        Match::WorkedOn => "worked_on",
        Match::Due => "due",
        Match::Open => "open",
        Match::Overdue => "overdue",
    };
    let rows = sqlx::query!(
        r#"
        SELECT t.id, t.title, t.description, t.status::TEXT AS "status!", t.priority::TEXT AS "priority!",
               t.due_date, t.completed_at, COUNT(*) OVER () AS "total!"
        FROM tasks t
        WHERE t.user_id = $1 AND CASE $2::TEXT
            WHEN 'finished'  THEN t.completed_at >= $3 AND t.completed_at < $4
            WHEN 'due'       THEN t.due_date BETWEEN $5 AND $6
            WHEN 'open'      THEN t.status IN ('todo', 'in_progress')
            WHEN 'overdue'   THEN t.status IN ('todo', 'in_progress') AND t.due_date < $7
            WHEN 'worked_on' THEN (t.completed_at >= $3 AND t.completed_at < $4)
                OR (t.status = 'in_progress' AND t.created_at < $4)
                OR EXISTS (
                    SELECT 1 FROM activities a
                    WHERE a.user_id = $1 AND a.entity_id = t.id AND a.activity_type = 'task_updated'
                      AND a.timestamp >= $3 AND a.timestamp < $4
                )
            ELSE FALSE END
        ORDER BY t.completed_at DESC NULLS LAST, t.due_date ASC NULLS LAST, t.created_at
        LIMIT $8
        "#,
        ctx.user_id,
        by,
        start,
        end,
        from,
        to,
        today,
        MAX_TASKS
    )
    .fetch_all(ctx.pool)
    .await?;

    let total = rows.first().map_or(0, |r| r.total);
    let mut out = ToolOutput { sources: vec![DataSource::Tasks], ..Default::default() };
    let tasks: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let name = ctx.refs.name(ItemKind::Task, r.id);
            out.refs.push(name.clone());
            compact(json!({
                "ref": name,
                "title": r.title,
                "details": r.description.map(|d| cut(&d, 300).0),
                "status": r.status,
                "priority": r.priority,
                "due": r.due_date,
                "finished": r.completed_at.map(|t| t.with_timezone(&ctx.tz).format("%Y-%m-%d %H:%M").to_string())
            }))
        })
        .collect();
    out.json = json!({ "tasks": tasks, "total": total });
    Ok(out)
}

#[derive(Deserialize)]
struct Find {
    query: String,
}

async fn find(ctx: &mut ToolCtx<'_>, args: Find) -> AppResult<ToolOutput> {
    let query = args.query.replace('\0', "");
    if query.trim().is_empty() {
        return Ok(mistake("`query` is empty"));
    }
    let s = ctx.settings;
    let kinds = search::Kinds { tasks: s.read_tasks, notes: s.read_notes, logs: s.read_journal, boards: s.read_boards };
    let found = search::find(ctx.pool, ctx.user_id, &query, kinds).await?;
    let mut out = ToolOutput::default();
    let mut json = Map::new();
    let mut add = |source: DataSource, on: bool, hits: Vec<(String, Value)>| {
        if !on {
            return;
        }
        if !hits.is_empty() {
            out.sources.push(source);
        }
        let (names, values): (Vec<_>, Vec<_>) = hits.into_iter().unzip();
        out.refs.extend(names);
        json.insert(source.key().into(), values.into());
    };
    let refs = &mut *ctx.refs;
    let tasks = found.tasks.into_iter().take(MAX_HITS).map(|t| {
        let n = refs.name(ItemKind::Task, t.id);
        (n.clone(), json!({ "ref": n, "title": t.title, "status": t.status }))
    });
    add(DataSource::Tasks, kinds.tasks, tasks.collect());
    let notes = found.notes.into_iter().take(MAX_HITS).map(|t| {
        let n = refs.name(ItemKind::Note, t.id);
        (n.clone(), json!({ "ref": n, "title": t.title, "excerpt": t.content_snippet }))
    });
    add(DataSource::Notes, kinds.notes, notes.collect());
    let days = found.logs.into_iter().take(MAX_HITS).map(|t| {
        let n = refs.name(ItemKind::Day, t.log_date);
        (n.clone(), json!({ "ref": n, "date": t.log_date, "excerpt": t.content_snippet }))
    });
    add(DataSource::Journal, kinds.logs, days.collect());
    let boards = found.boards.into_iter().take(MAX_HITS).map(|t| {
        let n = refs.name(ItemKind::Board, t.id);
        (n.clone(), json!({ "ref": n, "title": t.title }))
    });
    add(DataSource::Boards, kinds.boards, boards.collect());
    out.json = json.into();
    Ok(out)
}

#[derive(Deserialize)]
struct ReadNote {
    r#ref: String,
}

async fn read_note(ctx: &mut ToolCtx<'_>, args: ReadNote) -> AppResult<ToolOutput> {
    let Some(id) = ctx.refs.uuid(&args.r#ref, ItemKind::Note) else {
        return Ok(mistake("No note has that name. Use search or list_notebooks first."));
    };
    let row = sqlx::query!(
        "SELECT n.title, n.content, b.name FROM notes n JOIN notebooks b ON b.id = n.notebook_id WHERE n.id = $1 AND n.user_id = $2",
        id,
        ctx.user_id
    )
    .fetch_optional(ctx.pool)
    .await?;
    let Some(row) = row else { return Ok(mistake("That note no longer exists.")) };
    let (text, was_cut) = cut(&doc_to_text(&row.content), MAX_TEXT);
    let mut json = json!({ "ref": args.r#ref, "title": row.title, "notebook": row.name, "text": text });
    if was_cut {
        json["cut"] = true.into();
    }
    Ok(ToolOutput { json, refs: vec![args.r#ref], sources: vec![DataSource::Notes] })
}

async fn list_notebooks(ctx: &mut ToolCtx<'_>) -> AppResult<ToolOutput> {
    let rows = sqlx::query!(
        r#"
        SELECT b.id, b.name, n.id AS "note_id?", n.title AS "title?"
        FROM notebooks b LEFT JOIN notes n ON n.notebook_id = b.id AND n.user_id = b.user_id
        WHERE b.user_id = $1
        ORDER BY b.display_order, b.created_at, n.display_order, n.updated_at DESC
        LIMIT 300
        "#,
        ctx.user_id
    )
    .fetch_all(ctx.pool)
    .await?;
    let mut out = ToolOutput { sources: vec![DataSource::Notes], ..Default::default() };
    let mut books: Vec<Value> = vec![];
    for row in rows {
        let name = ctx.refs.name(ItemKind::Notebook, row.id);
        if books.last().map_or(true, |b| b["ref"] != name.as_str()) {
            books.push(json!({ "ref": name, "name": row.name, "notes": [] }));
            out.refs.push(name);
        }
        if let (Some(id), Some(title), Some(book)) = (row.note_id, row.title, books.last_mut()) {
            let note = json!({ "ref": ctx.refs.name(ItemKind::Note, id), "title": title });
            book["notes"].as_array_mut().expect("made above").push(note);
        }
    }
    out.json = json!({ "notebooks": books });
    Ok(out)
}

#[derive(Deserialize)]
struct ReadDay {
    date: NaiveDate,
}

async fn read_day(ctx: &mut ToolCtx<'_>, args: ReadDay) -> AppResult<ToolOutput> {
    let Ok((start, end)) = day_bounds(args.date, ctx.tz.name()) else {
        return Ok(mistake("That date is out of range"));
    };
    let mut out = ToolOutput::default();
    let mut json = Map::new();
    json.insert("date".into(), args.date.to_string().into());

    if ctx.settings.read_journal {
        let content = sqlx::query_scalar!("SELECT content FROM daily_logs WHERE user_id = $1 AND log_date = $2", ctx.user_id, args.date)
            .fetch_optional(ctx.pool)
            .await?;
        let (text, _) = cut(&content.map(|c| journal_to_text(&c, ctx.tz)).unwrap_or_default(), MAX_TEXT);
        if !text.is_empty() {
            out.sources.push(DataSource::Journal);
            out.refs.push(ctx.refs.name(ItemKind::Day, args.date));
        }
        json.insert("journal".into(), text.into());
    }

    // Each entity's current title. Notes and whiteboards that were deleted drop out, as on the day page.
    let rows = sqlx::query!(
        r#"
        SELECT a.activity_type, a.entity_type, a.entity_id, a.description, a.timestamp,
               COALESCE(t.title, n.title, w.title) AS title
        FROM activities a
        LEFT JOIN tasks t ON a.entity_type = 'task' AND t.id = a.entity_id AND t.user_id = a.user_id
        LEFT JOIN notes n ON a.entity_type = 'note' AND n.id = a.entity_id AND n.user_id = a.user_id
        LEFT JOIN whiteboards w ON a.entity_type = 'whiteboard' AND w.id = a.entity_id AND w.user_id = a.user_id
        WHERE a.user_id = $1 AND a.timestamp >= $2 AND a.timestamp < $3
        ORDER BY a.timestamp
        LIMIT 200
        "#,
        ctx.user_id,
        start,
        end
    )
    .fetch_all(ctx.pool)
    .await?;
    let mut done: Vec<Value> = vec![];
    for row in rows {
        let (source, kind) = match row.entity_type.as_str() {
            "task" => (DataSource::Tasks, ItemKind::Task),
            "note" => (DataSource::Notes, ItemKind::Note),
            "whiteboard" => (DataSource::Boards, ItemKind::Board),
            _ => (DataSource::Journal, ItemKind::Day),
        };
        if !source.enabled(ctx.settings) || (matches!(source, DataSource::Notes | DataSource::Boards) && row.title.is_none()) {
            continue;
        }
        if !out.sources.contains(&source) {
            out.sources.push(source);
        }
        let name = row.entity_id.filter(|_| row.title.is_some()).map(|id| ctx.refs.name(kind, id));
        done.push(compact(json!({
            "time": row.timestamp.with_timezone(&ctx.tz).format("%H:%M").to_string(),
            "what": row.activity_type,
            "ref": name,
            "title": row.title.unwrap_or(row.description)
        })));
    }
    json.insert("activity".into(), done.into());
    out.json = json.into();
    Ok(out)
}

async fn list_boards(ctx: &mut ToolCtx<'_>) -> AppResult<ToolOutput> {
    let rows = sqlx::query!("SELECT id, title FROM whiteboards WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100", ctx.user_id)
        .fetch_all(ctx.pool)
        .await?;
    let mut out = ToolOutput { sources: vec![DataSource::Boards], ..Default::default() };
    let boards: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let name = ctx.refs.name(ItemKind::Board, r.id);
            out.refs.push(name.clone());
            json!({ "ref": name, "title": r.title })
        })
        .collect();
    out.json = json!({ "whiteboards": boards });
    Ok(out)
}

/// The first `max` characters, and whether there were more.
fn cut(text: &str, max: usize) -> (String, bool) {
    match text.char_indices().nth(max) {
        Some((at, _)) => (text[..at].to_string(), true),
        None => (text.to_string(), false),
    }
}

/// Leaves out empty fields: the model pays for every one.
fn compact(mut value: Value) -> Value {
    if let Some(map) = value.as_object_mut() {
        map.retain(|_, v| !v.is_null());
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{board, journal, note, run, task, user};
    use chrono::TimeZone;
    use sqlx::PgPool;

    struct World {
        pool: PgPool,
        me: Uuid,
        refs: Refs,
        settings: AiSettings,
        tz: Tz,
    }

    impl World {
        /// Two users with the same kinds of things. Everything of the other one is called "Secret".
        async fn new(pool: PgPool) -> World {
            let (me, other) = (user(&pool, "a@example.com").await, user(&pool, "b@example.com").await);
            for (uid, word) in [(me, "Mine"), (other, "Secret")] {
                task(&pool, uid, &format!("{word} tent task"), "done").await;
                note(&pool, uid, &format!("{word} book"), &format!("{word} tent note"), &format!("{word} words about a tent")).await;
                journal(&pool, uid, "2026-12-21", &format!("{word} day with a tent")).await;
                board(&pool, uid, &format!("{word} tent board")).await;
            }
            sqlx::query("UPDATE tasks SET completed_at = '2026-12-21T12:00:00Z'").execute(&pool).await.unwrap();
            World { pool, me, refs: Refs::default(), settings: AiSettings::default(), tz: chrono_tz::Europe::London }
        }

        async fn read(&mut self, name: &str, args: Value) -> ToolOutput {
            let now = Utc.with_ymd_and_hms(2026, 12, 22, 10, 0, 0).unwrap();
            let mut ctx = ToolCtx { pool: &self.pool, user_id: self.me, tz: self.tz, now, settings: &self.settings, refs: &mut self.refs };
            read(&mut ctx, name, &args.to_string()).await.unwrap()
        }

        async fn titles(&mut self, args: Value) -> Vec<String> {
            let out = self.read("list_tasks", args).await.json;
            let mut titles: Vec<_> = out["tasks"].as_array().unwrap_or_else(|| panic!("{out}")).iter().map(|t| t["title"].as_str().unwrap().to_string()).collect();
            titles.sort();
            titles
        }
    }

    fn names(settings: &AiSettings) -> Vec<String> {
        definitions(settings).iter().map(|d| d["function"]["name"].as_str().unwrap().to_string()).collect()
    }

    #[sqlx::test]
    async fn no_tool_ever_shows_another_users_things(pool: PgPool) {
        let mut w = World::new(pool).await;
        for (name, args) in [
            ("list_tasks", json!({ "match": "finished", "from": "2026-12-01", "to": "2026-12-31" })),
            ("search", json!({ "query": "tent" })),
            ("list_notebooks", json!({})),
            ("read_day", json!({ "date": "2026-12-21" })),
            ("list_boards", json!({})),
        ] {
            let out = w.read(name, args).await;
            let raw = out.json.to_string();
            assert!(raw.contains("Mine"), "{name}: {raw}");
            assert!(!raw.contains("Secret"), "{name}: {raw}");
            assert!(!out.refs.is_empty() && !out.sources.is_empty(), "{name}");
        }
        let n = w.refs.name(ItemKind::Note, sqlx::query_scalar::<_, Uuid>("SELECT id FROM notes WHERE title LIKE 'Secret%'").fetch_one(&w.pool).await.unwrap());
        let out = w.read("read_note", json!({ "ref": n })).await;
        assert!(out.json["error"].is_string() && !out.json.to_string().contains("Secret"));
        let mine = w.refs.name(ItemKind::Note, sqlx::query_scalar::<_, Uuid>("SELECT id FROM notes WHERE title LIKE 'Mine%'").fetch_one(&w.pool).await.unwrap());
        let out = w.read("read_note", json!({ "ref": mine })).await;
        assert_eq!(out.json["text"], "Mine words about a tent");
        assert_eq!(out.json["notebook"], "Mine book");
    }

    #[sqlx::test]
    async fn finished_uses_the_users_own_midnight(pool: PgPool) {
        let mut w = World::new(pool).await;
        let id = task(&w.pool, w.me, "Late night", "done").await;
        // 00:30 on 22 December in Tokyo, still 21 December in London.
        run(&w.pool, "UPDATE tasks SET completed_at = '2026-12-21T15:30:00Z' WHERE id = $1", id).await;
        let the_21st = json!({ "match": "finished", "from": "2026-12-21", "to": "2026-12-21" });
        assert_eq!(w.titles(the_21st.clone()).await, ["Late night", "Mine tent task"]);
        w.tz = chrono_tz::Asia::Tokyo;
        assert_eq!(w.titles(the_21st).await, ["Mine tent task"]);
        assert_eq!(w.titles(json!({ "match": "finished", "from": "2026-12-22" })).await, ["Late night"]);
    }

    #[sqlx::test]
    async fn tasks_are_matched_by_what_happened_to_them(pool: PgPool) {
        let mut w = World::new(pool).await;
        let (p, me) = (w.pool.clone(), w.me);
        let due = |d: &'static str| format!("UPDATE tasks SET due_date = '{d}' WHERE id = $1");
        run(&p, &due("2026-12-20"), task(&p, me, "Overdue", "todo").await).await;
        run(&p, &due("2026-12-24"), task(&p, me, "Due soon", "todo").await).await;
        run(&p, &due("2026-12-20"), task(&p, me, "Dropped", "cancelled").await).await;
        task(&p, me, "Under way", "in_progress").await;
        let edited = task(&p, me, "Edited", "todo").await;
        run(&p, "INSERT INTO activities (user_id, activity_type, entity_id, entity_type, description, timestamp) SELECT user_id, 'task_updated', id, 'task', 'x', '2026-12-21T09:00:00Z' FROM tasks WHERE id = $1", edited).await;
        run(&p, "UPDATE tasks SET created_at = '2026-12-01' WHERE user_id = $1", me).await;

        assert_eq!(w.titles(json!({ "match": "overdue" })).await, ["Overdue"]);
        assert_eq!(w.titles(json!({ "match": "due", "from": "2026-12-22", "to": "2026-12-28" })).await, ["Due soon"]);
        assert_eq!(w.titles(json!({ "match": "open" })).await, ["Due soon", "Edited", "Overdue", "Under way"]);
        assert_eq!(w.titles(json!({ "match": "worked_on", "from": "2026-12-15", "to": "2026-12-21" })).await, ["Edited", "Mine tent task", "Under way"]);
        assert_eq!(w.titles(json!({ "match": "worked_on", "from": "2026-11-01", "to": "2026-11-30" })).await, Vec::<String>::new());
    }

    #[sqlx::test]
    async fn long_lists_and_notes_are_cut_and_say_so(pool: PgPool) {
        let mut w = World::new(pool).await;
        sqlx::query("INSERT INTO tasks (user_id, title) SELECT $1, 'Bulk ' || g FROM generate_series(1, 60) g").bind(w.me).execute(&w.pool).await.unwrap();
        let out = w.read("list_tasks", json!({ "match": "open" })).await;
        assert_eq!((out.json["tasks"].as_array().unwrap().len(), out.json["total"].as_i64()), (50, Some(60)));
        let id = note(&w.pool, w.me, "Long", "Long", &"é".repeat(13_000)).await;
        let name = w.refs.name(ItemKind::Note, id);
        let out = w.read("read_note", json!({ "ref": name })).await;
        assert_eq!(out.json["text"].as_str().unwrap().chars().count(), 12_000);
        assert_eq!(out.json["cut"], true);
    }

    #[sqlx::test]
    async fn a_switched_off_source_is_never_offered_or_read(pool: PgPool) {
        let mut w = World::new(pool).await;
        assert_eq!(
            names(&w.settings),
            ["list_tasks", "search", "read_note", "list_notebooks", "read_day", "list_boards", "web_search", "draft_tasks", "draft_notes", "draft_task_changes"]
        );

        w.settings = AiSettings { read_notes: false, read_boards: false, web_search: false, ..Default::default() };
        assert_eq!(names(&w.settings), ["list_tasks", "search", "read_day", "draft_tasks", "draft_notes", "draft_task_changes"]);
        assert!(w.read("list_notebooks", json!({})).await.json["error"].is_string());
        assert!(w.read("list_boards", json!({})).await.json["error"].is_string());
        let found = w.read("search", json!({ "query": "tent" })).await;
        assert!(found.json.get("notes").is_none() && found.json.get("whiteboards").is_none(), "{}", found.json);
        assert_eq!(found.sources, [DataSource::Tasks, DataSource::Journal]);

        sqlx::query("INSERT INTO activities (user_id, activity_type, entity_id, entity_type, description, timestamp) SELECT user_id, 'note_updated', id, 'note', 'Updated note', '2026-12-21T09:00:00Z' FROM notes").execute(&w.pool).await.unwrap();
        let day = w.read("read_day", json!({ "date": "2026-12-21" })).await;
        assert!(!day.json.to_string().contains("note"), "{}", day.json);
        assert!(day.json["journal"].as_str().unwrap().contains("Mine day"));

        w.settings = AiSettings { read_journal: false, ..Default::default() };
        let day = w.read("read_day", json!({ "date": "2026-12-21" })).await;
        assert!(day.json.get("journal").is_none());
        assert!(day.json.to_string().contains("Mine tent note"));

        w.settings = AiSettings { read_tasks: false, read_notes: false, read_journal: false, read_boards: false, web_search: true, model: w.settings.model };
        assert_eq!(names(&w.settings), ["web_search", "draft_tasks", "draft_notes"]);
        assert!(!is_draft("draft_task_changes", &w.settings));
        for (name, args) in [("search", json!({ "query": "tent" })), ("read_day", json!({ "date": "2026-12-21" })), ("list_tasks", json!({ "match": "open" }))] {
            assert!(w.read(name, args).await.json["error"].is_string(), "{name}");
        }
    }

    #[sqlx::test]
    async fn mistakes_by_the_model_become_answers_it_can_read(pool: PgPool) {
        let mut w = World::new(pool).await;
        for (name, args) in [
            ("read_note", json!({ "ref": "n99" })),
            ("read_note", json!({})),
            ("read_day", json!({ "date": "yesterday" })),
            ("list_tasks", json!({ "match": "finished", "from": "2026-12-22", "to": "2026-12-01" })),
            ("list_tasks", json!({ "match": "all of them" })),
            ("search", json!({ "query": " " })),
            ("drop_table", json!({})),
        ] {
            let out = w.read(name, args.clone()).await;
            assert!(out.json["error"].is_string(), "{name} {args}: {}", out.json);
        }
    }
}
