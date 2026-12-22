//! Short names for items ("t1", "n2"). The model never sees or writes database ids, and a saved chat keeps
//! only these names: titles are looked up fresh whenever they are shown.
use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use super::tools::DataSource;
use crate::{error::AppResult, models::ai::AiSettings};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemKind {
    Task,
    Note,
    Notebook,
    Board,
    Day,
    Draft,
}

impl ItemKind {
    fn letter(self) -> char {
        match self {
            ItemKind::Task => 't',
            ItemKind::Note => 'n',
            ItemKind::Notebook => 'b',
            ItemKind::Board => 'w',
            ItemKind::Day => 'j',
            ItemKind::Draft => 'd',
        }
    }

    /// Where items of this kind come from. A draft is the chat's own.
    pub fn source(self) -> Option<DataSource> {
        match self {
            ItemKind::Task => Some(DataSource::Tasks),
            ItemKind::Note | ItemKind::Notebook => Some(DataSource::Notes),
            ItemKind::Board => Some(DataSource::Boards),
            ItemKind::Day => Some(DataSource::Journal),
            ItemKind::Draft => None,
        }
    }

    pub fn readable(self, s: &AiSettings) -> bool {
        self.source().map_or(true, |d| d.enabled(s))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ItemRef {
    pub kind: ItemKind,
    /// A uuid, or the date of a day.
    pub id: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Refs(BTreeMap<String, ItemRef>);

impl Refs {
    /// The item's name in this chat. The same item always gets the same one.
    pub fn name(&mut self, kind: ItemKind, id: impl ToString) -> String {
        let id = id.to_string();
        if let Some((name, _)) = self.0.iter().find(|(_, r)| r.kind == kind && r.id == id) {
            return name.clone();
        }
        let name = format!("{}{}", kind.letter(), self.0.values().filter(|r| r.kind == kind).count() + 1);
        self.0.insert(name.clone(), ItemRef { kind, id });
        name
    }

    pub fn get(&self, name: &str) -> Option<&ItemRef> {
        self.0.get(name)
    }

    pub fn uuid(&self, name: &str, kind: ItemKind) -> Option<Uuid> {
        self.get(name).filter(|r| r.kind == kind)?.id.parse().ok()
    }
}

/// "Read 9 tasks and 2 journal pages".
pub fn read_label(names: &[String]) -> String {
    let unique: BTreeSet<&String> = names.iter().collect();
    let kinds = [
        ('t', "task", "tasks"),
        ('n', "note", "notes"),
        ('b', "notebook", "notebooks"),
        ('j', "journal page", "journal pages"),
        ('w', "whiteboard", "whiteboards"),
    ];
    let counts: Vec<String> = kinds
        .iter()
        .filter_map(|(letter, one, many)| match unique.iter().filter(|n| n.starts_with(*letter)).count() {
            0 => None,
            1 => Some(format!("1 {one}")),
            n => Some(format!("{n} {many}")),
        })
        .collect();
    match counts.split_last() {
        None => "Looked through your dockn".into(),
        Some((last, [])) => format!("Read {last}"),
        Some((last, rest)) => format!("Read {} and {last}", rest.join(", ")),
    }
}

/// The names written as `[[t1]]` in a text, in order.
pub fn mentioned(text: &str) -> Vec<String> {
    let mut found = vec![];
    for piece in text.split("[[").skip(1) {
        let Some((name, _)) = piece.split_once("]]") else { continue };
        let mut chars = name.chars();
        let letter = chars.next().is_some_and(|c| "tnbwjd".contains(c));
        if letter && name.len() > 1 && name.len() < 7 && chars.all(|c| c.is_ascii_digit()) {
            found.push(name.to_string());
        }
    }
    found
}

/// How an item looks right now.
#[derive(Debug, Clone, Serialize)]
pub struct ItemView {
    pub kind: ItemKind,
    pub id: String,
    pub title: String,
    pub status: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub completed_at: Option<DateTime<Utc>>,
    pub notebook_id: Option<Uuid>,
    pub deleted: bool,
}

/// Looks up the items behind the names, or behind `only` some of them. Anything that is gone, or was never
/// this user's, comes back as deleted and without a title.
pub async fn lookup(pool: &PgPool, user_id: Uuid, refs: &Refs, only: Option<&[String]>) -> AppResult<BTreeMap<String, ItemView>> {
    let mut items: BTreeMap<String, ItemView> = refs
        .0
        .iter()
        .filter(|(name, r)| r.kind != ItemKind::Draft && only.map_or(true, |o| o.contains(name)))
        .map(|(name, r)| {
            let day = r.id.parse::<NaiveDate>().ok().filter(|_| r.kind == ItemKind::Day);
            let view = ItemView {
                kind: r.kind,
                id: r.id.clone(),
                title: day.map(|d| d.format("%A %-d %B").to_string()).unwrap_or_default(),
                status: None,
                due_date: None,
                completed_at: None,
                notebook_id: None,
                deleted: day.is_none(),
            };
            (name.clone(), view)
        })
        .collect();

    let ids: Vec<Uuid> = items.values().filter_map(|v| v.id.parse().ok()).collect();
    if ids.is_empty() {
        return Ok(items);
    }
    let rows = sqlx::query!(
        r#"
        SELECT id AS "id!", title AS "title!", status::TEXT AS "status?", due_date AS "due_date?", completed_at AS "completed_at?", NULL::UUID AS "notebook_id?"
        FROM tasks WHERE user_id = $1 AND id = ANY($2)
        UNION ALL SELECT id, title, NULL, NULL, NULL, notebook_id FROM notes WHERE user_id = $1 AND id = ANY($2)
        UNION ALL SELECT id, name, NULL, NULL, NULL, NULL FROM notebooks WHERE user_id = $1 AND id = ANY($2)
        UNION ALL SELECT id, title, NULL, NULL, NULL, NULL FROM whiteboards WHERE user_id = $1 AND id = ANY($2)
        "#,
        user_id,
        &ids
    )
    .fetch_all(pool)
    .await?;
    for row in rows {
        let id = row.id.to_string();
        for view in items.values_mut().filter(|v| v.id == id) {
            view.title = row.title.clone();
            view.status = row.status.clone();
            view.due_date = row.due_date;
            view.completed_at = row.completed_at;
            view.notebook_id = row.notebook_id;
            view.deleted = false;
        }
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{board, note, task, user};

    #[test]
    fn an_item_keeps_its_name() {
        let mut refs = Refs::default();
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        assert_eq!(refs.name(ItemKind::Task, a), "t1");
        assert_eq!(refs.name(ItemKind::Task, b), "t2");
        assert_eq!(refs.name(ItemKind::Task, a), "t1");
        assert_eq!(refs.name(ItemKind::Day, "2026-12-21"), "j1");
        assert_eq!(refs.uuid("t2", ItemKind::Task), Some(b));
        assert_eq!(refs.uuid("t2", ItemKind::Note), None);
        assert_eq!(refs.uuid("t9", ItemKind::Task), None);
        let back: Refs = serde_json::from_value(serde_json::to_value(&refs).unwrap()).unwrap();
        assert_eq!(back.uuid("t1", ItemKind::Task), Some(a));
    }

    #[test]
    fn the_label_counts_what_was_read() {
        let l = |names: &[&str]| read_label(&names.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(l(&["t1"]), "Read 1 task");
        assert_eq!(l(&["t1", "t2", "t1", "j1", "j2"]), "Read 2 tasks and 2 journal pages");
        assert_eq!(l(&["t1", "n1", "w1"]), "Read 1 task, 1 note and 1 whiteboard");
        assert_eq!(l(&[]), "Looked through your dockn");
    }

    #[test]
    fn names_are_found_in_text() {
        assert_eq!(mentioned("Do [[t1]] then [[n12]], not [[x]] or [t2] or [[t1"), ["t1", "n12"]);
    }

    #[sqlx::test]
    async fn lookup_shows_live_items_and_only_the_users_own(pool: PgPool) {
        let (me, other) = (user(&pool, "a@example.com").await, user(&pool, "b@example.com").await);
        let mut refs = Refs::default();
        let mine = task(&pool, me, "Ship it", "done").await;
        let gone = task(&pool, me, "Gone", "todo").await;
        let theirs = task(&pool, other, "Secret", "todo").await;
        for id in [mine, gone, theirs] {
            refs.name(ItemKind::Task, id);
        }
        refs.name(ItemKind::Note, note(&pool, me, "Home", "Boiler", "").await);
        refs.name(ItemKind::Board, board(&pool, me, "Plan").await);
        refs.name(ItemKind::Day, "2026-12-21");
        crate::test_util::run(&pool, "DELETE FROM tasks WHERE id = $1", gone).await;
        let items = lookup(&pool, me, &refs, None).await.unwrap();
        assert_eq!((items["t1"].title.as_str(), items["t1"].status.as_deref(), items["t1"].deleted), ("Ship it", Some("done"), false));
        for hidden in ["t2", "t3"] {
            assert!(items[hidden].deleted && items[hidden].title.is_empty(), "{hidden}");
        }
        assert_eq!(items["n1"].title, "Boiler");
        assert!(items["n1"].notebook_id.is_some());
        assert!(items["t1"].completed_at.is_some() && items["n1"].completed_at.is_none());
        assert_eq!(items["w1"].title, "Plan");
        assert_eq!(items["j1"].title, "Monday 21 December");
        assert_eq!(lookup(&pool, me, &refs, Some(&["t1".to_string()])).await.unwrap().len(), 1);
    }
}
