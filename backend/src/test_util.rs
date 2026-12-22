//! Rows that most database tests need.
use sqlx::PgPool;
use uuid::Uuid;

pub async fn user(pool: &PgPool, email: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO users (first_name, last_name, email, password_hash) VALUES ('T', 'U', $1, 'x') RETURNING id")
        .bind(email)
        .fetch_one(pool)
        .await
        .unwrap()
}

pub async fn task(pool: &PgPool, user: Uuid, title: &str, status: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO tasks (user_id, title, status) VALUES ($1, $2, $3::task_status) RETURNING id")
        .bind(user)
        .bind(title)
        .bind(status)
        .fetch_one(pool)
        .await
        .unwrap()
}

pub async fn note(pool: &PgPool, user: Uuid, notebook: &str, title: &str, text: &str) -> Uuid {
    let book: Uuid = sqlx::query_scalar("INSERT INTO notebooks (user_id, name) VALUES ($1, $2) RETURNING id")
        .bind(user)
        .bind(notebook)
        .fetch_one(pool)
        .await
        .unwrap();
    sqlx::query_scalar("INSERT INTO notes (user_id, notebook_id, title, content) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(user)
        .bind(book)
        .bind(title)
        .bind(crate::services::rich_text::markdown_to_doc(text))
        .fetch_one(pool)
        .await
        .unwrap()
}

pub async fn journal(pool: &PgPool, user: Uuid, date: &str, text: &str) {
    sqlx::query("INSERT INTO daily_logs (user_id, log_date, content) VALUES ($1, $2::DATE, $3)")
        .bind(user)
        .bind(date)
        .bind(crate::services::rich_text::markdown_to_doc(text))
        .execute(pool)
        .await
        .unwrap();
}

pub async fn board(pool: &PgPool, user: Uuid, title: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO whiteboards (user_id, title) VALUES ($1, $2) RETURNING id").bind(user).bind(title).fetch_one(pool).await.unwrap()
}

/// Runs a statement with one id in it.
pub async fn run(pool: &PgPool, sql: &str, id: Uuid) {
    sqlx::query(sql).bind(id).execute(pool).await.unwrap();
}

/// The whole application with a scripted OpenRouter behind it.
pub struct App {
    router: axum::Router,
    pub fake: crate::services::ai::fake::Fake,
}

impl App {
    pub async fn new(pool: &PgPool, replies: Vec<crate::services::ai::fake::Reply>) -> App {
        use crate::services::{ai, storage::Storage};
        static SECRET: std::sync::Once = std::sync::Once::new();
        SECRET.call_once(|| {
            if std::env::var("JWT_SECRET").is_err() {
                std::env::set_var("JWT_SECRET", "a secret for tests");
            }
        });
        let fake = ai::fake::Fake::start(replies).await;
        let config = crate::config::Config {
            database_url: String::new(),
            jwt_secret: String::new(),
            refresh_token_secret: String::new(),
            frontend_url: "http://localhost:3000".into(),
            port: 0,
            is_production: false,
            openrouter_api_key: Some("key".into()),
            openrouter_base_url: fake.url.clone(),
        };
        let state = crate::AppState {
            pool: pool.clone(),
            ai: ai::run::AiState::new(&config),
            config,
            storage: Storage::Local { dir: std::env::temp_dir() },
        };
        App { router: crate::app(std::sync::Arc::new(state)), fake }
    }

    pub async fn send(&self, who: Option<Uuid>, method: &str, path: &str, body: serde_json::Value) -> axum::response::Response {
        use tower::ServiceExt;
        let mut req = axum::http::Request::builder().method(method).uri(path).header("accept-encoding", "gzip");
        if let Some(id) = who {
            let token = crate::services::auth_service::issue_access_token(id, "a@example.com", &std::env::var("JWT_SECRET").unwrap()).unwrap();
            req = req.header("cookie", format!("access_token={token}"));
        }
        let req = match body {
            serde_json::Value::Null => req.body(axum::body::Body::empty()),
            body => req.header("content-type", "application/json").body(axum::body::Body::from(body.to_string())),
        };
        self.router.clone().oneshot(req.unwrap()).await.unwrap()
    }

    /// The status and the body, for everything that answers with plain JSON.
    pub async fn call(&self, who: Uuid, method: &str, path: &str, body: serde_json::Value) -> (u16, serde_json::Value) {
        let res = self.send(Some(who), method, path, body).await;
        let status = res.status().as_u16();
        (status, serde_json::from_str(&body_text(res).await).unwrap_or_default())
    }
}

pub async fn body_text(res: axum::response::Response) -> String {
    use futures_util::StreamExt;
    let zipped = res.headers().get("content-encoding").is_some();
    let mut bytes = vec![];
    let mut stream = res.into_body().into_data_stream();
    while let Some(chunk) = stream.next().await {
        bytes.extend(chunk.unwrap());
    }
    if zipped {
        let mut plain = String::new();
        std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&bytes[..]), &mut plain).unwrap();
        return plain;
    }
    String::from_utf8(bytes).unwrap()
}
