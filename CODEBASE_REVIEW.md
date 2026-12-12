# Perplexica (Vane + Harness²) — Codebase & End-to-End Workflow Review

This review audits the merged monorepo (`apps/vane`, `services/harness2`, `packages/bridge-contracts`, `tests/integration`, and CI/CD configuration) and highlights concrete improvements across features, function-level reliability, performance, and end-to-end user workflows.

---

## 1. Executive Summary

The repository successfully decouples Vane's Next.js 16 frontend/retrieval layer (`apps/vane`) from Harness²'s Python 3.12 Propose–Probe–Compose recursive engine (`services/harness2`) via canonical JSON Schema contracts (`packages/bridge-contracts`), SQLite trajectory linking (`harness_trajectories`), and bidirectional HTTP/NDJSON tool callbacks.

At the same time, transitioning from a local workstation prototype into a scalable, cloud-ready production platform exposes specific architectural seams: local filesystem assumptions in Vane's SQLite/JSON persistence, sequential execution and buffered LLM streaming inside the Python bridge, missing input validation on API routes, zero frontend/TS unit test coverage in `apps/vane`, and limited UI visibility into Harness² trajectories.

---

## 2. Subsystem & Function-Level Review

### 2.1 `apps/vane` (Next.js 16 / React 18 / SQLite)

| Area | Current State | Risk / Limitation | Recommended Improvement |
|---|---|---|---|
| **Config & Persistence** (`src/lib/config/index.ts`, `src/lib/db/index.ts`, `src/lib/db/migrate.ts`) | Uses synchronous `fs.*Sync` writes to `DATA_DIR/data/config.json` and local `better-sqlite3` (`DATA_DIR/data/db.sqlite`); `globalForConfig` guard only caches `ConfigManager` when `NODE_ENV !== 'production'`. | Fails on read-only serverless filesystems (e.g., Vercel without writable `DATA_DIR`); lacks multi-replica state sharing or concurrent write locking. | Centralize storage path resolution (respecting `DATA_DIR` and falling back to `/tmp/vane-data` on `VERCEL=1`), cache `ConfigManager` across Next.js server bundles cleanly, and add a pluggable LibSQL/PostgreSQL Drizzle dialect for cloud deployments. |
| **Session & SSE Buffering** (`src/lib/session.ts`, `src/lib/hooks/useChat.tsx`) | `SessionManager` holds active emitters in an in-memory `Map` with 30-min cleanup; client reconnect polls `/api/reconnect/[id]` (`useChat.tsx`). | In-memory sessions break across horizontally scaled Node instances or serverless cold starts; `useChat.tsx` triggers auto media search via imperative DOM `.click()` (`document.getElementById('search-images-...')`) on a `200ms` timer. | Move active stream replay buffers to Redis/Valkey Streams or DB-backed chunk logs; replace DOM `.click()` side-effects in `useChat.tsx` with explicit React callback/ref triggers or state flags. |
| **Input Validation** (`src/app/api/search/route.ts` vs `src/app/api/chat/route.ts`) | `/api/search/route.ts` parses `req.json()` via TypeScript `ChatRequestBody` type assertion and checks only `!body.sources \|\| !body.query`. | Missing Zod runtime validation allows malformed `chatModel`/`embeddingModel`, negative limits, or invalid `optimizationMode` values to fail deep in `ModelRegistry`. | Share strict Zod request schemas across `/api/chat` and `/api/search` (`optimizationMode`, `sources`, `chatModel`, `embeddingModel`, `history`). |
| **RAG / Uploads Store** (`src/lib/uploads/manager.ts`, `src/lib/uploads/store.ts`) | Stores `uploaded_files.json` under `process.cwd()/data/uploads` (ignoring `DATA_DIR`) and loads full JSON chunk embeddings into memory for linear cosine scoring. | `UploadManager` bypasses `DATA_DIR` when customized; linear scan + JSON parsing per query degrades steeply above a few thousand chunks. | Respect unified `DATA_DIR` helper in `UploadManager`; migrate chunk embeddings into a SQLite vector table (`sqlite-vec`) or pgvector with pre-filtered `fileId` indexing. |
| **Widget Parity in `harness2` Mode** (`src/lib/agents/search/index.ts`) | `runHarness2Agent` runs independently of `classify()` / `WidgetExecutor`. | Selecting **Harness²** optimization mode skips Weather, Stock, and Calculation widgets that Speed/Balanced/Quality surface. | Run `classify()` in parallel with Harness² `Propose` or expose Vane widgets as optional structured post-processing blocks alongside Harness² citations. |
| **Package & Dependency Alignment** (`apps/vane/package.json`) | Declares `eslint@^8` alongside `eslint-config-next@^16.2.2`, plus `output: 'standalone'` and `experimental.externalDir: true` in `next.config.mjs`. | Peer dependency conflict forces `--legacy-peer-deps` during `npm install`; `apps/vane` has no unit/component test runner (Vitest/Jest). | Align ESLint/Next config versions to remove `--legacy-peer-deps`, and add Vitest unit/route tests for `/api/chat`, `/api/search`, and `useChat` patch application. |

### 2.2 `services/harness2` (Python 3.12 / FastAPI Bridge)

| Area | Current State | Risk / Limitation | Recommended Improvement |
|---|---|---|---|
| **LLM Streaming** (`harness2/integrations/vane/executor.py`) | `VaneLLMClient.stream_chat()` uses true chunk streaming for `ollama`, but falls back to blocking `chat()` sliced into 24-char substrings for OpenAI, Anthropic, and Gemini. | Higher time-to-first-token (TTFT) on cloud providers; user sees stepped bursts rather than live reasoning/synthesis tokens. | Implement native SSE streaming parsers (`stream=True`) for OpenAI-compatible, Anthropic Messages, and Gemini `streamGenerateContent` endpoints. |
| **Parallelism in Recursion Loop** (`harness2/integrations/vane/executor.py`) | `recursionMode == 'parallel'` still iterates `for step_idx` sequentially across candidates in the Propose–Probe–Compose loop. | Under-utilizes concurrent candidate exploration when `k > 1`, inflating end-to-end latency on complex queries. | Dispatch candidate `Propose`/`Probe` branches concurrently with `asyncio.gather` / `anyio` task groups (bounded by semaphore), preserving deterministic trajectory ordering. |
| **Upstream Windows Portability** (`harness2/core/schedule.py`) | Hard-imports POSIX-only `fcntl` at runtime (`schedule.py:311`). | Upstream `services/harness2/tests` fails to collect/pass natively on Windows developer workstations (only WSL/Linux/CI passes all 82 unit tests). | Guard file locking with a cross-platform helper (`fcntl` on POSIX, `msvcrt` on Windows) if upstream divergence is acceptable, or document WSL2/Docker execution cleanly. |
| **Bridge Security & Auth** (`harness2/integrations/vane/server.py` & Vane `/api/integrations/harness2/tools/*`) | Bridge callbacks (`/v1/execute` and `/api/integrations/harness2/tools/*`) assume trusted loopback or internal Docker networking without bearer tokens. | Exposing `:8001` or deploying Vane (Vercel) + Harness² (Cloud Run/Fly) across public HTTPS networks without shared HMAC/Bearer auth risks SSRF or unauthenticated Playwright/LLM invocation. | Require an optional `HARNESS2_BRIDGE_SECRET` (`Authorization: Bearer ...` / HMAC header) verified on both `/v1/*` and `/api/integrations/harness2/tools/*`. |
| **Rate Limiting & Budget Guards** | No per-request tool-call cap or total wall-clock circuit breaker beyond HTTP request timeout. | Runaway tool loops or slow pages in Playwright could tie up FastAPI worker threads. | Enforce max tool invocations per run, per-tool timeouts, and bounded Playwright concurrency with clean cancellation propagation. |

### 2.3 `packages/bridge-contracts` & End-to-End Workflows

1. **Schema Drift Prevention:**
   - Currently `packages/bridge-contracts/schema.json` mirrors `python/bridge_contracts.py` and `ts/bridgeContracts.ts` manually.
   - **Improvement:** Add a CI check (`scripts/verify_contracts.py`) verifying Pydantic `model_json_schema()` matches `schema.json` and generated TypeScript types so contract changes cannot drift silently.
2. **Complete Trajectory Replay & Experience Promotion UI:**
   - `GET /api/harness2/trajectories/[id]` already joins Vane's `harness_trajectories` SQLite table with Harness²'s `/v1/runs/{run_id}` JSON, and `/v1/library` exposes learned `EXPERIENCE.md` entries.
   - **Improvement:** Surface an interactive **Trajectory Inspector** directly inside Vane's `MessageBox` and a **Bridge Health Indicator** in `EmptyChat` / `Optimization` selector so users can inspect run IDs, recursion steps, tool call timings, and fallback causes without leaving the chat UI.
3. **End-to-End Streaming Failure Recovery:**
   - In `runHarness2Agent`, if `:8001` is unreachable mid-stream, Vane should emit an explicit structured `error` / fallback diagnostic event (and persist partial `responseBlocks` rather than leaving a message stuck in `answering` status on abrupt process exit).
4. **Deployment Topology Gap (Vercel + Python Sidecar):**
   - Deploying `apps/vane` to Vercel Serverless runs only the Node.js Next.js application. `services/harness2` (Python FastAPI) and `SearXNG` must run as external HTTP services (e.g., Cloud Run, Fly.io, Render, or Docker VPS) configured via `HARNESS2_URL` and `SEARXNG_API_URL`, and Playwright (`vane_scrape_url`) requires headless Chromium (not bundled inside standard Vercel Serverless Functions unless backed by a remote Playwright/Browserless endpoint or Fetch/Cheerio fallback).

---

## 3. Prioritized Action Roadmap

| Priority | Item | Impact | Effort |
|---|---|---|---|
| **P0** | Add shared `HARNESS2_BRIDGE_SECRET` auth for remote deployments + Vercel-safe `/tmp` data fallback | High (Security & Cloud Boot) | Low (**Implemented**) |
| **P0** | Vercel GitHub Actions CI/CD workflow + `vercel.json` monorepo config | High (Continuous Delivery) | Low (**Implemented**) |
| **P1** | Surface live Harness² health & interactive Trajectory Inspector in Vane UI (`MessageBox` + `EmptyChat`) + Modern Web Guidance polish | High (UX / Observability) | Medium (**Implemented**) |
| **P1** | Add Zod validation to `/api/search`, fix `/api/discover` preview 500 fallback, and align `UploadManager` to `DATA_DIR` | Medium (API Robustness) | Low (**Implemented**) |
| **P2** | Native SSE token streaming for OpenAI/Anthropic/Gemini + concurrent `Propose`/`Probe` in `executor.py` | High (Latency / TTFT) | Medium |
| **P2** | External DB adapter (LibSQL/Postgres) + vector storage (`sqlite-vec`/`pgvector`) + Vitest suite in `apps/vane` | High (Scale & Maintainability) | High |
