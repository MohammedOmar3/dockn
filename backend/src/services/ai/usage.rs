//! What each user's AI use costs, in millionths of a dollar, and the monthly cap on it.
use chrono::{DateTime, Datelike, Months, NaiveDate, Utc};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{error::AppResult, models::ai::AiModel};

/// One dollar a user a month.
pub const CAP_MICROS: i64 = 1_000_000;

/// Money set aside for one call. A call that never settles stays counted in full.
#[derive(Debug)]
pub struct Reservation {
    user_id: Uuid,
    month: NaiveDate,
    micros: i64,
}

/// The highest prices we accept, in dollars per million tokens (in, out). OpenRouter gets the same
/// numbers as `max_price`, so a reservation always covers the call.
pub fn max_price(model: AiModel) -> (f64, f64) {
    match model {
        AiModel::Fast => (0.125, 0.625),
        AiModel::Thorough => (2.5, 12.5),
    }
}

/// The most a call can cost: a token is at least two bytes of the request, rounded up.
pub fn max_cost(model: AiModel, body_bytes: usize, max_tokens: u32) -> i64 {
    let (input, output) = max_price(model);
    (body_bytes.div_ceil(2) as f64 * input + f64::from(max_tokens) * output).ceil() as i64
}

fn month_of(now: DateTime<Utc>) -> NaiveDate {
    now.date_naive().with_day(1).expect("every month has a first day")
}

pub fn resets_on(now: DateTime<Utc>) -> NaiveDate {
    month_of(now) + Months::new(1)
}

/// Sets money aside, or returns `None` when the call could pass the cap. One statement, so parallel
/// calls can't both take the last of it.
pub async fn reserve(pool: &PgPool, user_id: Uuid, micros: i64, now: DateTime<Utc>) -> AppResult<Option<Reservation>> {
    let month = month_of(now);
    let row = sqlx::query_scalar!(
        r#"
        INSERT INTO ai_usage (user_id, month, used_micros)
        SELECT $1, $2, $3 WHERE $3::BIGINT <= $4::BIGINT
        ON CONFLICT (user_id, month) DO UPDATE
        SET used_micros = ai_usage.used_micros + EXCLUDED.used_micros
        WHERE ai_usage.used_micros + EXCLUDED.used_micros <= $4::BIGINT
        RETURNING used_micros
        "#,
        user_id,
        month,
        micros,
        CAP_MICROS
    )
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|_| Reservation { user_id, month, micros }))
}

/// Replaces the reservation with the real cost. `None` means the cost is unknown: all of it counts.
pub async fn settle(pool: &PgPool, r: Reservation, actual_usd: Option<f64>) -> AppResult<()> {
    let Some(usd) = actual_usd else { return Ok(()) };
    // The small step down keeps 1300.0000000000002 from rounding up to 1301.
    let actual = (usd * 1e6 - 1e-6).ceil().max(0.0) as i64;
    sqlx::query!(
        "UPDATE ai_usage SET used_micros = GREATEST(0, used_micros + $3) WHERE user_id = $1 AND month = $2",
        r.user_id,
        r.month,
        actual - r.micros
    )
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn used_micros(pool: &PgPool, user_id: Uuid, now: DateTime<Utc>) -> AppResult<i64> {
    let used = sqlx::query_scalar!("SELECT used_micros FROM ai_usage WHERE user_id = $1 AND month = $2", user_id, month_of(now))
        .fetch_optional(pool)
        .await?;
    Ok(used.unwrap_or(0))
}

/// Rounded up, so the first message already shows.
pub fn percent(used_micros: i64) -> u8 {
    ((used_micros * 100 + CAP_MICROS - 1) / CAP_MICROS).clamp(0, 100) as u8
}

pub async fn percent_used(pool: &PgPool, user_id: Uuid, now: DateTime<Utc>) -> AppResult<u8> {
    Ok(percent(used_micros(pool, user_id, now).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::user;
    use chrono::TimeZone;
    use sqlx::PgPool;

    fn at(y: i32, m: u32, d: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(y, m, d, 23, 59, 59).unwrap()
    }

    async fn used(pool: &PgPool) -> i64 {
        sqlx::query_scalar("SELECT COALESCE(SUM(used_micros), 0)::BIGINT FROM ai_usage").fetch_one(pool).await.unwrap()
    }

    #[sqlx::test]
    async fn parallel_reservations_never_pass_the_cap(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let now = at(2026, 12, 22);
        let tries = (0..20).map(|_| {
            let pool = pool.clone();
            tokio::spawn(async move { reserve(&pool, uid, 100_000, now).await.unwrap().is_some() })
        });
        let mut granted = 0;
        for t in tries.collect::<Vec<_>>() {
            granted += t.await.unwrap() as i32;
        }
        assert_eq!(granted, 10);
        assert_eq!(used(&pool).await, CAP_MICROS);
    }

    #[sqlx::test]
    async fn settling_returns_the_difference(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let now = at(2026, 12, 22);
        let r = reserve(&pool, uid, 100_000, now).await.unwrap().unwrap();
        settle(&pool, r, Some(0.0013)).await.unwrap();
        assert_eq!(used(&pool).await, 1_300);
        assert_eq!(percent_used(&pool, uid, now).await.unwrap(), 1);
    }

    #[sqlx::test]
    async fn an_unknown_cost_keeps_the_reservation(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let r = reserve(&pool, uid, 100_000, at(2026, 12, 22)).await.unwrap().unwrap();
        settle(&pool, r, None).await.unwrap();
        assert_eq!(used(&pool).await, 100_000);
    }

    #[sqlx::test]
    async fn a_new_month_starts_at_zero_and_costs_stay_in_their_month(pool: PgPool) {
        let uid = user(&pool, "a@example.com").await;
        let (dec, jan) = (at(2026, 12, 31), at(2027, 1, 1));
        let r = reserve(&pool, uid, CAP_MICROS, dec).await.unwrap().unwrap();
        assert!(reserve(&pool, uid, 1, dec).await.unwrap().is_none());
        assert_eq!(percent_used(&pool, uid, dec).await.unwrap(), 100);
        assert_eq!(percent_used(&pool, uid, jan).await.unwrap(), 0);
        reserve(&pool, uid, 500_000, jan).await.unwrap().unwrap();
        // The December call ends after midnight: December gets the money back.
        settle(&pool, r, Some(0.25)).await.unwrap();
        assert_eq!(percent_used(&pool, uid, dec).await.unwrap(), 25);
        assert_eq!(percent_used(&pool, uid, jan).await.unwrap(), 50);
    }

    #[sqlx::test]
    async fn one_users_spending_leaves_others_alone(pool: PgPool) {
        let (a, b) = (user(&pool, "a@example.com").await, user(&pool, "b@example.com").await);
        let now = at(2026, 12, 22);
        reserve(&pool, a, CAP_MICROS, now).await.unwrap().unwrap();
        assert!(reserve(&pool, b, CAP_MICROS, now).await.unwrap().is_some());
        assert!(reserve(&pool, b, CAP_MICROS + 1, now).await.unwrap().is_none());
    }

    #[test]
    fn the_highest_cost_is_known_before_a_call() {
        // 500 tokens in at 0.125 and 100 tokens out at 0.625 dollars a million.
        assert_eq!(max_cost(AiModel::Fast, 1000, 100), 125);
        assert_eq!(max_cost(AiModel::Thorough, 1000, 100), 2_500);
        assert_eq!(max_cost(AiModel::Fast, 1, 0), 1);
    }

    #[test]
    fn the_allowance_returns_on_the_first() {
        assert_eq!(resets_on(at(2026, 12, 22)).to_string(), "2027-01-01");
        assert_eq!(resets_on(at(2026, 1, 31)).to_string(), "2026-02-01");
    }
}
