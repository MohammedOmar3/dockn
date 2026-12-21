//! Where photo bytes live: an S3-compatible bucket in production (Railway), a local folder in development.

use std::{path::PathBuf, time::Duration};

use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};

use crate::error::{AppError, AppResult};

pub const PRESIGN_TTL: Duration = Duration::from_secs(300);

pub enum Storage {
    S3 { bucket: Bucket, creds: Credentials, http: reqwest::Client },
    Local { dir: PathBuf },
}

fn internal(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(anyhow::anyhow!("storage: {e}"))
}

impl Storage {
    /// S3 when all BUCKET_* variables are set; otherwise a local folder (UPLOAD_DIR, default ./uploads).
    pub fn from_env() -> anyhow::Result<Self> {
        let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        match (var("BUCKET_ENDPOINT"), var("BUCKET_NAME"), var("BUCKET_ACCESS_KEY_ID"), var("BUCKET_SECRET_ACCESS_KEY")) {
            (Some(endpoint), Some(name), Some(key), Some(secret)) => {
                let region = var("BUCKET_REGION").unwrap_or_else(|| "auto".into());
                let style = match var("BUCKET_URL_STYLE").as_deref() {
                    Some("path") => UrlStyle::Path,
                    _ => UrlStyle::VirtualHost,
                };
                let bucket = Bucket::new(endpoint.parse()?, style, name, region)?;
                Ok(Storage::S3 { bucket, creds: Credentials::new(key, secret), http: reqwest::Client::new() })
            }
            _ => {
                let dir = PathBuf::from(var("UPLOAD_DIR").unwrap_or_else(|| "./uploads".into()));
                std::fs::create_dir_all(&dir)?;
                Ok(Storage::Local { dir })
            }
        }
    }

    pub fn is_remote(&self) -> bool {
        matches!(self, Storage::S3 { .. })
    }

    pub async fn put(&self, key: &str, bytes: Vec<u8>, content_type: &str) -> AppResult<()> {
        match self {
            Storage::S3 { bucket, creds, http } => {
                let url = bucket.put_object(Some(creds), key).sign(PRESIGN_TTL);
                let res = http
                    .put(url)
                    .header(reqwest::header::CONTENT_TYPE, content_type)
                    .body(bytes)
                    .send()
                    .await
                    .map_err(internal)?;
                if !res.status().is_success() {
                    return Err(internal(format!("PUT {key} returned {}", res.status())));
                }
                Ok(())
            }
            Storage::Local { dir } => {
                let path = dir.join(key);
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent).await.map_err(internal)?;
                }
                tokio::fs::write(path, bytes).await.map_err(internal)
            }
        }
    }

    /// A short-lived URL for reading the object (S3 only).
    pub fn presigned_get(&self, key: &str) -> Option<String> {
        match self {
            Storage::S3 { bucket, creds, .. } => Some(bucket.get_object(Some(creds), key).sign(PRESIGN_TTL).to_string()),
            Storage::Local { .. } => None,
        }
    }

    pub async fn read_local(&self, key: &str) -> AppResult<Vec<u8>> {
        match self {
            Storage::Local { dir } => tokio::fs::read(dir.join(key)).await.map_err(|_| AppError::NotFound),
            Storage::S3 { .. } => Err(internal("read_local on S3 storage")),
        }
    }

    pub async fn delete(&self, key: &str) -> AppResult<()> {
        match self {
            Storage::S3 { bucket, creds, http } => {
                let url = bucket.delete_object(Some(creds), key).sign(PRESIGN_TTL);
                http.delete(url).send().await.map_err(internal)?;
                Ok(())
            }
            Storage::Local { dir } => {
                let _ = tokio::fs::remove_file(dir.join(key)).await;
                Ok(())
            }
        }
    }
}

pub fn object_key(user_id: uuid::Uuid, upload_id: uuid::Uuid, size: &str) -> String {
    format!("users/{user_id}/uploads/{upload_id}/{size}.jpg")
}
