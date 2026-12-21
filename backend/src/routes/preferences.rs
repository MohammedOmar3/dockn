use std::sync::Arc;

use axum::{extract::State, routing::put, Json, Router};
use serde::Deserialize;
use serde_json::Value;

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    models::user::{User, UserResponse},
    themes, AppState,
};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/", put(update_preferences))
}

#[derive(Debug, Deserialize)]
struct PreferencesDto {
    theme: Option<String>,
    mode: Option<String>,
    /// Absent leaves the cover alone; `null` goes back to matching the theme.
    #[serde(default)]
    cover: Option<Value>,
}

async fn update_preferences(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Json(body): Json<PreferencesDto>,
) -> AppResult<Json<UserResponse>> {
    let is_pro = sqlx::query_scalar!("SELECT is_pro FROM users WHERE id = $1 AND is_active = TRUE", auth.user_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::Unauthorized)?;

    if let Some(theme) = &body.theme {
        themes::check_theme(theme, is_pro)?;
    }
    if let Some(mode) = &body.mode {
        if !matches!(mode.as_str(), "light" | "dark" | "system") {
            return Err(AppError::BadRequest("Unknown mode".into()));
        }
    }
    let (set_cover, cover) = match &body.cover {
        None => (false, None),
        Some(Value::Null) => (true, None),
        Some(Value::String(c)) => {
            themes::check_cover(c, is_pro)?;
            (true, Some(c.clone()))
        }
        Some(_) => return Err(AppError::BadRequest("Unknown cover".into())),
    };

    let user = sqlx::query_as!(
        User,
        r#"
        UPDATE users
        SET theme = COALESCE($1, theme),
            mode  = COALESCE($2, mode),
            cover = CASE WHEN $3 THEN $4 ELSE cover END
        WHERE id = $5 AND is_active = TRUE
        RETURNING *
        "#,
        body.theme,
        body.mode,
        set_cover,
        cover,
        auth.user_id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or(AppError::Unauthorized)?;

    Ok(Json(user.into()))
}
