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
