mod config;
mod db;
mod error;
mod middleware;
mod models;
mod routes;
mod services;
#[cfg(test)]
mod test_util;
mod themes;

use axum::Router;
use std::sync::Arc;
use tower_http::{
    compression::CompressionLayer,
    cors::{Any, CorsLayer},
    trace::TraceLayer,
};
use tracing_subscriber::{fmt, prelude::*, EnvFilter};

pub struct AppState {
    pub pool: sqlx::PgPool,
    pub config: config::Config,
    pub storage: services::storage::Storage,
    pub ai: services::ai::run::AiState,
}

/// Every route with the layers around it.
fn app(state: Arc<AppState>) -> Router {
    // CORS
    let cors = CorsLayer::new()
        .allow_origin(
            state
                .config
                .frontend_url
                .parse::<axum::http::HeaderValue>()
                .expect("Invalid FRONTEND_URL"),
        )
        .allow_methods([
            axum::http::Method::GET,
            axum::http::Method::POST,
            axum::http::Method::PUT,
            axum::http::Method::PATCH,
            axum::http::Method::DELETE,
            axum::http::Method::OPTIONS,
        ])
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
        ])
        .expose_headers([axum::http::header::SET_COOKIE])
        .allow_credentials(true);

    Router::new()
        .merge(routes::router())
        .layer(middleware::security_headers::layer())
        .layer(cors)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Load .env if present (dev only)
    let _ = dotenvy::dotenv();

    // Logging
    let config = config::Config::from_env()?;
    if config.is_production {
        tracing_subscriber::registry()
            .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
            .with(fmt::layer().json())
            .init();
    } else {
        tracing_subscriber::registry()
            .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| "debug".into()))
            .with(fmt::layer().pretty())
            .init();
    }

    tracing::info!("Starting dockn backend...");

    // Database
    let pool = db::create_pool(&config.database_url).await?;
    db::run_migrations(&pool).await?;
    tracing::info!("Database migrations complete");

    let storage = services::storage::Storage::from_env()?;
    tracing::info!(remote = storage.is_remote(), "Photo storage ready");
    services::ai::run::recover(&pool).await?;
    let ai = services::ai::run::AiState::new(&config);
    let state = Arc::new(AppState { pool, config: config.clone(), storage, ai });

    let pool = state.pool.clone();
    tokio::spawn(async move {
        let mut hourly = tokio::time::interval(std::time::Duration::from_secs(3600));
        loop {
            hourly.tick().await;
            if let Err(e) = services::ai::drafts::forget_old_undo(&pool).await {
                tracing::error!(error = %e, "Old undo data could not be erased");
            }
        }
    });

    let app = app(state);

    let addr = format!("0.0.0.0:{}", config.port);
    tracing::info!("Listening on {}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}
