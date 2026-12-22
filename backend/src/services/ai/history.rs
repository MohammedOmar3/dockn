//! The earlier part of a chat, as the model gets to see it.
use serde_json::{json, Value};
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

use super::{
    drafts::DraftResult,
    refs::{lookup, mentioned, ItemKind, Refs},
    tools::DataSource,
};
use crate::{
    error::AppResult,
    models::ai::{AiSettings, DraftContent, DraftState, Part},
};

/// About 24,000 tokens.
pub const MAX_CHARS: usize = 96_000;

pub struct History {
    pub messages: Vec<Value>,
    /// What the names in it stand for right now, one a line.
    pub legend: String,
    /// The sources behind all of it. What is said next may repeat them.
    pub used: Vec<DataSource>,
}

struct Draft {
    content: DraftContent,
    state: DraftState,
    result: DraftResult,
}

pub async fn build(pool: &PgPool, user_id: Uuid, chat_id: Uuid, settings: &AiSettings, refs: &mut Refs) -> AppResult<History> {
    let rows = sqlx::query!(
        "SELECT role, parts, used FROM ai_messages WHERE chat_id = $1 AND status <> 'running' ORDER BY seq DESC LIMIT 80",
        chat_id
    )
    .fetch_all(pool)
    .await?;
    let drafts: HashMap<Uuid, Draft> = sqlx::query!(
        r#"SELECT id, content, state AS "state: DraftState", result FROM ai_drafts WHERE chat_id = $1 AND user_id = $2"#,
        chat_id,
        user_id
    )
    .fetch_all(pool)
    .await?
    .into_iter()
    .filter_map(|r| Some((r.id, Draft { content: serde_json::from_value(r.content).ok()?, state: r.state, result: r.result.and_then(|x| serde_json::from_value(x).ok()).unwrap_or_default() })))
    .collect();

    // Newest first, until it is full. One turn is an answer with the drafts it made.
    let mut turns: Vec<Vec<Value>> = vec![];
    let mut size = 0;
    let mut used: Vec<DataSource> = vec![];
    for row in rows {
        let from: Vec<DataSource> = DataSource::ALL.into_iter().filter(|d| row.used.iter().any(|u| u == d.key())).collect();
        let turn = if row.role == "user" {
            vec![json!({ "role": "user", "content": plain_text(&parts(row.parts)) })]
        } else {
            answer(parts(row.parts), &from, settings, &drafts, refs)
        };
        size += turn.iter().map(weight).sum::<usize>();
        if size > MAX_CHARS && !turns.is_empty() {
            break;
        }
        turns.push(turn);
        // An answer that is left out tells the model nothing.
        if from.iter().all(|d| d.enabled(settings)) {
            used.extend(from);
        }
    }
    while turns.last().is_some_and(|t| t[0]["role"] != "user") {
        turns.pop();
    }
    let messages: Vec<Value> = turns.into_iter().rev().flatten().collect();

    let names: Vec<String> = messages
        .iter()
        .flat_map(|m| {
            let mut found = mentioned(m["content"].as_str().unwrap_or_default());
            for call in m["tool_calls"].as_array().into_iter().flatten() {
                let args: Value = serde_json::from_str(call["function"]["arguments"].as_str().unwrap_or("{}")).unwrap_or_default();
                found.extend(args["changes"].as_array().into_iter().flatten().filter_map(|c| c["ref"].as_str().map(str::to_string)));
            }
            found
        })
        .collect();
    let known: Vec<_> = lookup(pool, user_id, refs, Some(&names)).await?.into_iter().filter(|(_, item)| item.kind.readable(settings)).collect();
    used.extend(known.iter().filter_map(|(_, item)| item.kind.source()));
    let used = DataSource::ALL.into_iter().filter(|d| used.contains(d)).collect();
    let legend: Vec<String> = known
        .into_iter()
        .map(|(name, item)| match (item.deleted, &item.status) {
            (true, _) => format!("{name}: deleted"),
            (false, Some(status)) => format!("{name}: {:?} \"{}\", {status}", item.kind, item.title).to_string(),
            (false, None) => format!("{name}: {:?} \"{}\"", item.kind, item.title),
        })
        .collect();
    Ok(History { messages, legend: legend.join("\n"), used })
}

fn parts(value: Value) -> Vec<Part> {
    serde_json::from_value(value).unwrap_or_default()
}

fn plain_text(parts: &[Part]) -> String {
    let texts: Vec<&str> = parts.iter().filter_map(|p| if let Part::Text { text } = p { Some(text.as_str()) } else { None }).collect();
    texts.join("\n\n")
}

fn weight(message: &Value) -> usize {
    let args = message["tool_calls"].as_array().into_iter().flatten().filter_map(|c| c["function"]["arguments"].as_str());
    message["content"].as_str().map_or(0, str::len) + args.map(str::len).sum::<usize>()
}

fn answer(parts: Vec<Part>, used: &[DataSource], settings: &AiSettings, drafts: &HashMap<Uuid, Draft>, refs: &mut Refs) -> Vec<Value> {
    // An answer built from notes is notes: with notes off, the model must not see it again.
    let off: Vec<&str> = used.iter().filter(|d| !d.enabled(settings)).map(|d| d.key()).collect();
    if !off.is_empty() {
        return vec![json!({ "role": "assistant", "content": format!("[Left out: reading {} is off]", off.join(" and ")) })];
    }
    let mut text = plain_text(&parts);
    let (mut calls, mut results) = (vec![], vec![]);
    for part in &parts {
        match part {
            Part::Sources { sources } => {
                for s in sources {
                    text.push_str(&format!("\n[{}] {} {}", s.n, s.title, s.url));
                }
            }
            Part::Draft { draft_id } => {
                let Some(draft) = drafts.get(draft_id) else { continue };
                let name = refs.name(ItemKind::Draft, draft_id);
                let call_id = format!("{name}_{}", calls.len());
                let (tool, args) = arguments(&draft.content, refs);
                calls.push(json!({ "id": call_id, "type": "function", "function": { "name": tool, "arguments": args.to_string() } }));
                let state = match draft.state {
                    DraftState::Pending => "It waits for the user to add it.".into(),
                    DraftState::Applied => {
                        let tasks = draft.result.tasks.iter().map(|id| (ItemKind::Task, id));
                        let notes = draft.result.notes.iter().map(|id| (ItemKind::Note, id));
                        let made: Vec<String> = tasks.chain(notes).map(|(kind, id)| format!("[[{}]]", refs.name(kind, id))).collect();
                        format!("The user added it. It is now {}.", if made.is_empty() { "done".into() } else { made.join(", ") })
                    }
                    DraftState::Cancelled => "The user cancelled it.".into(),
                    DraftState::Undone => "The user added it and then took it back.".to_string(),
                };
                results.push(json!({ "role": "tool", "tool_call_id": call_id, "content": format!("Shown to the user as {name}. {state}") }));
            }
            _ => {}
        }
    }
    if text.trim().is_empty() && calls.is_empty() {
        text = "[No answer]".into();
    }
    let mut said = json!({ "role": "assistant", "content": text });
    if !calls.is_empty() {
        said["tool_calls"] = calls.into();
    }
    let mut turn = vec![said];
    turn.append(&mut results);
    turn
}

/// The draft as the model wrote it: names instead of ids.
fn arguments(content: &DraftContent, refs: &mut Refs) -> (&'static str, Value) {
    match content {
        DraftContent::Tasks { tasks } => ("draft_tasks", json!({ "tasks": tasks })),
        DraftContent::Notes { notebook, notes } => ("draft_notes", json!({ "notebook": notebook, "notes": notes })),
        DraftContent::TaskChanges { changes } => {
            let changes: Vec<Value> = changes
                .iter()
                .map(|c| json!({ "ref": refs.name(ItemKind::Task, c.task_id), "action": c.action, "set": c.set }))
                .collect();
            ("draft_task_changes", json!({ "changes": changes }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ai::{NewTask, WebSource};
    use crate::test_util::{task, user};
    use serde_json::json;

    struct Chat {
        pool: PgPool,
        me: Uuid,
        id: Uuid,
        refs: Refs,
    }

    impl Chat {
        async fn new(pool: PgPool) -> Chat {
            let me = user(&pool, "a@example.com").await;
            let id = Uuid::new_v4();
            sqlx::query("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, 'x')").bind(id).bind(me).execute(&pool).await.unwrap();
            Chat { pool, me, id, refs: Refs::default() }
        }

        async fn say(&self, role: &str, parts: &[Part], used: &[&str], status: &str) {
            sqlx::query("INSERT INTO ai_messages (chat_id, role, parts, used, status) VALUES ($1, $2, $3, $4, $5)")
                .bind(self.id)
                .bind(role)
                .bind(json!(parts))
                .bind(used)
                .bind(status)
                .execute(&self.pool)
                .await
                .unwrap();
        }

        async fn text(&self, role: &str, text: &str, used: &[&str]) {
            self.say(role, &[Part::Text { text: text.into() }], used, "done").await;
        }

        async fn build(&mut self, settings: &AiSettings) -> History {
            build(&self.pool, self.me, self.id, settings, &mut self.refs).await.unwrap()
        }
    }

    #[sqlx::test]
    async fn answers_from_switched_off_sources_are_left_out(pool: PgPool) {
        let mut chat = Chat::new(pool).await;
        let secret = task(&chat.pool, chat.me, "Secret plan", "todo").await;
        chat.refs.name(ItemKind::Task, secret);
        chat.text("user", "What is in my notes?", &[]).await;
        chat.text("assistant", "Your diary says X", &["notes"]).await;
        chat.text("user", "And my tasks?", &[]).await;
        chat.text("assistant", "Only [[t1]]", &["tasks"]).await;
        chat.text("user", "Thanks", &[]).await;

        let all = chat.build(&AiSettings::default()).await;
        assert_eq!(all.messages.len(), 5);
        assert!(all.legend.contains("t1") && all.legend.contains("Secret plan"));

        let off = chat.build(&AiSettings { read_notes: false, read_tasks: false, ..Default::default() }).await;
        let raw = json!(off.messages).to_string();
        assert!(!raw.contains("diary") && !raw.contains("t1"), "{raw}");
        assert_eq!(off.messages[1], json!({ "role": "assistant", "content": "[Left out: reading notes is off]" }));
        assert_eq!(off.messages[3]["content"], "[Left out: reading tasks is off]");
        assert!(!off.legend.contains("Secret"));
    }

    #[sqlx::test]
    async fn only_the_newest_messages_that_fit_are_kept(pool: PgPool) {
        let mut chat = Chat::new(pool).await;
        for i in 0..6 {
            chat.text("user", &format!("question {i}"), &[]).await;
            chat.text("assistant", &format!("{i}{}", "x".repeat(30_000)), &[]).await;
        }
        chat.text("user", &"y".repeat(8_000), &[]).await;
        chat.say("assistant", &[], &[], "running").await;
        let h = chat.build(&AiSettings::default()).await;
        let size: usize = h.messages.iter().map(|m| m["content"].as_str().unwrap().len()).sum();
        assert!(size <= MAX_CHARS, "{size}");
        assert_eq!(h.messages[0]["role"], "user");
        assert_eq!(h.messages.last().unwrap()["content"].as_str().unwrap().len(), 8_000);
        assert!(h.messages.len() >= 5);
    }

    #[sqlx::test]
    async fn drafts_and_sources_are_remembered_with_their_current_state(pool: PgPool) {
        let mut chat = Chat::new(pool).await;
        let content = DraftContent::Tasks { tasks: vec![NewTask { title: "Renew passport".into(), description: None, priority: crate::models::task::TaskPriority::High, due_date: None }] };
        let draft: Uuid = sqlx::query_scalar("INSERT INTO ai_drafts (chat_id, user_id, content, state) VALUES ($1, $2, $3, 'applied') RETURNING id")
            .bind(chat.id)
            .bind(chat.me)
            .bind(json!(content))
            .fetch_one(&chat.pool)
            .await
            .unwrap();
        chat.text("user", "Plan it", &[]).await;
        let parts = [
            Part::Text { text: "Here you go.".into() },
            Part::Draft { draft_id: draft },
            Part::Sources { sources: vec![WebSource { n: 1, title: "Gov".into(), url: "https://gov.example".into() }] },
        ];
        chat.say("assistant", &parts, &[], "done").await;
        chat.text("user", "Make it Friday", &[]).await;
        let h = chat.build(&AiSettings::default()).await;
        assert_eq!(h.messages.len(), 4);
        let said = &h.messages[1];
        assert!(said["content"].as_str().unwrap().starts_with("Here you go."));
        assert!(said["content"].as_str().unwrap().contains("[1] Gov https://gov.example"));
        assert_eq!(said["tool_calls"][0]["function"]["name"], "draft_tasks");
        assert!(said["tool_calls"][0]["function"]["arguments"].as_str().unwrap().contains("Renew passport"));
        assert_eq!(h.messages[2]["role"], "tool");
        assert_eq!(h.messages[2]["tool_call_id"], said["tool_calls"][0]["id"]);
        let state = h.messages[2]["content"].as_str().unwrap();
        assert!(state.contains("d1") && state.contains("added"), "{state}");
    }

    #[sqlx::test]
    async fn an_answer_inherits_the_sources_of_what_the_model_sees(pool: PgPool) {
        let mut chat = Chat::new(pool).await;
        let plan = task(&chat.pool, chat.me, "Secret plan", "todo").await;
        chat.refs.name(ItemKind::Task, plan);
        chat.text("user", "What is in my diary?", &[]).await;
        chat.text("assistant", "You wrote X", &["journal"]).await;
        chat.text("user", "And my notes?", &[]).await;
        chat.text("assistant", "Y, as in [[t1]]", &["notes"]).await;
        chat.text("user", "Thanks", &[]).await;
        // t1 comes with its title, so whatever is said next may be about a task.
        assert_eq!(chat.build(&AiSettings::default()).await.used, [DataSource::Tasks, DataSource::Notes, DataSource::Journal]);
        // What the model doesn't get to see leaves no trace.
        assert_eq!(chat.build(&AiSettings { read_notes: false, ..Default::default() }).await.used, [DataSource::Journal]);
    }

    #[sqlx::test]
    async fn an_answer_that_never_came_is_still_a_turn(pool: PgPool) {
        let mut chat = Chat::new(pool).await;
        chat.text("user", "Hello?", &[]).await;
        chat.say("assistant", &[], &[], "failed").await;
        chat.text("user", "Hello again", &[]).await;
        let h = chat.build(&AiSettings::default()).await;
        assert_eq!(h.messages[1], json!({ "role": "assistant", "content": "[No answer]" }));
    }
}
