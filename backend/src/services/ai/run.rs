//! One answer: calls the model, runs the tools it asks for, and saves what comes out. It runs on its own, so
//! a closed tab neither stops the answer nor loses it.
use std::{
    num::NonZeroU32,
    sync::{Arc, Mutex},
    time::Duration,
};

use chrono::Utc;
use chrono_tz::Tz;
use dashmap::DashMap;
use futures_util::future::BoxFuture;
use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::{
    chats::{self, title_of, ChatView},
    drafts,
    history,
    openrouter::{search_words, ChatRequest, Delta, LlmError, OpenRouter, ToolCall, Turn, ANSWER_TOKENS},
    prompt,
    refs::{read_label, ItemKind, Refs},
    tools::{self, mistake, DataSource, ToolCtx, ToolOutput},
    usage::{self, Reservation},
    without_nul,
};
use crate::{
    config::Config,
    error::{AppError, AppResult},
    models::ai::{AiSettings, MessageStatus, Part, WebSource},
    AppState,
};

const MAX_ROUNDS: usize = 6;
const MAX_CALLS: usize = 8;
const MAX_SEARCHES: usize = 4;
/// With the history this keeps a request under 100,000 tokens, where the fast model gets five times dearer.
const MAX_READ: usize = 120_000;
/// More than one web search costs, with the model around it.
const SEARCH_MICROS: i64 = 20_000;
const MESSAGES_PER_MINUTE: NonZeroU32 = match NonZeroU32::new(20) {
    Some(n) => n,
    None => unreachable!(),
};
/// Text waits until there is this much of it, or until the turn ends. Models like to announce what they will
/// look up, and only the tool call that follows tells such words from an answer.
const HELD_BYTES: usize = 300;
/// OpenRouter needs a moment before it knows what a stopped answer cost.
const COST_DELAY: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 2_000 });

pub struct AiState {
    client: OpenRouter,
    /// Answers being written, by chat. This holds for one running backend: with two, Stop could miss.
    runs: DashMap<Uuid, Live>,
    limiter: DefaultKeyedRateLimiter<Uuid>,
}

struct Live {
    message_id: Uuid,
    cancel: CancellationToken,
}

impl AiState {
    pub fn new(config: &Config) -> Self {
        AiState {
            client: OpenRouter::new(&config.openrouter_base_url, config.openrouter_api_key.clone()),
            runs: DashMap::new(),
            limiter: RateLimiter::keyed(Quota::per_minute(MESSAGES_PER_MINUTE)),
        }
    }

    pub fn allows(&self, user_id: Uuid) -> bool {
        self.limiter.check_key(&user_id).is_ok()
    }

    pub fn cancel(&self, chat_id: Uuid) -> bool {
        self.runs.get(&chat_id).map(|live| live.cancel.cancel()).is_some()
    }

    /// Only that answer: the chat may have gone on to the next one.
    fn forget(&self, chat_id: Uuid, message_id: Uuid) {
        self.runs.remove_if(&chat_id, |_, live| live.message_id == message_id);
    }
}

/// What the page hears while an answer is written.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Event {
    Start { user_message_id: Uuid, message_id: Uuid },
    Status { label: String },
    Text { delta: String },
    /// The chat as saved so far, after a round of tools. Text that follows comes on top of it.
    Saved { chat: Box<ChatView> },
    Done { chat: Box<ChatView> },
    Error { code: &'static str, message: &'static str },
}

impl Event {
    pub fn name(&self) -> &'static str {
        match self {
            Event::Start { .. } => "start",
            Event::Status { .. } => "status",
            Event::Text { .. } => "text",
            Event::Saved { .. } => "saved",
            Event::Done { .. } => "done",
            Event::Error { .. } => "error",
        }
    }
}

enum End {
    Done,
    Stopped,
    Limit,
    Failed(LlmError),
}

/// Answers that a restart cut off can't go on. Call it once, before the first request.
pub async fn recover(pool: &PgPool) -> AppResult<()> {
    sqlx::query!("UPDATE ai_messages SET status = 'failed' WHERE status = 'running'").execute(pool).await?;
    Ok(())
}

/// Marks an answer that nobody is writing any more, so its chat can go on. That happens when the backend is
/// replaced, or when an ending could not be saved.
pub async fn give_up_lost(state: &AppState, user_id: Uuid, chat_id: Uuid) -> AppResult<()> {
    let running = sqlx::query_scalar!(
        "SELECT m.id FROM ai_messages m JOIN ai_chats c ON c.id = m.chat_id WHERE c.id = $1 AND c.user_id = $2 AND m.status = 'running'",
        chat_id,
        user_id
    )
    .fetch_optional(&state.pool)
    .await?;
    // In this order: an answer is in `runs` before anybody can see it here, and leaves only after it is saved.
    let Some(id) = running.filter(|id| state.ai.runs.get(&chat_id).map_or(true, |live| live.message_id != *id)) else { return Ok(()) };
    sqlx::query!("UPDATE ai_messages SET status = 'failed' WHERE id = $1 AND status = 'running'", id).execute(&state.pool).await?;
    Ok(())
}

/// Saves the message and starts the answer. Both happen even if the page hangs up meanwhile.
pub async fn start(state: &Arc<AppState>, user_id: Uuid, chat_id: Uuid, text: &str, tz: Tz) -> AppResult<UnboundedReceiver<Event>> {
    tokio::spawn(begin(state.clone(), user_id, chat_id, text.to_string(), tz)).await.map_err(|e| AppError::Internal(e.into()))?
}

async fn begin(state: Arc<AppState>, user_id: Uuid, chat_id: Uuid, text: String, tz: Tz) -> AppResult<UnboundedReceiver<Event>> {
    give_up_lost(&state, user_id, chat_id).await?;
    let mut tx = state.pool.begin().await?;
    sqlx::query!("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING", chat_id, user_id, title_of(&text))
        .execute(&mut *tx)
        .await?;
    // Also locks the chat, so two messages sent at once come one after the other.
    let refs = sqlx::query_scalar!("UPDATE ai_chats SET updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING refs", chat_id, user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let said = json!([Part::Text { text }]);
    let user_message_id = sqlx::query_scalar!("INSERT INTO ai_messages (chat_id, role, parts) VALUES ($1, 'user', $2) RETURNING id", chat_id, said)
        .fetch_one(&mut *tx)
        .await?;
    let message_id = sqlx::query_scalar!("INSERT INTO ai_messages (chat_id, role, status) VALUES ($1, 'assistant', 'running') RETURNING id", chat_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| match e.as_database_error().and_then(|d| d.code()) {
            Some(code) if code == "23505" => AppError::Conflict("The last answer is still being written".into()),
            _ => e.into(),
        })?;
    // Before the commit, so Stop finds the run as soon as anybody can see it.
    let cancel = CancellationToken::new();
    state.ai.runs.insert(chat_id, Live { message_id, cancel: cancel.clone() });
    if let Err(e) = tx.commit().await {
        state.ai.forget(chat_id, message_id);
        return Err(e.into());
    }

    let (events, receiver) = unbounded_channel();
    let _ = events.send(Event::Start { user_message_id, message_id });
    let run = Run {
        state: state.clone(),
        user_id,
        chat_id,
        message_id,
        tz,
        cancel,
        events: events.clone(),
        settings: AiSettings::default(),
        refs: serde_json::from_value(refs).unwrap_or_default(),
        parts: vec![],
        used: vec![],
        found: vec![],
        read_chars: 0,
        searches: 0,
    };
    tokio::spawn(async move {
        if tokio::spawn(run.finish()).await.is_err() {
            // It crashed. Without this the chat would stay busy until the next restart.
            state.ai.forget(chat_id, message_id);
            let _ = give_up_lost(&state, user_id, chat_id).await;
            let _ = events.send(explain(LlmError::Broken));
        }
    });
    Ok(receiver)
}

fn explain(error: LlmError) -> Event {
    let (code, message) = match error {
        LlmError::NotConfigured | LlmError::Account => ("setup", "docknAI isn't available right now."),
        LlmError::Refused => ("refused", "The AI company declined this message."),
        LlmError::Busy => ("busy", "The AI is busy. Try again in a minute."),
        LlmError::Rejected | LlmError::Broken => ("broken", "The answer stopped early."),
    };
    Event::Error { code, message }
}

struct Run {
    state: Arc<AppState>,
    user_id: Uuid,
    chat_id: Uuid,
    message_id: Uuid,
    tz: Tz,
    cancel: CancellationToken,
    /// Nobody may be listening any more. That is fine.
    events: UnboundedSender<Event>,
    settings: AiSettings,
    refs: Refs,
    parts: Vec<Part>,
    /// The sources behind this answer, with those of the earlier answers that the model gets to see.
    used: Vec<DataSource>,
    found: Vec<WebSource>,
    read_chars: usize,
    searches: usize,
}

/// What a call has given so far, shared with the code that settles its cost.
#[derive(Default)]
struct Seen {
    id: Option<String>,
    text: String,
    /// How much of the text the page has.
    shown: usize,
}

impl Seen {
    fn show(&mut self, events: &UnboundedSender<Event>) {
        if self.shown < self.text.len() {
            let _ = events.send(Event::Text { delta: self.text[self.shown..].to_string() });
            self.shown = self.text.len();
        }
    }
}

type Call = BoxFuture<'static, Result<Turn, LlmError>>;

impl Run {
    async fn finish(mut self) {
        let end = self.answer().await.unwrap_or_else(|e| {
            tracing::error!(error = %e, "An AI answer failed");
            End::Failed(LlmError::Broken)
        });
        let end = match end {
            End::Done if !self.parts.iter().any(|p| matches!(p, Part::Text { .. } | Part::Draft { .. })) => End::Failed(LlmError::Broken),
            end => end,
        };
        self.add_sources();
        let status = match end {
            End::Done => MessageStatus::Done,
            End::Stopped => MessageStatus::Stopped,
            End::Limit => MessageStatus::Limit,
            End::Failed(_) => MessageStatus::Failed,
        };
        let saved = self.save(status).await;
        self.state.ai.forget(self.chat_id, self.message_id);
        let last = match (saved, end) {
            (Err(e), _) => {
                tracing::error!(error = %e, "An AI answer could not be saved");
                explain(LlmError::Broken)
            }
            (_, End::Failed(error)) => explain(error),
            (_, End::Limit) => Event::Error { code: "limit", message: "You've used this month's AI allowance." },
            _ if self.events.is_closed() => return,
            _ => match chats::view(&self.state.pool, self.user_id, self.chat_id).await {
                Ok(chat) => Event::Done { chat: Box::new(chat) },
                // Deleted while it was being written.
                Err(_) => return,
            },
        };
        let _ = self.events.send(last);
    }

    async fn answer(&mut self) -> AppResult<End> {
        let pool = self.state.pool.clone();
        self.settings = chats::settings(&pool, self.user_id).await?;
        let past = history::build(&pool, self.user_id, self.chat_id, &self.settings, &mut self.refs).await?;
        self.used = past.used;
        let mut messages = vec![json!({ "role": "system", "content": prompt::system(Utc::now(), self.tz, &self.settings, &past.legend) })];
        messages.extend(past.messages);
        let mut request = ChatRequest {
            model: self.settings.model,
            messages,
            tools: tools::definitions(&self.settings),
            no_more_tools: false,
            max_tokens: ANSWER_TOKENS,
        };
        for round in 0..=MAX_ROUNDS {
            request.no_more_tools = round == MAX_ROUNDS;
            let turn = match self.call(&request).await? {
                Ok(turn) => turn,
                Err(end) => return Ok(end),
            };
            if turn.cut_off {
                self.add_text("\n\n*This answer reached its length limit. Ask to go on.*".into());
            }
            let calls = asked_for(&turn);
            if calls.is_empty() || request.no_more_tools || turn.cut_off {
                break;
            }
            request.messages.push(said(&turn, &calls));
            for (i, call) in calls.iter().enumerate() {
                let out = if i < MAX_CALLS { self.tool(call).await? } else { mistake("Too many tools at once. Ask for this one again.") };
                request.messages.push(json!({ "role": "tool", "tool_call_id": call.id, "content": out.json.to_string() }));
                if self.cancel.is_cancelled() {
                    return Ok(End::Stopped);
                }
            }
            self.save(MessageStatus::Running).await?;
            if !self.events.is_closed() {
                let chat = Box::new(chats::view(&self.state.pool, self.user_id, self.chat_id).await?);
                let _ = self.events.send(Event::Saved { chat });
            }
        }
        Ok(End::Done)
    }

    /// One paid call. The money is set aside first and settled afterwards.
    async fn call(&mut self, request: &ChatRequest) -> AppResult<Result<Turn, End>> {
        let highest = usage::max_cost(request.model, request.body().to_string().len(), request.max_tokens);
        let Some(reserved) = usage::reserve(&self.state.pool, self.user_id, highest, Utc::now()).await? else {
            return Ok(Err(End::Limit));
        };
        let seen = Arc::new(Mutex::new(Seen::default()));
        let mut call: Call = {
            let (client, request, seen) = (self.state.ai.client.clone(), request.clone(), seen.clone());
            let (events, cancel) = (self.events.clone(), self.cancel.clone());
            Box::pin(async move {
                let hear = |delta| {
                    let mut seen = seen.lock().expect("nothing panics while holding it");
                    match delta {
                        Delta::Id(id) => seen.id = Some(id),
                        Delta::Text(_) if cancel.is_cancelled() => {}
                        Delta::Text(delta) => {
                            seen.text.push_str(&delta);
                            if seen.text.len() >= HELD_BYTES {
                                seen.show(&events);
                            }
                        }
                    }
                };
                client.stream(&request, hear).await
            })
        };
        let result = tokio::select! {
            biased;
            _ = self.cancel.cancelled() => None,
            result = &mut call => Some(result),
        };
        let goes_on = matches!(&result, Some(Ok(turn)) if !request.no_more_tools && !turn.cut_off && !asked_for(turn).is_empty());
        {
            let mut seen = seen.lock().expect("as above");
            if !seen.text.trim().is_empty() && (seen.shown > 0 || !goes_on) {
                seen.show(&self.events);
                self.parts.push(Part::Text { text: seen.text.clone() });
            }
        }
        let state = self.state.clone();
        Ok(match result {
            Some(Ok(turn)) if turn.cost.is_some() => {
                usage::settle(&self.state.pool, reserved, turn.cost).await?;
                Ok(turn)
            }
            Some(Ok(turn)) => {
                tokio::spawn(settle_later(state, reserved, seen, None));
                Ok(turn)
            }
            // Turned down before it began, so nothing was billed.
            Some(Err(error)) if error != LlmError::Broken => {
                usage::settle(&self.state.pool, reserved, Some(0.0)).await?;
                Err(End::Failed(error))
            }
            Some(Err(error)) => {
                tokio::spawn(settle_later(state, reserved, seen, None));
                Err(End::Failed(error))
            }
            None => {
                tokio::spawn(settle_later(state, reserved, seen, Some(call)));
                Err(End::Stopped)
            }
        })
    }

    async fn tool(&mut self, call: &ToolCall) -> AppResult<ToolOutput> {
        if call.name == "web_search" && self.settings.web_search {
            return self.web_search(&call.arguments).await;
        }
        if tools::is_draft(&call.name, &self.settings) {
            return self.draft(call).await;
        }
        self.status(match call.name.as_str() {
            "list_tasks" => "Reading your tasks",
            "read_note" => "Reading a note",
            "list_notebooks" => "Looking through your notebooks",
            "read_day" => "Reading your journal",
            "list_boards" => "Looking at your whiteboards",
            _ => "Searching your dockn",
        });
        if self.read_chars > MAX_READ {
            return Ok(mistake("Enough was read for one answer. Answer with what you have, and say that it may not be everything."));
        }
        let pool = self.state.pool.clone();
        let mut ctx = ToolCtx { pool: &pool, user_id: self.user_id, tz: self.tz, now: Utc::now(), settings: &self.settings, refs: &mut self.refs };
        let out = tools::read(&mut ctx, &call.name, &call.arguments).await?;
        self.read_chars += out.json.to_string().len();
        for source in &out.sources {
            self.use_source(*source);
        }
        if out.json.get("error").is_none() {
            self.add_read(&out.refs);
        }
        Ok(out)
    }

    /// Shows the user a draft. This is as close as the model gets to saving something.
    async fn draft(&mut self, call: &ToolCall) -> AppResult<ToolOutput> {
        self.status("Writing a draft");
        if call.name == "draft_task_changes" {
            self.use_source(DataSource::Tasks);
        }
        let stored = drafts::store(&self.state.pool, self.user_id, self.chat_id, &self.settings, &mut self.refs, &call.name, &call.arguments).await?;
        let draft_id = match stored {
            Ok(id) => id,
            Err(why) => return Ok(mistake(why)),
        };
        if !self.parts.contains(&Part::Draft { draft_id }) {
            self.parts.push(Part::Draft { draft_id });
        }
        let name = self.refs.name(ItemKind::Draft, draft_id);
        Ok(ToolOutput { json: json!({ "draft": name, "state": "Shown to the user, who can edit, add or cancel it. Nothing is saved yet." }), ..Default::default() })
    }

    async fn web_search(&mut self, args: &str) -> AppResult<ToolOutput> {
        #[derive(Deserialize)]
        struct Args {
            query: String,
        }
        let Some(query) = serde_json::from_str::<Args>(args).ok().map(|a| search_words(&a.query)).filter(|q| !q.is_empty()) else {
            return Ok(mistake("`query` is missing"));
        };
        if self.searches >= MAX_SEARCHES {
            return Ok(mistake("That was enough searching for one answer. Answer with what you have."));
        }
        let Some(reserved) = usage::reserve(&self.state.pool, self.user_id, SEARCH_MICROS, Utc::now()).await? else {
            return Ok(mistake("The user's allowance doesn't cover another web search."));
        };
        self.searches += 1;
        self.status(format!("Searching the web for “{query}”"));
        self.parts.push(Part::Web { query: query.clone() });
        let result = tokio::select! {
            // Stopped: what the search cost is unknown, so the reservation stands.
            _ = self.cancel.cancelled() => return Ok(mistake("Stopped")),
            result = self.state.ai.client.web_search(&query) => result,
        };
        let result = match result {
            Ok(result) => result,
            Err(error) => {
                if error != LlmError::Broken {
                    usage::settle(&self.state.pool, reserved, Some(0.0)).await?;
                }
                return Ok(mistake("Web search isn't available right now."));
            }
        };
        usage::settle(&self.state.pool, reserved, result.cost).await?;
        let mut hits = vec![];
        for hit in result.hits {
            let n = match self.found.iter().find(|s| s.url == hit.url) {
                Some(known) => known.n,
                None => {
                    let n = self.found.len() as u32 + 1;
                    self.found.push(WebSource { n, title: hit.title.clone(), url: hit.url.clone() });
                    n
                }
            };
            hits.push(json!({ "n": n, "title": hit.title, "url": hit.url, "text": hit.text }));
        }
        Ok(ToolOutput { json: json!({ "results": hits }), ..Default::default() })
    }

    fn use_source(&mut self, source: DataSource) {
        if !self.used.contains(&source) {
            self.used.push(source);
        }
    }

    fn status(&self, label: impl Into<String>) {
        let _ = self.events.send(Event::Status { label: label.into() });
    }

    fn add_text(&mut self, more: String) {
        match self.parts.last_mut() {
            Some(Part::Text { text }) => text.push_str(&more),
            _ => self.parts.push(Part::Text { text: more.trim_start().into() }),
        }
        let _ = self.events.send(Event::Text { delta: more });
    }

    /// All reading of one answer is one line: "Read 9 tasks and 2 journal pages".
    fn add_read(&mut self, names: &[String]) {
        let at = self.parts.iter().position(|p| matches!(p, Part::Read { .. })).unwrap_or_else(|| {
            self.parts.push(Part::Read { label: String::new(), refs: vec![] });
            self.parts.len() - 1
        });
        if let Part::Read { label, refs } = &mut self.parts[at] {
            for name in names {
                if !refs.contains(name) {
                    refs.push(name.clone());
                }
            }
            *label = read_label(refs);
        }
    }

    /// The sources the answer cites, or all of them if it cites none.
    fn add_sources(&mut self) {
        let text: String = self.parts.iter().filter_map(|p| if let Part::Text { text } = p { Some(text.as_str()) } else { None }).collect();
        let cited = |s: &WebSource| text.contains(&format!("[{}]", s.n));
        let any = self.found.iter().any(cited);
        let sources: Vec<WebSource> = self.found.iter().filter(|s| !any || cited(s)).cloned().collect();
        if !sources.is_empty() {
            self.parts.push(Part::Sources { sources });
        }
    }

    /// If the chat was deleted or the answer given up meanwhile, this changes nothing. Takes the chat first, like
    /// everything else that needs both, so that nothing waits in a circle.
    async fn save(&self, status: MessageStatus) -> AppResult<()> {
        let used: Vec<String> = self.used.iter().map(|s| s.key().to_string()).collect();
        let mut tx = self.state.pool.begin().await?;
        sqlx::query!("UPDATE ai_chats SET refs = $2, updated_at = NOW() WHERE id = $1", self.chat_id, json!(self.refs)).execute(&mut *tx).await?;
        sqlx::query!(
            "UPDATE ai_messages SET parts = $2, used = $3, status = $4 WHERE id = $1 AND status = 'running'",
            self.message_id,
            without_nul(json!(self.parts)),
            &used,
            status as MessageStatus
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

/// The tools a turn asks for. Each gets an id, because the results are matched by it.
fn asked_for(turn: &Turn) -> Vec<ToolCall> {
    let mut calls: Vec<ToolCall> = turn.tool_calls.iter().filter(|c| !c.name.is_empty()).cloned().collect();
    for (i, call) in calls.iter_mut().enumerate() {
        if call.id.is_empty() {
            call.id = format!("call_{i}");
        }
    }
    calls
}

/// The model's own turn, as it goes back to it.
fn said(turn: &Turn, calls: &[ToolCall]) -> Value {
    let calls: Vec<Value> = calls
        .iter()
        .map(|c| {
            let valid = serde_json::from_str::<Value>(&c.arguments).is_ok_and(|a| a.is_object());
            let arguments = if valid { c.arguments.as_str() } else { "{}" };
            json!({ "id": c.id, "type": "function", "function": { "name": c.name, "arguments": arguments } })
        })
        .collect();
    let mut said = json!({ "role": "assistant", "content": turn.text, "tool_calls": calls });
    if !turn.reasoning.is_empty() {
        said["reasoning_details"] = turn.reasoning.clone().into();
    }
    said
}

/// Finds out what an unfinished answer cost. Until then, and if nobody can tell, the reservation counts.
async fn settle_later(state: Arc<AppState>, reserved: Reservation, seen: Arc<Mutex<Seen>>, call: Option<Call>) {
    let id = || seen.lock().expect("nothing panics while holding it").id.clone();
    if let Some(mut call) = call {
        // Stopped before the answer had an id. Hanging up now would leave no way to ask for its cost.
        let named = async {
            while id().is_none() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::select! {
            _ = named => {}
            _ = &mut call => {}
            _ = tokio::time::sleep(Duration::from_secs(15)) => {}
        }
    }
    let Some(id) = id() else { return };
    let mut cost = None;
    for wait in [1, 2, 4] {
        tokio::time::sleep(COST_DELAY * wait).await;
        cost = state.ai.client.cost_of(&id).await;
        if cost.is_some() {
            break;
        }
    }
    if let Err(e) = usage::settle(&state.pool, reserved, cost).await {
        tracing::error!(error = %e, "The cost of a stopped answer could not be saved");
    }
}
