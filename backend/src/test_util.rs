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
