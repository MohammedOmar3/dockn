//! A stand-in for OpenRouter that plays back scripted replies and remembers what it was sent.
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    body::Body,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::{stream, StreamExt};
use serde_json::{json, Value};

pub enum Reply {
    /// Raw bytes, one network chunk each.
    Chunks(Vec<Vec<u8>>),
    /// Sends the chunks, then never finishes.
    Hang(Vec<Vec<u8>>),
    Status(u16, Value),
    Json(Value),
    /// Takes the request and never answers.
    Silence,
}

#[derive(Default)]
struct Script {
    replies: Mutex<VecDeque<Reply>>,
    requests: Mutex<Vec<Value>>,
    cost: Mutex<Option<f64>>,
}

#[derive(Clone)]
pub struct Fake {
    pub url: String,
    script: Arc<Script>,
}

/// One `data:` line of a Chat Completions stream.
pub fn event(value: Value) -> Vec<u8> {
    format!("data: {value}\n\n").into_bytes()
}

pub fn text(t: &str) -> Vec<u8> {
    event(json!({ "id": "gen-1", "choices": [{ "delta": { "content": t } }] }))
}

pub fn tool_call(index: u32, id: &str, name: &str, args: &Value) -> Vec<u8> {
    event(json!({ "id": "gen-1", "choices": [{ "delta": { "tool_calls": [
        { "index": index, "id": id, "type": "function", "function": { "name": name, "arguments": args.to_string() } }
    ] } }] }))
}

pub fn end(cost: f64) -> Vec<u8> {
    let mut last = event(json!({ "id": "gen-1", "choices": [{ "delta": {}, "finish_reason": "stop" }], "usage": { "cost": cost } }));
    last.extend(b"data: [DONE]\n\n");
    last
}

/// A whole answer that costs 0.001 dollars.
pub fn answer(t: &str) -> Reply {
    Reply::Chunks(vec![text(t), end(0.001)])
}

pub fn calls(list: &[(&str, Value)]) -> Reply {
    let mut chunks: Vec<_> = list.iter().enumerate().map(|(i, (name, args))| tool_call(i as u32, &format!("call-{i}"), name, args)).collect();
    chunks.push(end(0.001));
    Reply::Chunks(chunks)
}

impl Fake {
    pub async fn start(replies: Vec<Reply>) -> Fake {
        let script = Arc::new(Script { replies: Mutex::new(replies.into()), ..Default::default() });
        let app = Router::new().route("/chat/completions", post(complete)).route("/generation", get(generation)).with_state(script.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Fake { url, script }
    }

    pub fn push(&self, reply: Reply) {
        self.script.replies.lock().unwrap().push_back(reply);
    }

    pub fn requests(&self) -> Vec<Value> {
        self.script.requests.lock().unwrap().clone()
    }

    /// What `/generation` reports for a stopped answer.
    pub fn set_cost(&self, usd: f64) {
        *self.script.cost.lock().unwrap() = Some(usd);
    }
}

async fn complete(State(s): State<Arc<Script>>, Json(body): Json<Value>) -> Response {
    s.requests.lock().unwrap().push(body);
    let reply = s.replies.lock().unwrap().pop_front();
    let sse = |body: Body| Response::builder().header("content-type", "text/event-stream").body(body).unwrap();
    // A pause between chunks keeps them apart on the wire.
    let paced = |chunks: Vec<Vec<u8>>| {
        stream::iter(chunks).then(|c| async move {
            tokio::time::sleep(Duration::from_millis(5)).await;
            Ok::<_, std::io::Error>(c)
        })
    };
    match reply {
        Some(Reply::Chunks(chunks)) => sse(Body::from_stream(paced(chunks))),
        Some(Reply::Hang(chunks)) => sse(Body::from_stream(paced(chunks).chain(stream::pending()))),
        Some(Reply::Status(code, body)) => (StatusCode::from_u16(code).unwrap(), Json(body)).into_response(),
        Some(Reply::Json(body)) => Json(body).into_response(),
        Some(Reply::Silence) => std::future::pending().await,
        None => (StatusCode::IM_A_TEAPOT, "the script has no more replies").into_response(),
    }
}

async fn generation(State(s): State<Arc<Script>>, Query(q): Query<Vec<(String, String)>>) -> Response {
    let cost = *s.cost.lock().unwrap();
    match cost {
        Some(cost) if q.iter().any(|(k, v)| k == "id" && v == "gen-1") => Json(json!({ "data": { "total_cost": cost } })).into_response(),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}
