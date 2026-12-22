//! The only place that talks to OpenRouter. Prompts, answers and search words are never logged here.
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::{Response, StatusCode};
use serde_json::{json, Value};

use super::usage::max_price;
use crate::models::ai::AiModel;

pub const ANSWER_TOKENS: u32 = 4096;
const SEARCH_TOKENS: u32 = 400;
const MAX_QUERY_CHARS: usize = 200;
/// No byte for this long means the answer is lost.
const SILENCE: Duration = Duration::from_secs(if cfg!(test) { 3 } else { 60 });
const RETRY_AFTER: Duration = Duration::from_millis(800);

#[derive(Clone)]
pub struct OpenRouter {
    http: reqwest::Client,
    base_url: String,
    key: Option<String>,
}

#[derive(Clone)]
pub struct ChatRequest {
    pub model: AiModel,
    pub messages: Vec<Value>,
    pub tools: Vec<Value>,
    /// Makes the model answer with what it has.
    pub no_more_tools: bool,
    pub max_tokens: u32,
}

/// What arrives while an answer is being written.
#[derive(Debug)]
pub enum Delta {
    /// Known from the first byte, so the cost of a stopped answer can be looked up.
    Id(String),
    Text(String),
}

/// One finished model turn.
#[derive(Debug, Default)]
pub struct Turn {
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    /// Goes back to the model unchanged during a tool loop.
    pub reasoning: Vec<Value>,
    pub cost: Option<f64>,
    pub generation_id: Option<String>,
    /// The answer hit the length limit.
    pub cut_off: bool,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum LlmError {
    NotConfigured,
    /// Key, credit or permission trouble: ours to fix, not the user's.
    Account,
    /// A content filter declined the message.
    Refused,
    Busy,
    /// Turned down for another reason. Like all of the above, it cost nothing.
    Rejected,
    /// It broke after it was sent, so it may have been billed.
    Broken,
}

pub struct SearchResult {
    pub hits: Vec<WebHit>,
    pub cost: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct WebHit {
    pub title: String,
    pub url: String,
    pub text: String,
}

fn model_id(model: AiModel) -> &'static str {
    match model {
        AiModel::Fast => "anthropic/claude-haiku-5.5",
        AiModel::Thorough => "anthropic/claude-sonnet-5.6",
    }
}

fn base_body(model: AiModel, max_tokens: u32) -> Value {
    let (prompt, completion) = max_price(model);
    // The thorough model can't switch reasoning off. Low keeps most of the answer for the user.
    let effort = match model {
        AiModel::Fast => "none",
        AiModel::Thorough => "low",
    };
    json!({
        "model": model_id(model),
        "max_tokens": max_tokens,
        "reasoning": { "effort": effort },
        "provider": {
            "zdr": true,
            "data_collection": "deny",
            "max_price": { "prompt": prompt, "completion": completion }
        }
    })
}

impl ChatRequest {
    pub fn body(&self) -> Value {
        let mut body = base_body(self.model, self.max_tokens);
        body["stream"] = true.into();
        body["messages"] = self.messages.clone().into();
        if !self.tools.is_empty() {
            body["tools"] = self.tools.clone().into();
            // The tools stay listed: a chat that holds tool calls is refused without them.
            if self.no_more_tools {
                body["tool_choice"] = "none".into();
            }
        }
        body
    }
}

impl OpenRouter {
    pub fn new(base_url: &str, key: Option<String>) -> Self {
        let http = reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).build().expect("the HTTP client starts");
        OpenRouter { http, base_url: base_url.trim_end_matches('/').to_string(), key: key.filter(|k| !k.trim().is_empty()) }
    }

    /// Sends once more if OpenRouter was busy or out of reach. Any other trouble may come after the work was
    /// done and billed, with only the reply lost, so sending again could pay twice.
    async fn send(&self, body: &Value) -> Result<Response, LlmError> {
        let key = self.key.as_deref().ok_or(LlmError::NotConfigured)?;
        let mut tried = false;
        loop {
            let sent = self.http.post(format!("{}/chat/completions", self.base_url)).bearer_auth(key).json(body).send();
            let error = match tokio::time::timeout(SILENCE, sent).await {
                Ok(Ok(res)) if res.status().is_success() => return Ok(res),
                Ok(Ok(res)) => refusal(res).await,
                Ok(Err(e)) if e.is_connect() => LlmError::Busy,
                _ => LlmError::Broken,
            };
            if error != LlmError::Busy || tried {
                return Err(error);
            }
            tried = true;
            tokio::time::sleep(RETRY_AFTER).await;
        }
    }

    pub async fn stream(&self, req: &ChatRequest, mut on: impl FnMut(Delta) + Send) -> Result<Turn, LlmError> {
        let res = self.send(&req.body()).await?;
        let mut bytes = res.bytes_stream();
        let mut line: Vec<u8> = vec![];
        let mut turn = Turn::default();
        let mut ended = false;
        while let Some(chunk) = tokio::time::timeout(SILENCE, bytes.next()).await.map_err(|_| LlmError::Broken)? {
            for byte in chunk.map_err(|_| LlmError::Broken)? {
                if byte != b'\n' {
                    line.push(byte);
                    continue;
                }
                // Whole lines only, so a character cut between chunks is whole again here.
                let whole = std::mem::take(&mut line);
                let Some(data) = std::str::from_utf8(&whole).ok().and_then(|l| l.trim_end().strip_prefix("data:")) else { continue };
                if let Ok(event) = serde_json::from_str::<Value>(data.trim_start()) {
                    ended |= turn.take(&event, &mut on)?;
                }
            }
        }
        if ended {
            Ok(turn)
        } else {
            Err(LlmError::Broken)
        }
    }

    /// What an answer cost, for one that was stopped before it could say so itself.
    pub async fn cost_of(&self, generation_id: &str) -> Option<f64> {
        let res = self
            .http
            .get(format!("{}/generation", self.base_url))
            .query(&[("id", generation_id)])
            .bearer_auth(self.key.as_deref()?)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .ok()?;
        res.json::<Value>().await.ok()?["data"]["total_cost"].as_f64()
    }

    /// Searches the web in a request of its own. It holds the search words and nothing else from the chat.
    pub async fn web_search(&self, query: &str) -> Result<SearchResult, LlmError> {
        let mut body = base_body(AiModel::Fast, SEARCH_TOKENS);
        body["messages"] = json!([
            { "role": "system", "content": "Search the web once for exactly the words the user sends. Then name the pages you found, each with its link, in one line each. Do nothing else." },
            { "role": "user", "content": search_words(query) }
        ]);
        body["tools"] = json!([{ "type": "openrouter:web_search", "parameters": { "engine": "exa", "max_results": 5, "max_uses": 1, "max_characters": 1500 } }]);
        let res = self.send(&body).await?;
        let reply: Value = tokio::time::timeout(SILENCE, res.json()).await.map_err(|_| LlmError::Broken)?.map_err(|_| LlmError::Broken)?;
        if reply.get("error").is_some_and(|e| !e.is_null()) {
            return Err(LlmError::Broken);
        }
        let mut hits: Vec<WebHit> = vec![];
        for note in reply["choices"][0]["message"]["annotations"].as_array().into_iter().flatten() {
            let cite = &note["url_citation"];
            let url = cite["url"].as_str().unwrap_or_default();
            let Some(host) = web_host(url) else { continue };
            if hits.iter().any(|h| h.url == url) {
                continue;
            }
            let title = cite["title"].as_str().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string).unwrap_or(host);
            hits.push(WebHit { title, url: url.to_string(), text: cite["content"].as_str().unwrap_or_default().to_string() });
        }
        Ok(SearchResult { hits, cost: reply["usage"]["cost"].as_f64() })
    }
}

/// The words as they are sent, which is also how the user sees them.
pub fn search_words(query: &str) -> String {
    query.trim().chars().take(MAX_QUERY_CHARS).collect()
}

/// The host of an http(s) address, or `None` for anything else.
fn web_host(address: &str) -> Option<String> {
    let parsed = url::Url::parse(address).ok()?;
    matches!(parsed.scheme(), "http" | "https").then(|| parsed.host_str().map(str::to_string))?
}

async fn refusal(res: Response) -> LlmError {
    let status = res.status();
    let error_type = match status {
        StatusCode::FORBIDDEN => res.json::<Value>().await.ok().and_then(|b| b["error"]["metadata"]["error_type"].as_str().map(str::to_string)),
        _ => None,
    };
    match status.as_u16() {
        403 if error_type.is_some_and(|t| t.contains("policy") || t.contains("refus")) => LlmError::Refused,
        401..=403 => {
            tracing::error!(status = status.as_u16(), "OpenRouter refused our account: check the key, its limit and the credit");
            LlmError::Account
        }
        429 | 500..=599 => LlmError::Busy,
        code => {
            tracing::error!(status = code, "OpenRouter refused the request");
            LlmError::Rejected
        }
    }
}

impl Turn {
    /// Adds one stream event. Returns whether the answer is complete.
    fn take(&mut self, event: &Value, on: &mut impl FnMut(Delta)) -> Result<bool, LlmError> {
        if event.get("error").is_some_and(|e| !e.is_null()) {
            return Err(LlmError::Broken);
        }
        if let (None, Some(id)) = (&self.generation_id, event["id"].as_str()) {
            self.generation_id = Some(id.to_string());
            on(Delta::Id(id.to_string()));
        }
        if let Some(cost) = event["usage"]["cost"].as_f64() {
            self.cost = Some(cost);
        }
        let choice = &event["choices"][0];
        let delta = &choice["delta"];
        if let Some(text) = delta["content"].as_str().filter(|t| !t.is_empty()) {
            self.text.push_str(text);
            on(Delta::Text(text.to_string()));
        }
        for detail in delta["reasoning_details"].as_array().into_iter().flatten() {
            self.add_reasoning(detail);
        }
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            // A model asks for a handful of tools; a wild index must not grow the list.
            let index = call["index"].as_u64().unwrap_or(0).min(31) as usize;
            while self.tool_calls.len() <= index {
                self.tool_calls.push(ToolCall::default());
            }
            let slot = &mut self.tool_calls[index];
            if let Some(id) = call["id"].as_str() {
                slot.id = id.to_string();
            }
            if let Some(name) = call["function"]["name"].as_str() {
                slot.name = name.to_string();
            }
            slot.arguments.push_str(call["function"]["arguments"].as_str().unwrap_or_default());
        }
        match choice["finish_reason"].as_str() {
            Some("error") => Err(LlmError::Broken),
            Some(reason) => {
                self.cut_off = reason == "length";
                Ok(true)
            }
            None => Ok(false),
        }
    }

    /// Pieces of one reasoning block arrive separately and must go back joined.
    fn add_reasoning(&mut self, detail: &Value) {
        let same_block = |last: &&mut Value| last["index"] == detail["index"] && last["type"] == detail["type"] && !detail["index"].is_null();
        let Some(last) = self.reasoning.last_mut().filter(same_block) else {
            self.reasoning.push(detail.clone());
            return;
        };
        for (key, value) in detail.as_object().into_iter().flatten() {
            match (key.as_str(), last[key].as_str(), value.as_str()) {
                ("text" | "summary" | "data", Some(before), Some(more)) => last[key] = format!("{before}{more}").into(),
                _ if !value.is_null() => last[key] = value.clone(),
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::ai::fake::{answer, end, event, text, Fake, Reply};

    fn request(model: AiModel) -> ChatRequest {
        ChatRequest { model, messages: vec![json!({ "role": "user", "content": "Hi" })], tools: vec![], no_more_tools: false, max_tokens: 4096 }
    }

    async fn ask(replies: Vec<Reply>) -> (Fake, Result<Turn, LlmError>, String) {
        let fake = Fake::start(replies).await;
        let client = OpenRouter::new(&fake.url, Some("key".into()));
        let mut seen = String::new();
        let turn = client
            .stream(&request(AiModel::Fast), |d| {
                if let Delta::Text(t) = d {
                    seen.push_str(&t);
                }
            })
            .await;
        (fake, turn, seen)
    }

    #[tokio::test]
    async fn text_survives_being_cut_anywhere() {
        let whole: Vec<u8> = [b": OPENROUTER PROCESSING\n\n".to_vec(), text("Café "), text("naïve ✓"), end(0.0013)].concat();
        let bytes = whole.chunks(7).map(<[u8]>::to_vec).collect();
        let (_, turn, seen) = ask(vec![Reply::Chunks(bytes)]).await;
        let turn = turn.unwrap();
        assert_eq!(turn.text, "Café naïve ✓");
        assert_eq!(seen, turn.text);
        assert_eq!(turn.cost, Some(0.0013));
        assert_eq!(turn.generation_id.as_deref(), Some("gen-1"));
        assert!(!turn.cut_off);
    }

    #[tokio::test]
    async fn parallel_tool_calls_are_joined_and_kept_apart() {
        let part = |i: u32, id: Option<&str>, name: Option<&str>, args: &str| {
            event(json!({ "choices": [{ "delta": { "tool_calls": [{ "index": i, "id": id, "function": { "name": name, "arguments": args } }] } }] }))
        };
        let (_, turn, _) = ask(vec![Reply::Chunks(vec![
            part(0, Some("a"), Some("search"), "{\"query\":"),
            part(1, Some("b"), Some("list_notebooks"), ""),
            part(0, None, None, "\"tent\"}"),
            end(0.001),
        ])])
        .await;
        let calls = turn.unwrap().tool_calls;
        assert_eq!(calls.len(), 2);
        assert_eq!((calls[0].id.as_str(), calls[0].name.as_str(), calls[0].arguments.as_str()), ("a", "search", "{\"query\":\"tent\"}"));
        assert_eq!((calls[1].id.as_str(), calls[1].name.as_str()), ("b", "list_notebooks"));
    }

    #[tokio::test]
    async fn an_error_inside_the_stream_is_broken() {
        let broken = event(json!({ "error": { "code": 502, "message": "x" }, "choices": [{ "delta": { "content": "" }, "finish_reason": "error" }] }));
        let (_, turn, seen) = ask(vec![Reply::Chunks(vec![text("Half"), broken])]).await;
        assert_eq!(turn.unwrap_err(), LlmError::Broken);
        assert_eq!(seen, "Half");
        // A connection that closes without an ending is broken too.
        let (_, turn, _) = ask(vec![Reply::Chunks(vec![text("Half")])]).await;
        assert_eq!(turn.unwrap_err(), LlmError::Broken);
    }

    #[tokio::test]
    async fn a_busy_service_is_tried_once_more() {
        let busy = || Reply::Status(429, json!({ "error": { "code": 429 } }));
        let (fake, turn, _) = ask(vec![busy(), answer("Hello")]).await;
        assert_eq!(turn.unwrap().text, "Hello");
        assert_eq!(fake.requests().len(), 2);
        let (fake, turn, _) = ask(vec![busy(), Reply::Status(503, json!({})), answer("Hello")]).await;
        assert_eq!(turn.unwrap_err(), LlmError::Busy);
        assert_eq!(fake.requests().len(), 2);
    }

    #[tokio::test]
    async fn a_request_that_may_have_been_billed_is_not_sent_again() {
        let (fake, turn, _) = ask(vec![Reply::Silence, answer("Hello")]).await;
        assert_eq!(turn.unwrap_err(), LlmError::Broken);
        assert_eq!(fake.requests().len(), 1);
    }

    #[tokio::test]
    async fn account_problems_and_refusals_are_told_apart() {
        for code in [401, 402, 403] {
            let (fake, turn, _) = ask(vec![Reply::Status(code, json!({ "error": { "code": code } }))]).await;
            assert_eq!(turn.unwrap_err(), LlmError::Account, "{code}");
            assert_eq!(fake.requests().len(), 1);
        }
        let flagged = json!({ "error": { "code": 403, "metadata": { "error_type": "content_policy_violation" } } });
        assert_eq!(ask(vec![Reply::Status(403, flagged)]).await.1.unwrap_err(), LlmError::Refused);
        assert_eq!(ask(vec![Reply::Status(400, json!({}))]).await.1.unwrap_err(), LlmError::Rejected);
        let client = OpenRouter::new("http://127.0.0.1:1", None);
        assert_eq!(client.stream(&request(AiModel::Fast), |_| {}).await.unwrap_err(), LlmError::NotConfigured);
    }

    #[tokio::test]
    async fn every_request_asks_for_privacy_and_a_price_limit() {
        let fake = Fake::start(vec![answer("a"), answer("b"), Reply::Json(json!({ "choices": [{ "message": { "content": "" } }] }))]).await;
        let client = OpenRouter::new(&fake.url, Some("key".into()));
        client.stream(&request(AiModel::Fast), |_| {}).await.unwrap();
        client.stream(&request(AiModel::Thorough), |_| {}).await.unwrap();
        client.web_search("rust 1.95").await.unwrap();
        let sent = fake.requests();
        for body in &sent {
            assert_eq!(body["provider"]["zdr"], true);
            assert_eq!(body["provider"]["data_collection"], "deny");
        }
        assert_eq!(sent[0]["model"], "anthropic/claude-haiku-5.5");
        assert_eq!(sent[0]["provider"]["max_price"], json!({ "prompt": 0.125, "completion": 0.625 }));
        assert_eq!(sent[0]["reasoning"], json!({ "effort": "none" }));
        assert_eq!(sent[1]["model"], "anthropic/claude-sonnet-5.6");
        assert_eq!(sent[1]["provider"]["max_price"], json!({ "prompt": 2.5, "completion": 12.5 }));
        assert_eq!(sent[1]["reasoning"], json!({ "effort": "low" }));
        assert_eq!(sent[2]["model"], "anthropic/claude-haiku-5.5");
    }

    #[tokio::test]
    async fn a_web_search_sends_only_the_search_words() {
        let cite = |url: &str, title: &str, content: &str| json!({ "type": "url_citation", "url_citation": { "url": url, "title": title, "content": content } });
        let fake = Fake::start(vec![Reply::Json(json!({
            "choices": [{ "message": { "content": "…", "annotations": [
                cite("https://example.org/a", "First", "All about it"),
                cite("https://example.org/a", "First", "Again"),
                cite("javascript:alert(1)", "Bad", "x"),
                cite("https://example.com/b", "", "More")
            ] } }],
            "usage": { "cost": 0.0075 }
        }))])
        .await;
        let client = OpenRouter::new(&fake.url, Some("key".into()));
        let long = format!("rust release {}", "x".repeat(400));
        let found = client.web_search(&long).await.unwrap();
        assert_eq!(found.cost, Some(0.0075));
        let hits: Vec<_> = found.hits.iter().map(|h| (h.title.as_str(), h.url.as_str())).collect();
        assert_eq!(hits, [("First", "https://example.org/a"), ("example.com", "https://example.com/b")]);

        let body = &fake.requests()[0];
        let messages = body["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[1]["content"].as_str().unwrap(), long.chars().take(200).collect::<String>());
        assert_eq!(body["tools"], json!([{ "type": "openrouter:web_search", "parameters": { "engine": "exa", "max_results": 5, "max_uses": 1, "max_characters": 1500 } }]));
    }

    #[tokio::test]
    async fn a_stopped_answers_cost_can_be_looked_up() {
        let fake = Fake::start(vec![]).await;
        let client = OpenRouter::new(&fake.url, Some("key".into()));
        assert_eq!(client.cost_of("gen-1").await, None);
        fake.set_cost(0.0004);
        assert_eq!(client.cost_of("gen-1").await, Some(0.0004));
    }

    #[tokio::test]
    async fn an_answer_cut_at_the_limit_says_so_and_reasoning_is_kept() {
        let (_, turn, _) = ask(vec![Reply::Chunks(vec![
            event(json!({ "choices": [{ "delta": { "reasoning_details": [{ "type": "reasoning.text", "text": "hm", "index": 0 }] } }] })),
            text("Long"),
            event(json!({ "choices": [{ "delta": {}, "finish_reason": "length" }], "usage": { "cost": 0.002 } })),
            b"data: [DONE]\n\n".to_vec(),
        ])])
        .await;
        let turn = turn.unwrap();
        assert!(turn.cut_off);
        assert_eq!(turn.reasoning, vec![json!({ "type": "reasoning.text", "text": "hm", "index": 0 })]);
    }
}
