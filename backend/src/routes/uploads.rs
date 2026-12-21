use std::sync::Arc;

use axum::{
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    services::{activity_service, images, storage::object_key},
    AppState,
};

pub const MAX_UPLOAD_BYTES: usize = 15 * 1024 * 1024;

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/", post(upload))
        .route("/:id", get(read_upload).delete(delete_upload))
        .layer(DefaultBodyLimit::max(MAX_UPLOAD_BYTES + 64 * 1024))
}

#[derive(Debug, Serialize)]
struct UploadResponse {
    id: Uuid,
    width: i32,
    height: i32,
}

async fn upload(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    mut form: Multipart,
) -> AppResult<(StatusCode, Json<UploadResponse>)> {
    let mut file: Option<Vec<u8>> = None;
    let mut kind = String::from("journal");
    while let Some(field) = form.next_field().await.map_err(|e| AppError::BadRequest(e.body_text()))? {
        match field.name() {
            Some("file") => {
                let bytes = field.bytes().await.map_err(|_| AppError::BadRequest("That photo is over 15 MB.".into()))?;
                if bytes.len() > MAX_UPLOAD_BYTES {
                    return Err(AppError::BadRequest("That photo is over 15 MB.".into()));
                }
                file = Some(bytes.to_vec());
            }
            Some("kind") => kind = field.text().await.unwrap_or_default(),
            _ => {}
        }
    }
    let bytes = file.ok_or_else(|| AppError::BadRequest("Choose a photo to upload.".into()))?;
    if kind != "journal" && kind != "cover" {
        return Err(AppError::BadRequest("Unknown upload kind".into()));
    }
    if kind == "cover" {
        let is_pro = sqlx::query_scalar!("SELECT is_pro FROM users WHERE id = $1", auth.user_id)
            .fetch_one(&state.pool)
            .await?;
        if !is_pro {
            return Err(AppError::Forbidden("Your own covers come with Pro.".into()));
        }
    }

    let processed = tokio::task::spawn_blocking(move || images::process(&bytes))
        .await
        .map_err(|e| AppError::Internal(anyhow::anyhow!("image task: {e}")))??;

    let id = Uuid::new_v4();
    let full_len = processed.full.len() as i32;
    state.storage.put(&object_key(auth.user_id, id, "full"), processed.full, "image/jpeg").await?;
    state.storage.put(&object_key(auth.user_id, id, "thumb"), processed.thumb, "image/jpeg").await?;

    let (width, height) = (processed.width as i32, processed.height as i32);
    sqlx::query!(
        "INSERT INTO uploads (id, user_id, kind, content_type, width, height, bytes) VALUES ($1, $2, $3, 'image/jpeg', $4, $5, $6)",
        id,
        auth.user_id,
        kind,
        width,
        height,
        full_len
    )
    .execute(&state.pool)
    .await?;

    let _ = activity_service::write_activity(
        &state.pool,
        auth.user_id,
        if kind == "cover" { "cover_changed" } else { "photo_added" },
        Some(id),
        "upload",
        if kind == "cover" { "Added a cover photo" } else { "Added a photo" },
    )
    .await;

    Ok((StatusCode::CREATED, Json(UploadResponse { id, width, height })))
}

#[derive(Debug, Deserialize)]
struct SizeQuery {
    size: Option<String>,
}

async fn owned(state: &AppState, user_id: Uuid, id: Uuid) -> AppResult<()> {
    sqlx::query_scalar!("SELECT id FROM uploads WHERE id = $1 AND user_id = $2", id, user_id)
        .fetch_optional(&state.pool)
        .await?
        .map(|_| ())
        .ok_or(AppError::NotFound)
}

async fn read_upload(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
    Query(q): Query<SizeQuery>,
) -> AppResult<Response> {
    owned(&state, auth.user_id, id).await?;
    let size = if q.size.as_deref() == Some("thumb") { "thumb" } else { "full" };
    let key = object_key(auth.user_id, id, size);
    if let Some(url) = state.storage.presigned_get(&key) {
        let mut res = Redirect::to(&url).into_response();
        res.headers_mut().insert(header::CACHE_CONTROL, "private, max-age=240".parse().expect("static header"));
        return Ok(res);
    }
    let bytes = state.storage.read_local(&key).await?;
    Ok(([(header::CONTENT_TYPE, "image/jpeg"), (header::CACHE_CONTROL, "private, max-age=3600")], bytes).into_response())
}

async fn delete_upload(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    owned(&state, auth.user_id, id).await?;
    state.storage.delete(&object_key(auth.user_id, id, "full")).await?;
    state.storage.delete(&object_key(auth.user_id, id, "thumb")).await?;
    sqlx::query!("DELETE FROM uploads WHERE id = $1 AND user_id = $2", id, auth.user_id)
        .execute(&state.pool)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
