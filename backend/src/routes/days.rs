use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, AppResult},
    middleware::auth::AuthUser,
    models::{activity::Activity, daily_log::DailyLog},
    AppState,
};

/// The UTC instants that bound one local day in `tz` (an IANA name such as "Europe/London").
pub fn day_bounds(date: NaiveDate, tz: &str) -> Result<(DateTime<Utc>, DateTime<Utc>), AppError> {
    let zone: chrono_tz::Tz = tz.parse().map_err(|_| AppError::BadRequest("Unknown timezone".into()))?;
    let midnight = |d: NaiveDate| -> Result<DateTime<Utc>, AppError> {
        use chrono::TimeZone;
        zone.from_local_datetime(&d.and_hms_opt(0, 0, 0).expect("midnight exists"))
            .earliest()
            .map(|t| t.with_timezone(&Utc))
            .ok_or_else(|| AppError::BadRequest("That date doesn't exist in your timezone".into()))
    };
    let next = date.succ_opt().ok_or_else(|| AppError::BadRequest("Date out of range".into()))?;
    Ok((midnight(date)?, midnight(next)?))
}

use crate::models::task::{Task, TaskPriority, TaskStatus};
use crate::routes::tasks::{load_tags, TaskWithTags};

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/:date", get(get_day))
}

#[derive(Debug, Deserialize)]
struct DayQuery {
    tz: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DayResponse {
    pub date: NaiveDate,
    pub log: Option<DailyLog>,
    pub plan: Vec<TaskWithTags>,
    pub leftovers: Vec<TaskWithTags>,
    pub activity: Vec<Activity>,
}

async fn with_tags(pool: &sqlx::PgPool, tasks: Vec<Task>) -> AppResult<Vec<TaskWithTags>> {
    let mut out = Vec::with_capacity(tasks.len());
    for task in tasks {
        let tags = load_tags(pool, task.id).await?;
        out.push(TaskWithTags { task, tags });
    }
    Ok(out)
}

/// Everything the day page needs in one call: the journal, the day's tasks,
/// unfinished tasks from earlier days, and what happened that day.
async fn get_day(
    State(state): State<Arc<AppState>>,
    auth: AuthUser,
    Path(date): Path<NaiveDate>,
    Query(q): Query<DayQuery>,
) -> AppResult<Json<DayResponse>> {
    let (start, end) = day_bounds(date, q.tz.as_deref().unwrap_or("UTC"))?;

    let log = sqlx::query_as!(
        DailyLog,
        "SELECT * FROM daily_logs WHERE user_id = $1 AND log_date = $2",
        auth.user_id,
        date
    )
    .fetch_optional(&state.pool)
    .await?;

    let plan = sqlx::query_as!(
        Task,
        r#"
        SELECT id, user_id, title, description,
               status AS "status: TaskStatus",
               priority AS "priority: TaskPriority",
               due_date, created_at, updated_at
        FROM tasks
        WHERE user_id = $1 AND due_date = $2 AND status <> 'cancelled'
        ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                 created_at
        "#,
        auth.user_id,
        date
    )
    .fetch_all(&state.pool)
    .await?;

    let leftovers = sqlx::query_as!(
        Task,
        r#"
        SELECT id, user_id, title, description,
               status AS "status: TaskStatus",
               priority AS "priority: TaskPriority",
               due_date, created_at, updated_at
        FROM tasks
        WHERE user_id = $1 AND due_date < $2 AND status NOT IN ('done', 'cancelled')
        ORDER BY due_date DESC, created_at
        LIMIT 20
        "#,
        auth.user_id,
        date
    )
    .fetch_all(&state.pool)
    .await?;

    let activity = sqlx::query_as!(
        Activity,
        r#"
        SELECT id, user_id, activity_type, entity_id, entity_type, description, timestamp
        FROM activities
        WHERE user_id = $1 AND timestamp >= $2 AND timestamp < $3
        ORDER BY timestamp
        "#,
        auth.user_id,
        start,
        end
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(DayResponse {
        date,
        log,
        plan: with_tags(&state.pool, plan).await?,
        leftovers: with_tags(&state.pool, leftovers).await?,
        activity,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn bounds_use_tz() {
        let (s, e) = day_bounds(d("2026-12-21"), "Asia/Tokyo").unwrap();
        assert_eq!(s, Utc.with_ymd_and_hms(2026, 12, 20, 15, 0, 0).unwrap());
        assert_eq!(e, Utc.with_ymd_and_hms(2026, 12, 21, 15, 0, 0).unwrap());
        let (s, e) = day_bounds(d("2026-12-21"), "Europe/London").unwrap();
        assert_eq!(s, Utc.with_ymd_and_hms(2026, 12, 21, 0, 0, 0).unwrap());
        assert_eq!(e, Utc.with_ymd_and_hms(2026, 12, 22, 0, 0, 0).unwrap());
        assert!(matches!(day_bounds(d("2026-12-21"), "Bad/Zone"), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn bounds_handle_dst_change_days() {
        // Clocks go forward in London on 29 March 2026: that day is 23 hours long.
        let (s, e) = day_bounds(d("2026-03-29"), "Europe/London").unwrap();
        assert_eq!((e - s).num_hours(), 23);
    }
}
