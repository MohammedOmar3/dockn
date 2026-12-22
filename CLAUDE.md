# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

dockn is a personal productivity workspace: tasks, daily logs (rich-text journal), notes (notebooks → notes, TipTap editor), Excalidraw whiteboards, a dashboard, tags, an activity feed, and docknAI, a Pro assistant that reads and drafts all of these. Rust/Axum API backend + React/Vite frontend, backed by Postgres.

## Commands

### Backend (`backend/`)

```bash
cargo run                 # start dev server on :8080; runs pending migrations automatically on boot
cargo build --release     # production build
cargo test                # run tests (e.g. auth_service.rs has unit tests)
cargo test <name>         # run a single test by name
```

sqlx uses **compile-time checked queries** (`sqlx::query!`/`query_as!`). Building requires either:
- a live `DATABASE_URL` Postgres connection, or
- `SQLX_OFFLINE=true` with the committed `backend/.sqlx/` query cache (this is what Docker/Railway builds use).

If you add or change a `sqlx::query!` call, regenerate the offline cache before committing:
```bash
cd backend
cargo sqlx prepare
```

Migrations live in `backend/migrations/` as sequential numbered `.sql` files (currently 0001–0018). Add new ones with `sqlx migrate add <name>`; they run automatically against `DATABASE_URL` on backend startup (`db::run_migrations` in `main.rs`) — there's no separate manual migration step in normal dev flow beyond the initial `sqlx migrate run` for a fresh DB (see README).

### Frontend (`frontend/`)

```bash
npm run dev          # Vite dev server on :3000, proxies /api to localhost:8080
npm run build         # tsc -b && vite build
npm run lint          # eslint, zero warnings allowed
npm run test          # vitest
npx tsc --noEmit      # type-check only, no build output
```

## Architecture

### Backend — layered Axum service

- `main.rs` builds a single `Router` from `routes::router()`, wraps it in CORS, compression, tracing, and a custom security-headers layer, then serves with `AppState { pool, config }` shared via `Arc`.
- `routes/` — one module per resource (`tasks`, `notes`, `notebooks`, `daily_logs`, `tags`, `whiteboards`, `whiteboard_folders`, `activity`, `search`, `capture`, `auth`, `health`, `preferences`, `days`, `uploads`, `ai`). Each exposes a `router() -> Router<Arc<AppState>>`, nested under `/api/<resource>` in `routes/mod.rs`. `health` is nested at `/health` (used by the Railway healthcheck).
- `models/` — one struct file per domain entity, matching the migrations (`user`, `task`, `daily_log`, `notebook`, `note`, `tag`, `whiteboard`, `activity`, `ai`).
- `services/` — cross-cutting business logic pulled out of route handlers: `auth_service` (password hashing, JWT issuing/verification), `activity_service` (writes to the activity feed whenever another resource is created/updated; the day page builds its timeline from it, so new mutating endpoints that should show up there need to call it explicitly; autosaving resources use `write_activity_throttled`), `images` (photos made upright, metadata-free JPEGs) `items` (create and update tasks, notes and notebooks inside a transaction, shared by the routes and docknAI), `rich_text` (Markdown to TipTap, TipTap and journal to text), `ai/` (see docknAI below) and `storage` (a Railway bucket via `BUCKET_*` env vars, else a local `UPLOAD_DIR`).
- `themes.rs` — server copy of the 12 theme keys and which need Pro (`users.is_pro`); keep it in step with `frontend/src/themes/registry.ts` and `scripts/gen_themes.py`.
- `middleware/auth.rs` — `AuthUser` is an Axum extractor (`FromRequestParts`) that reads the `access_token` httpOnly cookie, verifies the JWT (secret from `JWT_SECRET` env var, read directly rather than via `AppState`), and injects the authenticated user into any handler that takes `AuthUser` as an argument. This is the standard way routes enforce auth — no separate auth middleware layer.
- `middleware/rate_limit.rs` currently only defines rate constants (`AUTH_RATE_PER_MINUTE`, `API_RATE_PER_MINUTE`); per-route enforcement via `governor` is applied where needed in route setup rather than globally.
- `error.rs` — a single `AppError` enum (`thiserror`) implements `IntoResponse` for the whole app; handlers return `AppResult<T> = Result<T, AppError>`. Postgres unique-violation (`23505`) is special-cased into a 409 Conflict automatically — don't duplicate that check in handlers.
- Auth model: Argon2id password hashes, short-lived JWT access token in an httpOnly cookie, rotating refresh token (see `0002_create_refresh_tokens.sql`) for silent re-auth.

### Frontend — React SPA

- Routing in `App.tsx` (`react-router-dom`), with `AuthGuard`/`GuestGuard` wrappers per route and a shared `AppLayout` for authenticated pages. Unmatched routes redirect to `/`.
- `api/client.ts` is the single fetch wrapper for all backend calls: it always sends `credentials: 'include'`, and on a 401 it transparently calls `/api/auth/refresh` once (de-duplicating concurrent refreshes) before retrying the original request — if refresh fails, it throws and `AuthContext` treats the user as logged out. Resource APIs (`tasksApi`, `notesApi`, etc.) are thin typed wrappers around this — follow the existing pattern when adding a new resource rather than calling `fetch` directly from components.
- `AuthContext` holds the current `user` and exposes `login`/`register`/`logout`/`refresh`; it's the source of truth `AuthGuard`/`GuestGuard` read from.
- Server state (tasks, notes, etc.) goes through TanStack Query; local/UI-only state (e.g. `store/uiStore.ts`) goes through Zustand — don't mix the two for the same piece of state.
- Notes use TipTap with JSONB content persisted to Postgres; Whiteboards use `@excalidraw/excalidraw` (loaded lazily; Vite defines `process.env.IS_PREACT`).
- Design system: `src/styles/` (tokens, themes generated by `scripts/gen_themes.py`, base). Tailwind maps colours onto the CSS variables, and the legacy `gray`/`brand` scales map onto tokens so pages follow theme and mode. Theme, mode and cover are `data-theme`, `data-mode`, `data-cover` on `<html>`, set by `ThemeProvider` and a pre-paint script in `index.html`. Visual spec: `design/mockups/`.
- The day page (`src/features/day/`) stores `daily_logs.content` as `{ v: 2, entries }` (text and photo entries with times); `toDayDoc` upgrades older content on read. `/today` and `/day/:date` load everything from `GET /api/days/:date?tz=`. Enter in the writer adds the entry; Shift+Enter breaks the line.
- `Button` defaults to `type="button"`: a button that submits a form needs `type="submit"`.
- Notes and Whiteboards share `components/layout/SplitPane.tsx`: list and item side by side from 1024px, one at a time below. Render `NoteEditor`/`BoardCanvas` with `key={id}`, and write edits to the query cache when saving, or reopening an item shows (and then saves over) old content.
- Path alias `@/*` → `frontend/src/*` (configured in both `tsconfig.json` and `vite.config.ts`).

### docknAI

The `/ai` page. Everything runs in the Rust backend (`routes/ai.rs`, `services/ai/`), which calls OpenRouter with `OPENROUTER_API_KEY`. Without the key the rest of dockn works and docknAI says it isn't available.

- **The model can't save.** Its tools read, or store a draft (`drafts.rs`). Only `POST /api/ai/drafts/:id/apply`, sent when the user presses the button, writes, through `services/items.rs`. Undo works for 24 hours.
- **What the model sees** (`refs.rs`, `tools.rs`, `history.rs`): items have short names (`t1`, `n2`, written `[[t1]]` in text), never database ids. Each tool checks the user's switches in `ai_settings`. Answers that used a source which is switched off now are not sent again. A follow-up inherits the sources of the answers before it (`ai_messages.used`).
- **What is stored:** the user's words, the answer, and names of items. Never what a tool read, and never log prompts, answers or search words. Titles are looked up whenever a chat is shown.
- **Cost** (`usage.rs`): $1.00 per user and UTC month, in micros. Every call reserves its highest possible cost first and settles afterwards. If the real cost can't be known, the reservation counts in full: only a refusal before the work began is free. Prices are in `usage.rs`, and each request sends them as `max_price`, with `zdr: true` and `data_collection: "deny"`. Don't loosen these.
- **Answers run on their own** (`run.rs`): a closed tab doesn't stop them. Events over SSE: `start`, `status`, `text`, `saved` (the chat so far, after each round of tools), `done`, `error`. One answer per chat at a time, enforced by a unique index. `give_up_lost` frees a chat whose answer nobody is writing any more. Lock `ai_chats` before `ai_messages`. Stop only reaches a run in the same process, so this expects one backend instance.
- **Frontend** (`src/features/ai/`): `runs.ts` follows answers outside the page, so they survive navigation. `markdown.ts` turns names into items. `Answer.tsx` loads no images and opens only addresses that the web search found. A new item type needs a case in `items.tsx`.
- Tests use `services/ai/fake.rs`, a stand-in for OpenRouter. `OPENROUTER_BASE_URL` points a local backend at another one.
- `tasks.completed_at` is kept by a trigger. Don't set it from code, except in Undo.

## Deployment topology

- **Backend + Postgres** → Railway (`OPENROUTER_API_KEY` is set here), driven by `railway.toml` + `backend/Dockerfile` (multi-stage build, `SQLX_OFFLINE=true`, healthcheck on `/health`).
- **Frontend** → Vercel, driven by `frontend/vercel.json` (SPA rewrite to `index.html`, immutable caching for `/assets/*`); root directory must be set to `frontend`.
- CORS on the backend is locked to a single `FRONTEND_URL` origin with credentials allowed — both frontend and backend URLs must be kept in sync across the two platforms (see README's env var reference table).
