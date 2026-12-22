//! docknAI: reads the signed-in user's dockn, answers, and drafts changes. It can never save anything itself.
#[cfg(test)]
pub mod fake;
pub mod chats;
pub mod drafts;
pub mod history;
pub mod openrouter;
pub mod prompt;
pub mod refs;
pub mod run;
pub mod tools;
pub mod usage;

use serde_json::Value;

/// Postgres can't store the character U+0000.
fn without_nul(value: Value) -> Value {
    match value {
        Value::String(s) if s.contains('\0') => s.replace('\0', "").into(),
        Value::Array(list) => list.into_iter().map(without_nul).collect(),
        Value::Object(map) => map.into_iter().map(|(k, v)| (k, without_nul(v))).collect::<serde_json::Map<_, _>>().into(),
        other => other,
    }
}
