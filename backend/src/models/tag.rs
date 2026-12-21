use chrono::DateTime;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use validator::Validate;

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Tag {
    pub id: Uuid,
    pub user_id: Uuid,
    pub name: String,
    pub color: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, Validate)]
pub struct CreateTagDto {
    #[validate(length(min = 1, max = 50))]
    pub name: String,
    #[validate(length(min = 4, max = 9))]
    pub color: Option<String>,
}

#[derive(Debug, Deserialize, Validate)]
pub struct UpdateTagDto {
    #[validate(length(min = 1, max = 50))]
    pub name: Option<String>,
    #[validate(length(min = 4, max = 9))]
    pub color: Option<String>,
}

/// Tag colours are palette keys, drawn from the design tokens (--tag-<key>).
pub const TAG_COLORS: &[&str] = &["blue", "amber", "rose", "green", "violet", "slate"];

pub fn check_tag_color(color: &str) -> Result<(), crate::error::AppError> {
    if TAG_COLORS.contains(&color) {
        Ok(())
    } else {
        Err(crate::error::AppError::BadRequest("Pick one of the tag colours.".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_palette_keys() {
        assert!(check_tag_color("amber").is_ok());
        assert!(matches!(check_tag_color("#6366f1"), Err(crate::error::AppError::BadRequest(ref m)) if m == "Pick one of the tag colours."));
    }
}
