//! Turns the AI's Markdown into what the note editor stores, and stored notes and journals into plain text.
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use pulldown_cmark::{Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde_json::{json, Map, Value};

use crate::models::note::empty_note_content;

/// Deeper lists and quotes are flattened: JSON nested past 128 levels can't be read back.
const MAX_DEPTH: usize = 24;

struct Node {
    kind: &'static str,
    attrs: Option<Value>,
    content: Vec<Value>,
    /// A paragraph the Markdown only implied, as in a tight list. The next block closes it.
    implied: bool,
}

impl Node {
    fn new(kind: &'static str) -> Self {
        Node { kind, attrs: None, content: vec![], implied: false }
    }

    fn holds_text(&self) -> bool {
        matches!(self.kind, "paragraph" | "heading" | "codeBlock")
    }

    fn into_value(mut self) -> Value {
        // The editor's list items must start with a paragraph.
        if self.kind == "listItem" && self.content.first().map(|c| &c["type"] != "paragraph").unwrap_or(true) {
            self.content.insert(0, json!({ "type": "paragraph" }));
        }
        let mut out = Map::new();
        out.insert("type".into(), self.kind.into());
        if let Some(attrs) = self.attrs {
            out.insert("attrs".into(), attrs);
        }
        if !self.content.is_empty() {
            out.insert("content".into(), self.content.into());
        }
        Value::Object(out)
    }
}

struct Builder {
    stack: Vec<Node>,
    marks: Vec<Value>,
    /// For every open list, item and quote: whether it was left out for being too deep.
    skipped: Vec<bool>,
}

impl Builder {
    fn top(&mut self) -> &mut Node {
        self.stack.last_mut().expect("the document is always open")
    }

    fn close(&mut self) {
        let node = self.stack.pop().expect("a block is open").into_value();
        self.top().content.push(node);
    }

    fn close_implied(&mut self) {
        if self.top().implied {
            self.close();
        }
    }

    fn open(&mut self, node: Node) {
        self.close_implied();
        self.stack.push(node);
    }

    /// Lists take their items with them, so a list needs room for both.
    fn open_container(&mut self, node: Node, skip: bool) {
        self.close_implied();
        self.skipped.push(skip);
        if !skip {
            self.stack.push(node);
        }
    }

    fn close_container(&mut self) {
        self.close_implied();
        if self.skipped.pop() == Some(false) {
            self.close();
        }
    }

    fn inline(&mut self, value: Value) {
        if !self.top().holds_text() {
            self.stack.push(Node { implied: true, ..Node::new("paragraph") });
        }
        self.top().content.push(value);
    }

    fn text(&mut self, text: &str, code: bool) {
        if text.is_empty() {
            return;
        }
        let marks = match (code, self.top().kind) {
            (_, "codeBlock") => vec![],
            // The editor allows no other mark on inline code.
            (true, _) => vec![json!({ "type": "code" })],
            _ => self.marks.clone(),
        };
        // Joins neighbours, which the parser splits at every special character.
        if let Some(last) = self.top().content.last_mut() {
            let same = last["type"] == "text" && last.get("marks").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) == marks.as_slice();
            if same {
                let joined = format!("{}{text}", last["text"].as_str().unwrap_or_default());
                last["text"] = joined.into();
                return;
            }
        }
        self.inline(if marks.is_empty() { json!({ "type": "text", "text": text }) } else { json!({ "type": "text", "text": text, "marks": marks }) });
    }
}

fn level(l: HeadingLevel) -> u8 {
    match l {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        _ => 3,
    }
}

pub fn markdown_to_doc(md: &str) -> Value {
    // Postgres refuses NUL in JSON.
    let md = md.replace('\0', "");
    let mut b = Builder { stack: vec![Node::new("doc")], marks: vec![], skipped: vec![] };
    let mut links: Vec<bool> = vec![];

    for event in Parser::new_ext(&md, Options::ENABLE_STRIKETHROUGH) {
        match event {
            Event::Start(tag) => match tag {
                Tag::Paragraph => b.open(Node::new("paragraph")),
                Tag::Heading { level: l, .. } => b.open(Node { attrs: Some(json!({ "level": level(l) })), ..Node::new("heading") }),
                Tag::CodeBlock(_) => b.open(Node::new("codeBlock")),
                Tag::HtmlBlock => b.open(Node::new("paragraph")),
                Tag::BlockQuote(_) => {
                    let deep = b.stack.len() >= MAX_DEPTH;
                    b.open_container(Node::new("blockquote"), deep);
                }
                Tag::List(first) => {
                    let deep = b.stack.len() + 1 >= MAX_DEPTH;
                    let node = match first {
                        Some(n) => Node { attrs: Some(json!({ "start": n })), ..Node::new("orderedList") },
                        None => Node::new("bulletList"),
                    };
                    b.open_container(node, deep);
                }
                Tag::Item => {
                    let list_skipped = b.skipped.last().copied().unwrap_or(false);
                    b.open_container(Node::new("listItem"), list_skipped);
                }
                Tag::Emphasis => b.marks.push(json!({ "type": "italic" })),
                Tag::Strong => b.marks.push(json!({ "type": "bold" })),
                Tag::Strikethrough => b.marks.push(json!({ "type": "strike" })),
                Tag::Link { dest_url, .. } => {
                    let safe = ["https://", "http://", "mailto:"].iter().any(|p| dest_url.to_ascii_lowercase().starts_with(p));
                    links.push(safe);
                    if safe {
                        b.marks.push(json!({ "type": "link", "attrs": { "href": &*dest_url } }));
                    }
                }
                // An image keeps only its description.
                _ => {}
            },
            Event::End(tag) => match tag {
                TagEnd::Paragraph | TagEnd::Heading(_) | TagEnd::HtmlBlock => b.close(),
                TagEnd::CodeBlock => {
                    if let Some(last) = b.top().content.last_mut() {
                        let trimmed = last["text"].as_str().unwrap_or_default().trim_end_matches('\n').to_string();
                        last["text"] = trimmed.into();
                    }
                    b.top().content.retain(|t| t["text"] != "");
                    b.close();
                }
                TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::Item => b.close_container(),
                TagEnd::Emphasis | TagEnd::Strong | TagEnd::Strikethrough => {
                    b.marks.pop();
                }
                TagEnd::Link => {
                    if links.pop() == Some(true) {
                        b.marks.pop();
                    }
                }
                _ => {}
            },
            Event::Text(t) | Event::Html(t) | Event::InlineHtml(t) => b.text(&t, false),
            Event::Code(t) => b.text(&t, true),
            Event::SoftBreak => b.text(" ", false),
            Event::HardBreak => b.inline(json!({ "type": "hardBreak" })),
            Event::Rule => {
                b.close_implied();
                b.top().content.push(json!({ "type": "horizontalRule" }));
            }
            _ => {}
        }
    }
    b.close_implied();
    let doc = b.stack.pop().expect("the document is always open");
    if doc.content.is_empty() {
        return empty_note_content();
    }
    doc.into_value()
}

/// A stored note as plain text, one block a line.
pub fn doc_to_text(doc: &Value) -> String {
    let mut lines = vec![];
    collect(doc, 0, &mut lines);
    lines.join("\n").trim().to_string()
}

fn children(node: &Value) -> &[Value] {
    node["content"].as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn inline_text(node: &Value) -> String {
    children(node)
        .iter()
        .map(|c| match c["type"].as_str() {
            Some("hardBreak") => "\n".to_string(),
            _ => c["text"].as_str().unwrap_or_default().to_string(),
        })
        .collect()
}

fn collect(node: &Value, indent: usize, lines: &mut Vec<String>) {
    for child in children(node) {
        match child["type"].as_str().unwrap_or_default() {
            "paragraph" | "heading" | "codeBlock" => {
                let text = inline_text(child);
                if !text.trim().is_empty() {
                    lines.push(text);
                }
            }
            "listItem" | "taskItem" => {
                let mut inner = vec![];
                collect(child, indent + 1, &mut inner);
                let mark = match child["attrs"]["checked"].as_bool() {
                    Some(true) => "- [x] ",
                    Some(false) => "- [ ] ",
                    None => "- ",
                };
                for (i, line) in inner.into_iter().enumerate() {
                    let nested = line.trim_start().starts_with("- ");
                    lines.push(match (i, nested) {
                        (0, _) => format!("{}{mark}{line}", "  ".repeat(indent)),
                        (_, true) => line,
                        _ => format!("{}  {line}", "  ".repeat(indent)),
                    });
                }
            }
            _ => collect(child, indent, lines),
        }
    }
}

/// A stored journal page as plain text. Entries carry their local time.
pub fn journal_to_text(content: &Value, tz: Tz) -> String {
    if let Some(plain) = content.as_str() {
        return plain.trim().to_string();
    }
    let Some(entries) = content["entries"].as_array() else {
        return doc_to_text(content);
    };
    let mut lines = vec![];
    for entry in entries {
        let text = match entry["type"].as_str() {
            Some("photo") => match entry["caption"].as_str().map(str::trim).filter(|c| !c.is_empty()) {
                Some(caption) => format!("Photo: {caption}"),
                None => "Photo".to_string(),
            },
            _ => doc_to_text(&entry["doc"]),
        };
        if text.is_empty() {
            continue;
        }
        match entry["at"].as_str().and_then(|at| at.parse::<DateTime<Utc>>().ok()) {
            Some(at) => lines.push(format!("{} {text}", at.with_timezone(&tz).format("%H:%M"))),
            None => lines.push(text),
        }
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn types(doc: &Value) -> Vec<&str> {
        doc["content"].as_array().unwrap().iter().map(|n| n["type"].as_str().unwrap()).collect()
    }

    #[test]
    fn blocks_become_editor_nodes() {
        let doc = markdown_to_doc("# Week\n\n##### Deep\n\nSome *soft* and **bold** and `code`.\n\n> Quote\n\n```rust\nlet a = 1;\n```\n\n---\n");
        assert_eq!(types(&doc), ["heading", "heading", "paragraph", "blockquote", "codeBlock", "horizontalRule"]);
        assert_eq!(doc["content"][0]["attrs"]["level"], 1);
        assert_eq!(doc["content"][1]["attrs"]["level"], 3);
        let inline = doc["content"][2]["content"].as_array().unwrap();
        assert_eq!(inline[1], json!({ "type": "text", "text": "soft", "marks": [{ "type": "italic" }] }));
        assert_eq!(inline[3]["marks"][0]["type"], "bold");
        assert_eq!(inline[5]["marks"], json!([{ "type": "code" }]));
        assert_eq!(doc["content"][4]["content"], json!([{ "type": "text", "text": "let a = 1;" }]));
    }

    #[test]
    fn list_items_always_start_with_a_paragraph() {
        let doc = markdown_to_doc("- one\n  - two\n- # three\n-\n\n1. first\n");
        assert_eq!(types(&doc), ["bulletList", "orderedList"]);
        let items = doc["content"][0]["content"].as_array().unwrap();
        assert_eq!(items.len(), 3);
        for item in items {
            assert_eq!(item["type"], "listItem");
            assert_eq!(item["content"][0]["type"], "paragraph", "{item}");
        }
        assert_eq!(items[0]["content"][1]["type"], "bulletList");
    }

    #[test]
    fn nothing_written_is_an_empty_note() {
        assert_eq!(markdown_to_doc(""), empty_note_content());
        assert_eq!(markdown_to_doc("  \n\n"), empty_note_content());
    }

    #[test]
    fn unsafe_links_images_and_html_become_plain_text() {
        let doc = markdown_to_doc("[bad](javascript:alert(1)) [good](https://example.org) ![cat](https://evil.example/x.png) <b>hi</b>\u{0}");
        let raw = doc.to_string();
        assert!(!raw.contains("javascript:") && !raw.contains("evil.example") && !raw.contains("\\u0000"), "{raw}");
        assert!(raw.contains("https://example.org") && raw.contains("bad") && raw.contains("cat"));
        assert_eq!(types(&doc), ["paragraph"]);
    }

    #[test]
    fn very_deep_nesting_can_still_be_read_back() {
        for md in [">".repeat(400) + " x", (0..200).map(|i| format!("{}- x\n", "  ".repeat(i))).collect::<String>()] {
            let raw = markdown_to_doc(&md).to_string();
            assert!(serde_json::from_str::<Value>(&raw).is_ok());
        }
    }

    #[test]
    fn a_note_reads_as_lines() {
        let doc = markdown_to_doc("# Trip\n\nLake first  \nthen city\n\n- tent\n- stove\n  - gas");
        assert_eq!(doc_to_text(&doc), "Trip\nLake first\nthen city\n- tent\n- stove\n  - gas");
        assert_eq!(doc_to_text(&json!({})), "");
    }

    #[test]
    fn every_journal_format_reads_as_text() {
        let tz = chrono_tz::Asia::Dubai;
        assert_eq!(journal_to_text(&json!("Slept well\nRan"), tz), "Slept well\nRan");
        assert_eq!(journal_to_text(&markdown_to_doc("Old page"), tz), "Old page");
        let v2 = json!({ "v": 2, "entries": [
            { "id": "a", "at": "2026-12-21T05:30:00.000Z", "type": "text", "doc": markdown_to_doc("Fixed login") },
            { "id": "b", "at": "2026-12-21T09:00:00.000Z", "type": "photo", "uploadId": "u", "caption": "The lake" }
        ] });
        assert_eq!(journal_to_text(&v2, tz), "09:30 Fixed login\n13:00 Photo: The lake");
        assert_eq!(journal_to_text(&Value::Null, tz), "");
    }
}
