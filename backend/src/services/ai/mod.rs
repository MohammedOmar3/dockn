//! docknAI: reads the signed-in user's dockn, answers, and drafts changes. It can never save anything itself.
#[cfg(test)]
pub mod fake;
pub mod chats;
pub mod history;
pub mod openrouter;
pub mod prompt;
pub mod refs;
pub mod run;
pub mod tools;
pub mod usage;
