# Perplexica — Vane + Harness² Unified AI Search & Recursive Agent Engine

**Perplexica** merges [**Vane**](https://github.com/ItzCrazyKns/Vane) (AI-powered answering engine with SearXNG metasearch, Playwright scraping, RAG document search, and multi-provider LLM streaming) with [**Harness²**](https://github.com/google-research/harness2) (recursive Propose–Probe–Compose agent harnessing over `c1..c8` component trees and persistent domain experience libraries) into one cohesive monorepo.

**[Technical Monograph](https://sandeep-hipparagi.github.io/perplexica/)** · **[Architecture Merge Plan](ARCHITECTURE_MERGE_PLAN.md)** · **[Interactive Workflows](vane-harness2-workflows.html)**

## Product Walkthrough & Architecture Demo

https://github.com/Sandeep-Hipparagi/perplexica/releases/download/media-v2/brag.mp4

[![perplexica demo](docs/assets/media/preview.webp)](https://github.com/Sandeep-Hipparagi/perplexica/releases/tag/media-v2)

---

## Architecture & Interactive Diagrams

- **[ARCHITECTURE_MERGE_PLAN.md](ARCHITECTURE_MERGE_PLAN.md)** — Full codebase audit, stack/boundary decision, and cross-runtime architecture.
- **[CODEBASE_REVIEW.md](CODEBASE_REVIEW.md)** — Detailed codebase audit, architectural trade-offs, and prioritized engineering roadmap.
- **[vane-harness2-workflows.html](vane-harness2-workflows.html)** — Interactive 5-layer system block diagram and 7 workflow flowcharts for the merged **Vane + Harness²** stack.
- **[vane-workflows.html](vane-workflows.html)** — Interactive block diagram and flowcharts for standalone Vane workflows.

```text
perplexica/
├── apps/vane/                   # Next.js 16 (TypeScript / React 18) UI, API routes, SQLite, Playwright, RAG
├── services/harness2/           # Python 3.12+ Harness² core + FastAPI bridge (:8001)
├── packages/bridge-contracts/   # Canonical JSON Schema -> Pydantic v2 + TypeScript contracts
├── tests/integration/           # Cross-runtime integration & live E2E tests
├── ARCHITECTURE_MERGE_PLAN.md   # Phase 1 audit & merge architecture
├── config.unified.toml          # Shared service, search, model, and recursion defaults
├── docker-compose.yml           # Unified stack: SearXNG + Harness² (:8001) + Vane (:3000)
├── Makefile                     # setup, dev, build, test, lint, up, down, health
└── .env.example                 # Unified environment configuration template
```

---

## Key Capabilities

1. **Four Execution Modes in Vane:**
   - **Speed (`2` iterations)**, **Balanced (`6` iterations)**, **Quality (`25` iterations + Playwright/Readability deep scrape)**, and **Harness²** (recursive Propose–Probe–Compose orchestration via `services/harness2`).
2. **Vane Retrieval Exposed as Native Harness² Tools:**
   - `vane_web_search`, `vane_academic_search` (arXiv, Google Scholar, PubMed), `vane_social_search` (Reddit), `vane_uploads_search` (PDF/DOCX/TXT cosine + Reciprocal Rank Fusion `k=60`), and `vane_scrape_url` (Playwright + Readability) callable via `/api/integrations/harness2/tools/*`.
3. **Live NDJSON/SSE Streaming & Trajectory Persistence:**
   - `runHarness2Agent()` streams Harness² phases, tool calls, candidate refinements, citations, and text chunks through Vane's `SessionManager` (`rfc6902` JSON patches + reload reconnect).
   - SQLite `harness_trajectories` links Vane `chatId`/`messageId` to Harness² `runId` and disk artifacts (`trajectory.json`, `trajectory.md`, `adopted_harness/`, `EXPERIENCE.md`), queryable at `GET /api/harness2/trajectories/[id]`.
4. **Unified Model & Config Registry:**
   - Supports local **Ollama**, **LM Studio**, **Lemonade**, **Transformers**, and cloud **OpenAI**, **Anthropic**, **Gemini**, and **Groq** — configured once in Vane / `.env` / `config.unified.toml` and inherited automatically by Harness².

---

## Quickstart

### Option 1: Docker Compose (Recommended — Includes SearXNG)

```bash
cp .env.example .env
make up
```

Services started:
- **Vane Web UI & API:** `http://localhost:3000`
- **Harness² Bridge Service:** `http://localhost:8001` (`GET /health`)
- **SearXNG Metasearch:** `http://localhost:8080`

Check stack health:

```bash
make health
```

Stop stack:

```bash
make down
```

### Option 2: Local Development (Node.js 22+ & Python 3.12 + `uv`)

```bash
cp .env.example .env
make setup
make dev
```

- Start a local **Ollama** instance (`http://localhost:11434`) or set cloud provider keys in `.env` / Vane Settings.
- Configure `SEARXNG_API_URL` in `.env` or **Settings -> Search -> SearXNG URL** for live web, academic, social, media, and Discover search.

---

## Build, Lint & Integration Tests

```bash
# Typecheck + Next.js production build + ruff lint
make build
make lint

# Run integration test suite (FastAPI TestClient + stubbed Vane tools)
services/harness2/.venv/Scripts/python.exe -m pytest --basetemp=.pytest_tmp tests/integration -v

# Run live E2E test against running Vane (:3000) + Harness² (:8001)
RUN_LIVE_E2E=1 services/harness2/.venv/Scripts/python.exe -m pytest --basetemp=.pytest_tmp tests/integration -v
```

---

## Key Environment Variables (`.env.example`)

| Variable | Default | Purpose |
|---|---|---|
| `VANE_PORT` | `3000` | Port for Vane Next.js app |
| `HARNESS2_PORT` | `8001` | Port for Harness² FastAPI bridge |
| `HARNESS2_URL` | `http://127.0.0.1:8001` | URL used by Vane to call Harness² |
| `VANE_INTERNAL_URL` | `http://127.0.0.1:3000` | Callback URL used by Harness² for Vane search/scrape tools |
| `HARNESS2_BRIDGE_SECRET` | — | Optional shared Bearer secret protecting cross-host Vane <-> Harness² calls |
| `SEARXNG_API_URL` | `http://localhost:8080` | SearXNG metasearch instance URL |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama endpoint |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY` | — | Optional cloud LLM/embedding provider keys |
| `HARNESS2_RECURSION_MODE` | `parallel` | `parallel`, `sequential`, or `direct` |
| `HARNESS2_RECURSION_K` | `1` | Task-level recursion budget (`1..4`) |
| `HARNESS2_RUNS_DIR` | `services/harness2/runs` | Persistence root for trajectories & domain experience library |

---

## Bridge & App Endpoints

| Service | Endpoint | Description |
|---|---|---|
| Vane (`:3000`) | `POST /api/chat` | Interactive chat SSE stream (`speed`, `balanced`, `quality`, `harness2`) |
| Vane (`:3000`) | `POST /api/search` | Stateless REST/SSE programmatic search API |
| Vane (`:3000`) | `GET /api/harness2/health` | Vane + SQLite + Harness² handshake check |
| Vane (`:3000`) | `GET /api/harness2/trajectories/[id]` | Inspect/replay linked Harness² trajectory for a `messageId`, `chatId`, or `runId` |
| Vane (`:3000`) | `POST /api/integrations/harness2/tools/search` | Search/RAG tool callback for Harness² |
| Vane (`:3000`) | `POST /api/integrations/harness2/tools/scrape` | Playwright + Readability scrape tool callback for Harness² |
| Harness² (`:8001`) | `GET /health` | Bridge readiness and configuration summary |
| Harness² (`:8001`) | `POST /v1/execute` | Runs Propose–Probe–Compose with Vane tools and streams NDJSON events |
| Harness² (`:8001`) | `GET /v1/runs/{run_id}` | Retrieves persisted `TrajectoryRecord` JSON |
| Harness² (`:8001`) | `GET /v1/library` | Lists learned domain `EXPERIENCE.md` entries |

---

## Vercel CI/CD Deployment (GitHub Actions)

`apps/vane` includes Vercel serverless storage fallback (`/tmp/vane-data` when `VERCEL=1`), `apps/vane/vercel.json`, and a GitHub Actions CI/CD pipeline in [`.github/workflows/vercel-cd.yml`](.github/workflows/vercel-cd.yml):

1. Create a Vercel project linked to this repository with **Root Directory** set to `apps/vane` and **Include source files outside of the Root Directory** enabled (so `@bridge-contracts/*` resolves `../../packages/bridge-contracts/ts/*`).
2. Add three GitHub Repository Secrets (**Settings -> Secrets and variables -> Actions**):
   - `VERCEL_TOKEN`
   - `VERCEL_ORG_ID`
   - `VERCEL_PROJECT_ID`
3. Configure Vercel Environment Variables for external sidecar services (since Vercel hosts the Next.js frontend/API while Python/SearXNG run externally, e.g. on Cloud Run / Fly.io / Railway / Docker):
   - `HARNESS2_URL` — Public HTTPS URL of your `services/harness2` FastAPI service
   - `HARNESS2_BRIDGE_SECRET` — Matching shared Bearer secret configured on both Vercel and `services/harness2`
   - `SEARXNG_API_URL` — Public/VPC URL of your SearXNG metasearch instance
   - Model provider keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, etc.)

Pull requests trigger automated Preview deployments; pushes to `master`/`main` deploy to Production after Python + Next.js CI checks pass.

---

## Upstream Attribution & Licenses

This repository combines two open-source projects, keeping upstream cores separated from integration adapters:
- **`apps/vane/`** — Derived from [ItzCrazyKns/Vane](https://github.com/ItzCrazyKns/Vane) under the **MIT License** ([apps/vane/LICENSE](apps/vane/LICENSE)).
- **`services/harness2/`** — Derived from [google-research/harness2](https://github.com/google-research/harness2) under the **Apache License 2.0** ([services/harness2/LICENSE](services/harness2/LICENSE)).
- See [NOTICE](NOTICE) for full attribution details.
