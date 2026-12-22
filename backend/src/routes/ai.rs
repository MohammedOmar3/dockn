//! docknAI: chats, streamed answers and settings.
use std::{convert::Infallible, sync::Arc, time::Duration};

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{
        sse::{Event as SseEvent, KeepAlive, Sse},
        IntoResponse, Response,
    },
    routing::{get, post, put},
    Json, Router,
};
use chrono::{Datelike, Days, NaiveDate, Utc};
use chrono_tz::Tz;
use futures_util::stream;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    models::ai::{AiSettings, DraftContent},
    routes::days::day_bounds,
    services::ai::{
        chats::{self, ChatEntry, ChatView, SettingsPatch},
        drafts::{self, ApplyOutcome, DraftView},
        openrouter::ANSWER_TOKENS,
        run,
        usage::{self, CAP_MICROS},
    },
    AppState,
};

const MAX_MESSAGE: usize = 8_000;
/// The rules, the tools and a short question, in bytes.
const SMALLEST_REQUEST: usize = 8_000;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/home", get(home))
        .route("/settings", put(save_settings))
        .route("/chats", get(list_chats).delete(delete_all))
        .route("/chats/:id", get(get_chat).delete(delete_chat))
        .route("/chats/:id/messages", post(send_message))
        .route("/chats/:id/stop", post(stop))
        .route("/drafts/:id/apply", post(apply_draft))
        .route("/drafts/:id/cancel", post(cancel_draft))
        .route("/drafts/:id/undo", post(undo_draft))
}

fn timezone(name: &str) -> AppResult<Tz> {
    name.parse().map_err(|_| AppError::BadRequest("Unknown timezone".into()))
}

async fn is_pro(state: &AppState, user_id: Uuid) -> AppResult<bool> {
    sqlx::query_scalar!("SELECT is_pro FROM users WHERE id = $1 AND is_active = TRUE", user_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::Unauthorized)
}

#[derive(Debug, Deserialize)]
struct HomeQuery {
    tz: String,
}

#[derive(Debug, Serialize)]
struct Home {
    is_pro: bool,
    percent_used: u8,
    /// What is left can't cover another message.
    limit_reached: bool,
    resets_on: NaiveDate,
    settings: AiSettings,
    counts: Counts,
    recent: Vec<ChatEntry>,
}

#[derive(Debug, Serialize)]
struct Counts {
    finished_today: i64,
    left_over: i64,
    finished_this_week: i64,
}

async fn home(State(state): State<Arc<AppState>>, auth: AuthUser, Query(q): Query<HomeQuery>) -> AppResult<Json<Home>> {
    let now = Utc::now();
    let today = now.with_timezone(&timezone(&q.tz)?).date_naive();
    let monday = today - Days::new(today.weekday().num_days_from_monday().into());
    let (midnight, _) = day_bounds(today, &q.tz)?;
    let (week, _) = day_bounds(monday, &q.tz)?;
    let is_pro = is_pro(&state, auth.user_id).await?;
    let settings = chats::settings(&state.pool, auth.user_id).await?;
    let counts = sqlx::query_as!(
        Counts,
        r#"
        SELECT COUNT(*) FILTER (WHERE completed_at >= $2) AS "finished_today!",
               COUNT(*) FILTER (WHERE completed_at >= $3) AS "finished_this_week!",
               COUNT(*) FILTER (WHERE status IN ('todo', 'in_progress') AND due_date < $4) AS "left_over!"
        FROM tasks WHERE user_id = $1
        "#,
        auth.user_id,
        midnight,
        week,
        today
    )
    .fetch_one(&state.pool)
    .await?;
    let used = usage::used_micros(&state.pool, auth.user_id, now).await?;
    Ok(Json(Home {
        is_pro,
        percent_used: usage::percent(used),
        limit_reached: used + usage::max_cost(settings.model, SMALLEST_REQUEST, ANSWER_TOKENS) > CAP_MICROS,
        resets_on: usage::resets_on(now),
        settings,
        counts,
        recent: chats::list(&state.pool, auth.user_id, None, 3).await?,
    }))
}

async fn save_settings(State(state): State<Arc<AppState>>, auth: AuthUser, Json(patch): Json<SettingsPatch>) -> AppResult<Json<AiSettings>> {
    Ok(Json(chats::save_settings(&state.pool, auth.user_id, patch).await?))
}

#[derive(Debug, Deserialize)]
struct ChatsQuery {
    q: Option<String>,
}

async fn list_chats(State(state): State<Arc<AppState>>, auth: AuthUser, Query(query): Query<ChatsQuery>) -> AppResult<Json<Vec<ChatEntry>>> {
    Ok(Json(chats::list(&state.pool, auth.user_id, query.q.as_deref(), 100).await?))
}

async fn get_chat(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>) -> AppResult<Json<ChatView>> {
    run::give_up_lost(&state, auth.user_id, id).await?;
    Ok(Json(chats::view(&state.pool, auth.user_id, id).await?))
}

#[derive(Debug, Deserialize)]
struct NewMessage {
    text: String,
    tz: String,
}

async fn send_message(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
    Json(message): Json<NewMessage>,
) -> AppResult<impl IntoResponse> {
    if !is_pro(&state, auth.user_id).await? {
        return Err(AppError::Forbidden("docknAI comes with Pro".into()));
    }
    let text = message.text.replace('\0', "");
    let text = text.trim();
    if text.is_empty() {
        return Err(AppError::BadRequest("Write a message first".into()));
    }
    if text.chars().count() > MAX_MESSAGE {
        return Err(AppError::BadRequest("That message is too long. 8,000 characters is the most.".into()));
    }
    let tz = timezone(&message.tz)?;
    if !state.ai.allows(auth.user_id) {
        return Err(AppError::TooManyRequests("That's a lot of messages. Wait a minute.".into()));
    }
    let events = run::start(&state, auth.user_id, id, text, tz).await?;
    let events = stream::unfold(events, |mut events| async move {
        let event = events.recv().await?;
        let sse = SseEvent::default().event(event.name()).json_data(&event).unwrap_or_default();
        Some((Ok::<_, Infallible>(sse), events))
    });
    // The header keeps proxies from collecting the answer before they pass it on.
    Ok(([("x-accel-buffering", "no")], Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))))
}

async fn stop(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    sqlx::query_scalar!("SELECT id FROM ai_chats WHERE id = $1 AND user_id = $2", id, auth.user_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::NotFound)?;
    if !state.ai.cancel(id) {
        run::give_up_lost(&state, auth.user_id, id).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_chat(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    sqlx::query_scalar!("DELETE FROM ai_chats WHERE id = $1 AND user_id = $2 RETURNING id", id, auth.user_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::NotFound)?;
    state.ai.cancel(id);
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_all(State(state): State<Arc<AppState>>, auth: AuthUser) -> AppResult<StatusCode> {
    let gone = sqlx::query_scalar!("DELETE FROM ai_chats WHERE user_id = $1 RETURNING id", auth.user_id).fetch_all(&state.pool).await?;
    for id in gone {
        state.ai.cancel(id);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
struct ApplyBody {
    /// The draft as the user left it.
    content: DraftContent,
    #[serde(default)]
    overwrite: bool,
}

/// The only way anything docknAI wrote gets saved.
async fn apply_draft(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(body): Json<ApplyBody>) -> AppResult<Response> {
    Ok(match drafts::apply(&state.pool, auth.user_id, id, body.content, body.overwrite).await? {
        ApplyOutcome::Applied(view) => Json(view).into_response(),
        ApplyOutcome::Changed(changed) => {
            let body = serde_json::json!({ "error": "These tasks were edited since the draft was written", "changed": changed });
            (StatusCode::CONFLICT, Json(body)).into_response()
        }
    })
}

async fn cancel_draft(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>) -> AppResult<Json<DraftView>> {
    Ok(Json(drafts::cancel(&state.pool, auth.user_id, id).await?))
}

async fn undo_draft(State(state): State<Arc<AppState>>, auth: AuthUser, Path(id): Path<Uuid>) -> AppResult<Json<DraftView>> {
    Ok(Json(drafts::undo(&state.pool, auth.user_id, id).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        services::ai::{
            fake::{answer, calls, text, tool_call, end, Reply},
            usage::CAP_MICROS,
        },
        test_util::{body_text, note, run, task, user, App},
    };
    use serde_json::{json, Value};
    use sqlx::PgPool;
    use std::time::Duration;

    async fn pro(pool: &PgPool, email: &str) -> Uuid {
        let id = user(pool, email).await;
        run(pool, "UPDATE users SET is_pro = TRUE WHERE id = $1", id).await;
        id
    }

    fn message(text: &str) -> Value {
        json!({ "text": text, "tz": "Europe/London" })
    }

    fn path(chat: Uuid) -> String {
        format!("/api/ai/chats/{chat}/messages")
    }

    /// Sends a message and reads the whole answer, as (event, data) pairs.
    async fn say(app: &App, me: Uuid, chat: Uuid, words: &str) -> Vec<(String, Value)> {
        let res = app.send(Some(me), "POST", &path(chat), message(words)).await;
        assert_eq!(res.status(), 200);
        events(&body_text(res).await)
    }

    fn events(raw: &str) -> Vec<(String, Value)> {
        raw.split("\n\n")
            .filter_map(|e| {
                let name = e.lines().find_map(|l| l.strip_prefix("event: "))?;
                let data = e.lines().find_map(|l| l.strip_prefix("data: "))?;
                Some((name.to_string(), serde_json::from_str(data).unwrap()))
            })
            .collect()
    }

    async fn status(pool: &PgPool) -> String {
        sqlx::query_scalar("SELECT status FROM ai_messages WHERE role = 'assistant' ORDER BY seq DESC LIMIT 1").fetch_one(pool).await.unwrap()
    }

    async fn used(pool: &PgPool) -> i64 {
        sqlx::query_scalar("SELECT COALESCE(SUM(used_micros), 0)::BIGINT FROM ai_usage").fetch_one(pool).await.unwrap()
    }

    /// Waits for work that goes on after the response.
    macro_rules! eventually {
        ($check:expr) => {{
            let mut ok = false;
            for _ in 0..200 {
                if $check {
                    ok = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            assert!(ok, "never happened: {}", stringify!($check));
        }};
    }

    #[sqlx::test]
    async fn an_answer_streams_and_is_saved(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        task(&pool, me, "Ship the thing", "done").await;
        let app = App::new(&pool, vec![calls(&[("list_tasks", json!({ "match": "finished" }))]), Reply::Chunks(vec![text("You finished "), text("[[t1]]."), end(0.002)])]).await;
        let chat = Uuid::new_v4();
        let res = app.send(Some(me), "POST", &path(chat), message("What did I get done today? It was a long day and I can't remember all of it")).await;
        assert!(res.headers().get("content-encoding").is_none());
        assert_eq!(res.headers()["content-type"], "text/event-stream");
        let got = events(&body_text(res).await);

        let names: Vec<_> = got.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names.first(), Some(&"start"));
        assert_eq!(names.last(), Some(&"done"));
        assert!(got.iter().any(|(n, d)| n == "status" && d["label"] == "Reading your tasks"));
        // What was read, and the titles of it, come before the text that names them.
        let at = |name: &str| got.iter().position(|(n, _)| n == name).unwrap();
        assert!(at("saved") < at("text"));
        let so_far = &got[at("saved")].1["chat"];
        assert_eq!(so_far["items"]["t1"]["title"], "Ship the thing");
        assert_eq!(so_far["messages"][1]["status"], "running");
        assert_eq!(so_far["messages"][1]["parts"][0]["label"], "Read 1 task");
        let streamed: String = got.iter().filter(|(n, _)| n == "text").map(|(_, d)| d["delta"].as_str().unwrap()).collect();
        assert_eq!(streamed, "You finished [[t1]].");

        let view = &got.last().unwrap().1["chat"];
        assert_eq!(view["title"], "What did I get done today? It was a long day and I can't…");
        assert_eq!(view["items"]["t1"]["title"], "Ship the thing");
        assert_eq!(view["messages"][0]["parts"], json!([{ "type": "text", "text": "What did I get done today? It was a long day and I can't remember all of it" }]));
        assert_eq!(view["messages"][1]["status"], "done");
        assert_eq!(view["messages"][1]["parts"], json!([{ "type": "read", "label": "Read 1 task", "refs": ["t1"] }, { "type": "text", "text": "You finished [[t1]]." }]));
        assert_eq!(app.call(me, "GET", &format!("/api/ai/chats/{chat}"), Value::Null).await, (200, view.clone()));
        assert_eq!(used(&pool).await, 3_000);

        // What the tool read reached the model, and is kept nowhere.
        assert!(app.fake.requests()[1].to_string().contains("Ship the thing"));
        let kept: String = sqlx::query_scalar("SELECT string_agg(m.parts::TEXT, '') || (SELECT string_agg(refs::TEXT, '') FROM ai_chats) FROM ai_messages m").fetch_one(&pool).await.unwrap();
        assert!(!kept.contains("Ship"), "{kept}");
        let sources: Vec<String> = sqlx::query_scalar("SELECT used FROM ai_messages WHERE role = 'assistant'").fetch_one(&pool).await.unwrap();
        assert_eq!(sources, ["tasks"]);
    }

    #[sqlx::test]
    async fn words_before_a_tool_call_are_not_part_of_the_answer(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let look = |words: &str| Reply::Chunks(vec![text(words), tool_call(0, "c", "list_boards", &json!({})), end(0.001)]);
        let long = "This is already half an answer. ".repeat(12);
        let app = App::new(&pool, vec![look("Let me look."), look("Once more."), answer("None yet."), look(&long), answer("That is all.")]).await;
        let shown = |got: &[(String, Value)]| got.iter().filter(|(n, _)| n == "text").map(|(_, d)| d["delta"].as_str().unwrap().to_string()).collect::<String>();
        let texts = |got: &[(String, Value)]| {
            let parts = got.last().unwrap().1["chat"]["messages"].as_array().unwrap().last().unwrap()["parts"].clone();
            parts.as_array().unwrap().iter().filter(|p| p["type"] == "text").map(|p| p["text"].as_str().unwrap().to_string()).collect::<Vec<_>>()
        };
        let got = say(&app, me, Uuid::new_v4(), "Any boards?").await;
        assert_eq!((shown(&got).as_str(), texts(&got)), ("None yet.", vec!["None yet.".to_string()]));
        // The model still knows what it said.
        assert!(app.fake.requests()[2]["messages"].to_string().contains("Let me look."));
        // Text that is on the page already doesn't disappear again.
        let got = say(&app, me, Uuid::new_v4(), "Any boards?").await;
        assert_eq!(texts(&got), [long.clone(), "That is all.".into()]);
        assert_eq!(shown(&got), format!("{long}That is all."));
    }

    #[sqlx::test]
    async fn only_pro_users_can_send(pool: PgPool) {
        let free = user(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![answer("Hi")]).await;
        let chat = Uuid::new_v4();
        assert_eq!(app.send(None, "POST", &path(chat), message("Hi")).await.status(), 401);
        assert_eq!(app.send(None, "GET", "/api/ai/home?tz=UTC", Value::Null).await.status(), 401);
        assert_eq!(app.call(free, "POST", &path(chat), message("Hi")).await, (403, json!({ "error": "docknAI comes with Pro" })));
        assert!(app.fake.requests().is_empty());

        let me = pro(&pool, "b@example.com").await;
        for bad in [message("  "), message(&"x".repeat(8_001)), json!({ "text": "Hi", "tz": "Mars/Base" })] {
            assert_eq!(app.call(me, "POST", &path(chat), bad).await.0, 400);
        }
        // Reading and deleting old chats needs no Pro.
        say(&app, me, chat, "Hi").await;
        run(&pool, "UPDATE users SET is_pro = FALSE WHERE id = $1", me).await;
        assert_eq!(app.call(me, "GET", &format!("/api/ai/chats/{chat}"), Value::Null).await.0, 200);
        assert_eq!(app.call(me, "DELETE", &format!("/api/ai/chats/{chat}"), Value::Null).await.0, 204);
    }

    #[sqlx::test]
    async fn another_users_chat_does_not_exist(pool: PgPool) {
        let (me, other) = (pro(&pool, "a@example.com").await, pro(&pool, "b@example.com").await);
        let app = App::new(&pool, vec![answer("Private")]).await;
        let chat = Uuid::new_v4();
        say(&app, me, chat, "Something private").await;
        let one = format!("/api/ai/chats/{chat}");
        assert_eq!(app.call(other, "GET", &one, Value::Null).await.0, 404);
        assert_eq!(app.call(other, "POST", &path(chat), message("Hi")).await.0, 404);
        assert_eq!(app.call(other, "POST", &format!("{one}/stop"), Value::Null).await.0, 404);
        assert_eq!(app.call(other, "DELETE", &one, Value::Null).await.0, 404);
        assert_eq!(app.call(other, "DELETE", "/api/ai/chats", Value::Null).await.0, 204);
        assert_eq!(app.call(other, "GET", "/api/ai/chats?q=private", Value::Null).await.1, json!([]));
        assert_eq!(app.call(me, "GET", &one, Value::Null).await.1["messages"].as_array().unwrap().len(), 2);
        assert_eq!(app.fake.requests().len(), 1);
    }

    #[sqlx::test]
    async fn one_answer_at_a_time_and_stop_keeps_the_text(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![Reply::Hang(vec![text("The first half")]), answer("Second")]).await;
        app.fake.set_cost(0.0004);
        let chat = Uuid::new_v4();
        let first = app.send(Some(me), "POST", &path(chat), message("Tell me a story")).await;
        assert_eq!(app.call(me, "POST", &path(chat), message("Hurry")).await.0, 409);
        eventually!(app.fake.requests().len() == 1);
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(app.call(me, "POST", &format!("/api/ai/chats/{chat}/stop"), Value::Null).await.0, 204);
        let got = events(&body_text(first).await);
        let view = &got.last().unwrap().1["chat"];
        assert_eq!(view["messages"].as_array().unwrap().len(), 2);
        assert_eq!(view["messages"][1]["status"], "stopped");
        assert_eq!(view["messages"][1]["parts"][0]["text"], "The first half");
        eventually!(used(&pool).await == 400);
        assert_eq!(say(&app, me, chat, "Go on").await.last().unwrap().0, "done");
    }

    #[sqlx::test]
    async fn answer_is_saved_when_the_client_disconnects(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![Reply::Chunks(vec![text("One "), text("two "), text("three"), end(0.001)])]).await;
        drop(app.send(Some(me), "POST", &path(Uuid::new_v4()), message("Count")).await);
        eventually!(status(&pool).await == "done");
        let parts: Value = sqlx::query_scalar("SELECT parts FROM ai_messages WHERE role = 'assistant'").fetch_one(&pool).await.unwrap();
        assert_eq!(parts[0]["text"], "One two three");
        assert_eq!(used(&pool).await, 1_000);
    }

    #[sqlx::test]
    async fn the_model_gets_at_most_six_rounds_of_tools(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, (0..6).map(|_| calls(&[("list_boards", json!({}))])).chain([answer("Enough")]).collect()).await;
        let got = say(&app, me, Uuid::new_v4(), "Look everywhere").await;
        assert_eq!(got.last().unwrap().1["chat"]["messages"][1]["status"], "done");
        let sent = app.fake.requests();
        assert_eq!(sent.len(), 7);
        assert!(sent[..6].iter().all(|r| r.get("tool_choice").is_none()));
        assert_eq!(sent[6]["tool_choice"], "none");
    }

    #[sqlx::test]
    async fn a_minute_holds_twenty_messages(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let other = pro(&pool, "b@example.com").await;
        let app = App::new(&pool, vec![]).await;
        // Somebody else's chat refuses every message without asking the AI, but only after the limit counted it.
        let chat = Uuid::new_v4();
        sqlx::query("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, 'Theirs')").bind(chat).bind(other).execute(&pool).await.unwrap();
        let begun = std::time::Instant::now();
        let mut let_in = 0;
        while app.call(me, "POST", &path(chat), message("Hi")).await.0 != 429 {
            let_in += 1;
            assert!(let_in < 100, "nothing stops them");
        }
        // One comes back every three seconds, which a slow computer can reach before the end.
        let came_back = begun.elapsed().as_secs() / 3;
        assert!((20..=20 + came_back).contains(&let_in), "{let_in} let in, {came_back} came back");
    }

    #[sqlx::test]
    async fn the_cap_stops_an_answer_before_it_costs_anything(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![answer("Hi")]).await;
        sqlx::query("INSERT INTO ai_usage VALUES ($1, date_trunc('month', NOW() AT TIME ZONE 'UTC')::DATE, $2)").bind(me).bind(CAP_MICROS - 100).execute(&pool).await.unwrap();
        let got = say(&app, me, Uuid::new_v4(), "Hi").await;
        assert_eq!(got.last().unwrap(), &("error".to_string(), json!({ "code": "limit", "message": "You've used this month's AI allowance." })));
        assert_eq!(status(&pool).await, "limit");
        assert!(app.fake.requests().is_empty());
        let home = app.call(me, "GET", "/api/ai/home?tz=UTC", Value::Null).await.1;
        assert_eq!((&home["limit_reached"], &home["percent_used"]), (&json!(true), &json!(100)));
    }

    #[sqlx::test]
    async fn trouble_is_named_and_costs_nothing(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let busy = || Reply::Status(503, json!({}));
        let broken = Reply::Chunks(vec![text("Half an ans")]);
        let app = App::new(&pool, vec![Reply::Status(402, json!({ "error": { "code": 402 } })), busy(), busy(), broken]).await;
        let chat = Uuid::new_v4();
        for (code, words) in [("setup", "docknAI isn't available right now."), ("busy", "The AI is busy. Try again in a minute.")] {
            assert_eq!(say(&app, me, chat, "Hi").await.last().unwrap(), &("error".to_string(), json!({ "code": code, "message": words })));
            assert_eq!(status(&pool).await, "failed");
            assert_eq!(used(&pool).await, 0);
        }
        // It broke halfway: the text stays, and the real cost is looked up.
        app.fake.set_cost(0.0003);
        assert_eq!(say(&app, me, chat, "Hi").await.last().unwrap().1["code"], "broken");
        let view = app.call(me, "GET", &format!("/api/ai/chats/{chat}"), Value::Null).await.1;
        assert_eq!(view["messages"][5]["parts"][0]["text"], "Half an ans");
        eventually!(used(&pool).await == 300);
    }

    #[sqlx::test]
    async fn an_unknown_cost_counts_in_full(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        // The search answers with something unreadable. It may be billed, so what was set aside stays.
        let search = || calls(&[("web_search", json!({ "query": "rust release" }))]);
        let app = App::new(&pool, vec![search(), Reply::Chunks(vec![b"{\"choi".to_vec()]), answer("No luck"), search(), Reply::Status(400, json!({})), answer("No luck")]).await;
        assert_eq!(say(&app, me, Uuid::new_v4(), "News?").await.last().unwrap().0, "done");
        assert_eq!(used(&pool).await, 2_000 + 20_000);
        // This one was refused before it began.
        assert_eq!(say(&app, me, Uuid::new_v4(), "News?").await.last().unwrap().0, "done");
        assert_eq!(used(&pool).await, 4_000 + 20_000);
        // An answer that broke before its first word has no id to ask about.
        app.fake.push(Reply::Chunks(vec![]));
        assert_eq!(say(&app, me, Uuid::new_v4(), "Hi").await.last().unwrap().1["code"], "broken");
        assert!(used(&pool).await > 24_000 + 2_000, "{}", used(&pool).await);
        let before = used(&pool).await;
        app.fake.push(Reply::Status(400, json!({})));
        assert_eq!(say(&app, me, Uuid::new_v4(), "Hi").await.last().unwrap().1["code"], "broken");
        assert_eq!(used(&pool).await, before);
    }

    #[sqlx::test]
    async fn follow_ups_are_left_out_with_the_sources_they_came_from(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        note(&pool, me, "People", "Sam", "Sam moved to Leeds").await;
        let copy = json!({ "notebook": "People", "notes": [{ "title": "Sam", "markdown": "Lives in Leeds" }] });
        let app = App::new(&pool, vec![calls(&[("search", json!({ "query": "Sam" }))]), answer("Sam moved to Leeds."), answer("Leeds."), calls(&[("draft_notes", copy)]), answer("Here it is."), answer("I can't say.")]).await;
        let chat = Uuid::new_v4();
        for words in ["What does my note about Sam say?", "In one word", "Make that a note"] {
            assert_eq!(say(&app, me, chat, words).await.last().unwrap().0, "done");
        }
        assert_eq!(app.call(me, "PUT", "/api/ai/settings", json!({ "read_notes": false })).await.0, 200);
        say(&app, me, chat, "Where does Sam live?").await;
        let sent = app.fake.requests().last().unwrap()["messages"].to_string();
        assert!(!sent.contains("Leeds"), "{sent}");
        assert_eq!(sent.matches("[Left out: reading notes is off]").count(), 3);
    }

    #[sqlx::test]
    async fn drafted_changes_are_left_out_when_tasks_are_off(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        task(&pool, me, "Call Sam", "todo").await;
        let change = json!({ "changes": [{ "ref": "t1", "action": "update", "set": { "title": "Call Sam in Leeds" } }] });
        let app = App::new(&pool, vec![calls(&[("list_tasks", json!({ "match": "open" }))]), answer("One."), calls(&[("draft_task_changes", change)]), answer("Here."), answer("Hm.")]).await;
        let chat = Uuid::new_v4();
        say(&app, me, chat, "What is open?").await;
        // The name outlives the answer that read it, so a draft can use it without reading anything.
        run(&pool, "DELETE FROM ai_messages WHERE chat_id = $1", chat).await;
        say(&app, me, chat, "Rename it").await;
        app.call(me, "PUT", "/api/ai/settings", json!({ "read_tasks": false })).await;
        say(&app, me, chat, "And now?").await;
        assert!(!app.fake.requests().last().unwrap()["messages"].to_string().contains("Leeds"));
    }

    #[sqlx::test]
    async fn a_lost_answer_does_not_block_its_chat(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![answer("Hello again"), Reply::Hang(vec![text("Hm")])]).await;
        let mut lost = vec![];
        for _ in 0..3 {
            let chat = Uuid::new_v4();
            sqlx::query("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, 'x')").bind(chat).bind(me).execute(&pool).await.unwrap();
            run(&pool, "INSERT INTO ai_messages (chat_id, role, status) VALUES ($1, 'user', 'done')", chat).await;
            run(&pool, "INSERT INTO ai_messages (chat_id, role, status) VALUES ($1, 'assistant', 'running')", chat).await;
            lost.push(format!("/api/ai/chats/{chat}"));
        }
        // Another person can't touch it.
        let other = pro(&pool, "b@example.com").await;
        assert_eq!(app.call(other, "GET", &lost[0], Value::Null).await.0, 404);
        assert_eq!(app.call(other, "POST", &format!("{}/messages", lost[0]), message("Hi")).await.0, 404);
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_messages WHERE status = 'running'").fetch_one(&pool).await.unwrap();
        assert_eq!(left, 3);

        assert_eq!(app.call(me, "GET", &lost[0], Value::Null).await.1["messages"][1]["status"], "failed");
        assert_eq!(app.call(me, "POST", &format!("{}/stop", lost[1]), Value::Null).await.0, 204);
        assert_eq!(status(&pool).await, "running");
        let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ai_messages WHERE status = 'running'").fetch_one(&pool).await.unwrap();
        assert_eq!(left, 1);
        let res = app.send(Some(me), "POST", &format!("{}/messages", lost[2]), message("Hello?")).await;
        assert_eq!(res.status(), 200);
        assert_eq!(events(&body_text(res).await).last().unwrap().0, "done");

        // One that is being written stays as it is.
        let chat = Uuid::new_v4();
        let going = app.send(Some(me), "POST", &path(chat), message("Hi")).await;
        assert_eq!(app.call(me, "GET", &format!("/api/ai/chats/{chat}"), Value::Null).await.1["messages"][1]["status"], "running");
        app.call(me, "POST", &format!("/api/ai/chats/{chat}/stop"), Value::Null).await;
        body_text(going).await;
        assert_eq!(status(&pool).await, "stopped");
    }

    #[sqlx::test]
    async fn an_answer_given_up_elsewhere_does_not_come_back(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![Reply::Hang(vec![text("Hm")])]).await;
        let chat = Uuid::new_v4();
        let going = app.send(Some(me), "POST", &path(chat), message("Hi")).await;
        // A new version of dockn started next to this one.
        crate::services::ai::run::recover(&pool).await.unwrap();
        app.call(me, "POST", &format!("/api/ai/chats/{chat}/stop"), Value::Null).await;
        body_text(going).await;
        assert_eq!(status(&pool).await, "failed");
    }

    #[sqlx::test]
    async fn saving_waits_for_the_chat_before_it_takes_the_message(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![Reply::Hang(vec![text("Hm")])]).await;
        let chat = Uuid::new_v4();
        let going = app.send(Some(me), "POST", &path(chat), message("Hi")).await;
        eventually!(app.fake.requests().len() == 1);
        tokio::time::sleep(Duration::from_millis(100)).await;
        // The order in which a new message and a deletion take them. The other way round is a deadlock.
        let mut tx = pool.begin().await.unwrap();
        sqlx::query("UPDATE ai_chats SET updated_at = NOW() WHERE id = $1").bind(chat).execute(&mut *tx).await.unwrap();
        app.call(me, "POST", &format!("/api/ai/chats/{chat}/stop"), Value::Null).await;
        eventually!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").fetch_one(&pool).await.unwrap() == 1);
        sqlx::query("SELECT id FROM ai_messages WHERE chat_id = $1 FOR UPDATE NOWAIT").bind(chat).execute(&mut *tx).await.unwrap();
        tx.commit().await.unwrap();
        body_text(going).await;
        assert_eq!(status(&pool).await, "stopped");
    }

    #[sqlx::test]
    async fn hanging_up_while_the_message_is_saved_leaves_no_chat_busy(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![answer("Hi")]).await;
        // Makes the commit slow enough to hang up during it.
        for sql in [
            "CREATE FUNCTION pause() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.3); RETURN NULL; END'",
            "CREATE CONSTRAINT TRIGGER slow AFTER INSERT ON ai_messages DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pause()",
        ] {
            sqlx::query(sql).execute(&pool).await.unwrap();
        }
        let to = path(Uuid::new_v4());
        let committing = async {
            eventually!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'active' AND query = 'COMMIT'").fetch_one(&pool).await.unwrap() == 1);
        };
        tokio::select! {
            _ = app.send(Some(me), "POST", &to, message("Hi")) => panic!("it was answered before the page hung up"),
            _ = committing => {}
        }
        eventually!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM ai_messages").fetch_one(&pool).await.unwrap() == 2);
        eventually!(status(&pool).await == "done");
    }

    #[sqlx::test]
    async fn deleting_a_chat_during_an_answer_leaves_nothing(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![Reply::Hang(vec![text("Hm")]), Reply::Hang(vec![text("Hm")])]).await;
        for all in [false, true] {
            let chat = Uuid::new_v4();
            let res = app.send(Some(me), "POST", &path(chat), message("Hi")).await;
            let target = if all { "/api/ai/chats".to_string() } else { format!("/api/ai/chats/{chat}") };
            assert_eq!(app.call(me, "DELETE", &target, Value::Null).await.0, 204);
            body_text(res).await;
            let left: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM ai_chats) + (SELECT COUNT(*) FROM ai_messages)").fetch_one(&pool).await.unwrap();
            assert_eq!(left, 0);
        }
    }

    #[sqlx::test]
    async fn web_sources_are_numbered_and_the_search_sees_no_chat(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let cite = |url: &str, title: &str| json!({ "type": "url_citation", "url_citation": { "url": url, "title": title, "content": "Facts\u{0}" } });
        let found = json!({ "choices": [{ "message": { "annotations": [cite("https://a.example/1", "A"), cite("https://b.example/2", "B")] } }], "usage": { "cost": 0.0075 } });
        let app = App::new(&pool, vec![calls(&[("web_search", json!({ "query": "rust release" }))]), Reply::Json(found), answer("It is out [2].")]).await;
        let got = say(&app, me, Uuid::new_v4(), "My secret project needs the newest Rust").await;
        assert!(got.iter().any(|(n, d)| n == "status" && d["label"] == "Searching the web for “rust release”"));
        assert_eq!(
            got.last().unwrap().1["chat"]["messages"][1]["parts"],
            json!([{ "type": "web", "query": "rust release" }, { "type": "text", "text": "It is out [2]." }, { "type": "sources", "sources": [{ "n": 2, "title": "B", "url": "https://b.example/2" }] }])
        );
        assert!(!app.fake.requests()[1].to_string().contains("secret"));
        assert_eq!(used(&pool).await, 9_500);
    }

    #[sqlx::test]
    async fn chats_can_be_found_by_their_words(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let app = App::new(&pool, vec![answer("Bring a tent"), answer("100% sure")]).await;
        let (camping, other) = (Uuid::new_v4(), Uuid::new_v4());
        say(&app, me, camping, "Packing list").await;
        say(&app, me, other, "Are you sure?").await;
        let list = |q: &str| app.call(me, "GET", if q.is_empty() { "/api/ai/chats" } else { Box::leak(format!("/api/ai/chats?q={q}").into_boxed_str()) }, Value::Null);
        let ids = |v: Value| v.as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(ids(list("").await.1), [other.to_string(), camping.to_string()]);
        assert_eq!(ids(list("TENT").await.1), [camping.to_string()]);
        assert_eq!(ids(list("packing").await.1), [camping.to_string()]);
        assert_eq!(ids(list("0%25").await.1), [other.to_string()]);
        // Words from the stored structure are not words of the chat.
        assert_eq!(ids(list("text").await.1), Vec::<String>::new());
    }

    #[sqlx::test]
    async fn home_counts_the_users_own_day_and_settings_are_kept(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let other = user(&pool, "b@example.com").await;
        for uid in [me, other] {
            task(&pool, uid, "Today", "done").await;
            let old = task(&pool, uid, "Long ago", "done").await;
            run(&pool, "UPDATE tasks SET completed_at = NOW() - INTERVAL '30 days' WHERE id = $1", old).await;
            let late = task(&pool, uid, "Late", "todo").await;
            run(&pool, "UPDATE tasks SET due_date = CURRENT_DATE - 3 WHERE id = $1", late).await;
        }
        let app = App::new(&pool, vec![answer("Hi")]).await;
        let home = app.call(me, "GET", "/api/ai/home?tz=UTC", Value::Null).await.1;
        assert_eq!(home["counts"], json!({ "finished_today": 1, "left_over": 1, "finished_this_week": 1 }));
        assert_eq!((&home["is_pro"], &home["percent_used"], &home["limit_reached"], &home["recent"]), (&json!(true), &json!(0), &json!(false), &json!([])));
        assert_eq!(home["settings"], json!({ "read_tasks": true, "read_notes": true, "read_journal": true, "read_boards": true, "web_search": true, "model": "fast" }));

        note(&pool, me, "Book", "Diary", "").await;
        let (code, saved) = app.call(me, "PUT", "/api/ai/settings", json!({ "read_notes": false, "model": "thorough" })).await;
        assert_eq!((code, &saved["read_notes"], &saved["read_tasks"], &saved["model"]), (200, &json!(false), &json!(true), &json!("thorough")));
        assert_eq!(app.call(me, "PUT", "/api/ai/settings", json!({ "web_search": false })).await.1["read_notes"], false);
        assert_eq!(app.call(me, "PUT", "/api/ai/settings", json!({ "model": "huge" })).await.0, 422);
        say(&app, me, Uuid::new_v4(), "Hi").await;
        let sent = &app.fake.requests()[0];
        assert_eq!(sent["model"], "anthropic/claude-sonnet-5.6");
        assert!(!sent["tools"].to_string().contains("read_note"));
        assert_eq!(app.call(me, "GET", "/api/ai/home?tz=UTC", Value::Null).await.1["recent"][0]["title"], "Hi");
    }

    #[sqlx::test]
    async fn answers_cut_off_by_a_restart_are_marked(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let chat = Uuid::new_v4();
        sqlx::query("INSERT INTO ai_chats (id, user_id, title) VALUES ($1, $2, 'x')").bind(chat).bind(me).execute(&pool).await.unwrap();
        run(&pool, "INSERT INTO ai_messages (chat_id, role, status) VALUES ($1, 'assistant', 'running')", chat).await;
        crate::services::ai::run::recover(&pool).await.unwrap();
        assert_eq!(status(&pool).await, "failed");
    }

    #[sqlx::test]
    async fn a_wild_model_does_no_harm(pool: PgPool) {
        let me = pro(&pool, "a@example.com").await;
        let many: Vec<_> = (0..12).map(|i| tool_call(i, &format!("c{i}"), "list_boards", &json!({}))).chain([end(0.001)]).collect();
        let nonsense = Reply::Chunks(vec![crate::services::ai::fake::event(json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 3, "function": { "name": "nope", "arguments": "{oops" } }] } }] })), end(0.001)]);
        let app = App::new(&pool, vec![Reply::Chunks(many), nonsense, answer("Fine\u{0}")]).await;
        let got = say(&app, me, Uuid::new_v4(), "Go wild\u{0}").await;
        assert_eq!(got.last().unwrap().1["chat"]["messages"][1]["parts"].as_array().unwrap().last().unwrap()["text"], "Fine");
        let sent = app.fake.requests();
        // Every call gets a result, and what goes back is valid JSON.
        assert_eq!(sent[1]["messages"].as_array().unwrap().iter().filter(|m| m["role"] == "tool").count(), 12);
        let back = &sent[2]["messages"].as_array().unwrap().iter().rev().find(|m| m["role"] == "assistant").unwrap()["tool_calls"];
        assert_eq!(back.as_array().unwrap().len(), 1);
        assert_eq!(back[0]["function"]["arguments"], "{}");
        assert!(!back[0]["id"].as_str().unwrap().is_empty());
    }
}
