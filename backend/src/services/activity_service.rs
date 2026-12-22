use crate::error::AppResult;
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

pub async fn write_activity<'e>(
    db: impl PgExecutor<'e>,
    user_id: Uuid,
    activity_type: &str,
    entity_id: Option<Uuid>,
    entity_type: &str,
    description: &str,
) -> AppResult<()> {
    sqlx::query!(
        r#"
        INSERT INTO activities (user_id, activity_type, entity_id, entity_type, description)
        VALUES ($1, $2, $3, $4, $5)
        "#,
        user_id,
        activity_type,
        entity_id,
        entity_type,
        description
    )
    .execute(db)
    .await?;
    Ok(())
}

/// Like `write_activity`, but skips the row when the same kind of activity for the same entity
/// was written in the last `window_minutes` (autosave would otherwise flood the feed).
/// Returns whether a row was written.
pub async fn write_activity_throttled(
    pool: &PgPool,
    user_id: Uuid,
    activity_type: &str,
    entity_id: Uuid,
    entity_type: &str,
    description: &str,
    window_minutes: i32,
) -> AppResult<bool> {
    let result = sqlx::query!(
        r#"
        INSERT INTO activities (user_id, activity_type, entity_id, entity_type, description)
        SELECT $1, $2, $3, $4, $5
        WHERE NOT EXISTS (
            SELECT 1 FROM activities
            WHERE user_id = $1 AND activity_type = $2 AND entity_id = $3
              AND timestamp > NOW() - make_interval(mins => $6)
        )
        "#,
        user_id,
        activity_type,
        entity_id,
        entity_type,
        description,
        window_minutes
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected() == 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn user(pool: &PgPool) -> Uuid {
        sqlx::query_scalar!(
            "INSERT INTO users (first_name, last_name, email, password_hash) VALUES ('T', 'U', 't@example.com', 'x') RETURNING id"
        )
        .fetch_one(pool)
        .await
        .unwrap()
    }

    #[sqlx::test]
    async fn throttle_skips_recent_duplicate(pool: PgPool) {
        let uid = user(&pool).await;
        let board = Uuid::new_v4();
        let other = Uuid::new_v4();
        assert!(write_activity_throttled(&pool, uid, "whiteboard_updated", board, "whiteboard", "Edited", 30).await.unwrap());
        assert!(!write_activity_throttled(&pool, uid, "whiteboard_updated", board, "whiteboard", "Edited", 30).await.unwrap());
        assert!(write_activity_throttled(&pool, uid, "whiteboard_updated", other, "whiteboard", "Edited", 30).await.unwrap());
        let n = sqlx::query_scalar!("SELECT COUNT(*) FROM activities WHERE user_id = $1", uid)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(n, Some(2));
    }
}
