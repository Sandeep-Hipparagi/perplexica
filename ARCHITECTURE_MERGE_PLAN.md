# Architecture Merge Plan: Vane + Harness² Unified System

> **Phase 1 Deliverable** — Codebase Discovery, Architecture Audit, and Stack/Boundary Decision for merging `ItzCrazyKns/Vane` and `google-research/harness2` into a unified, production-ready monorepo.

---

## 1. `Vane` Audit (`./apps/vane`)

### 1.1 Runtime & Build System
- **Language / Framework:** TypeScript 5.9, Next.js `16.0.7` (App Router + Turbopack in dev / webpack standalone build in prod), React 18, Tailwind CSS 3.
- **Package Manager / Build:** `package.json` + `yarn.lock` (`dev`, `build`, `start`, `lint`, `format:write`). Output mode is `standalone` (`next.config.mjs`) with `serverExternalPackages` for `pdf-parse`, `playwright`, `officeparser`, and `file-type`.
- **Container Runtime:** `Dockerfile` / `Dockerfile.slim` + `entrypoint.sh` (runs bundled Flask SearXNG on `:8080` and Next.js standalone `node server.js` on `:3000`).

### 1.2 Frontend & Streaming Client
- **App Pages (`src/app/`):**
  - `/` (`page.tsx` -> `ChatWindow.tsx`) — Home/new chat view with widgets and starter input.
  - `/c/[chatId]` (`app/c/[chatId]/page.tsx`) — Persisted chat thread view with mid-stream reconnect.
  - `/discover` (`app/discover/page.tsx`) — Curated news feed across 5 topics (`tech`, `finance`, `art`, `sports`, `entertainment`).
  - `/library` (`app/library/page.tsx`) — Saved chat management.
  - `layout.tsx` — Server Component gate checking `configManager.isSetupComplete()`; renders `SetupWizard` until onboarding finishes, then wraps app in `ChatProvider` + `Sidebar`.
- **State & Streaming Hook (`src/lib/hooks/useChat.tsx`):**
  - Sends `POST /api/chat` with `message`, `optimizationMode`, `sources`, `history`, `files`, `chatModel`, `embeddingModel`, and `systemInstructions`.
  - Consumes newline-delimited JSON (`text/event-stream`) frames: `block`, `updateBlock` (applied via `rfc6902` JSON Patch), `researchComplete`, `messageEnd`, and `error`.
  - Reconnects automatically on page reload if the last persisted message has `status === 'answering'` via `POST /api/reconnect/[backendId]`.
  - Post-completion triggers `POST /api/suggestions` and optional `POST /api/images` + `POST /api/videos`.
- **UI Controls:**
  - **Sources (`src/components/MessageInputActions/Sources.tsx`):** Toggleable source channels (`web`, `academic`, `discussions`).
  - **Optimization Modes (`src/components/MessageInputActions/Optimization.tsx`):** `speed` (2 iterations), `balanced` (6 iterations), `quality` (25 iterations).
  - **Progress Renderer (`src/components/AssistantSteps.tsx`):** Renders `ResearchBlock.data.subSteps` (`reasoning`, `searching`, `search_results`, `reading`, `upload_searching`, `upload_search_results`).

### 1.3 API Routes (`src/app/api/`)
| Route | Methods | Purpose |
|---|---|---|
| `/api/chat` | `POST` | Validates Zod schema, creates `SessionManager`, runs `SearchAgent.searchAsync()`, streams NDJSON blocks/patches |
| `/api/reconnect/[id]` | `POST` | Replays buffered `SessionManager` events and streams live events for active sessions |
| `/api/search` | `POST` | Stateless programmatic search via `APISearchAgent` (`stream: true \| false`) |
| `/api/uploads` | `POST` | Parses PDF/DOCX/TXT, splits into 512/128 chunks, embeds, stores under `data/uploads/` |
| `/api/chats`, `/api/chats/[id]` | `GET`, `DELETE` | Lists, retrieves, or deletes chats and messages from SQLite |
| `/api/config`, `/api/config/setup-complete` | `GET`, `POST` | Reads/updates `data/config.json` and marks onboarding complete |
| `/api/providers`, `/api/providers/[id]`, `/api/providers/[id]/models` | `GET`, `POST`, `PATCH`, `DELETE` | CRUD for configured AI model providers and custom models |
| `/api/images`, `/api/videos` | `POST` | LLM query rewrite + SearXNG image / YouTube search |
| `/api/suggestions` | `POST` | Generates follow-up questions via `generateObject()` |
| `/api/discover` | `GET` | Topic-filtered Bing News aggregation via SearXNG |
| `/api/weather` | `POST` | Open-Meteo current forecast + WMO code mapping |

### 1.4 Search, Retrieval & Agent Pipeline
- **Session Bus (`src/lib/session.ts`):** `SessionManager` holds an in-memory `Map<string, Block>`, event log (`events[]`), and `EventEmitter` with a 30-minute TTL; `subscribe()` replays historical events before attaching live listeners.
- **Classifier (`src/lib/agents/search/classifier.ts`):** Uses `llm.generateObject(schema)` to compute `skipSearch`, `personalSearch`, `academicSearch`, `discussionSearch`, `showWeatherWidget`, `showStockWidget`, `showCalculationWidget`, and `standaloneFollowUp`.
- **Widgets (`src/lib/agents/search/widgets/`):** `WidgetExecutor` runs `weatherWidget` (Nominatim + Open-Meteo), `stockWidget` (`yahoo-finance2`), and `calculationWidget` (`mathjs`) in parallel with research.
- **Researcher (`src/lib/agents/search/researcher/`):** ReAct tool-calling loop over `ActionRegistry` (`web_search`, `academic_search` [arXiv/Google Scholar/PubMed], `social_search` [Reddit], `uploads_search`, `scrape_url`, `__reasoning_preamble`, `done`).
  - **`speed`/`balanced`:** `executeSearch()` queries SearXNG (`src/lib/searxng.ts`), filters snippets by embedding cosine similarity (`> 0.5`), deduplicates (`> 0.75`), returns top 20.
  - **`quality`:** LLM picker selects up to 3 URLs -> `Scraper.scrape()` (Playwright `chromium-headless-shell` + JSDOM + Mozilla Readability) -> chunked LLM fact extraction (`splitText(4000, 500)`).
- **Uploads RAG (`src/lib/uploads/`):** `UploadManager` parses PDF/DOCX/TXT (`pdf-parse`, `officeparser`), writes `*.content.json` chunks + embeddings; `UploadStore.query()` fuses multi-query cosine scores via Reciprocal Rank Fusion (`k = 60`).

### 1.5 LLM Abstraction, Config & Persistence
- **Model Registry (`src/lib/models/`):** `BaseLLM` (`generateText`, `streamText`, `generateObject`, `streamObject`) & `BaseEmbedding` (`embedText`, `embedChunks`) implemented across 8 providers: `openai`, `anthropic`, `gemini`, `groq`, `ollama`, `lmstudio`, `lemonade`, `transformers`.
- **Config (`src/lib/config/index.ts`):** JSON config at `data/config.json` (`version`, `setupComplete`, `preferences`, `personalization`, `modelProviders`, `search.searxngURL`) hydrated from env vars (`SEARXNG_API_URL`, provider env vars).
- **Persistence (`src/lib/db/schema.ts`):** SQLite (`data/db.sqlite`) via `better-sqlite3` + Drizzle ORM (`drizzle/*.sql` auto-applied by `src/instrumentation.ts`), with `chats` and `messages` tables (`responseBlocks` stored as JSON).

---

## 2. `harness2` Audit (`./services/harness2`)

### 2.1 Runtime & Build System
- **Language / Packaging:** Python (`requires-python >=3.12,<3.14`), `pyproject.toml` with `setuptools`.
- **Dependencies:** Core package uses pure Python stdlib; optional extras:
  - `render`: `openpyxl`, `python-pptx`
  - `bridge`: `litellm[proxy]==1.95.0`, `fastapi==0.139.2`, `google-auth==2.56.3`
- **CLI Entrypoints (`harness2/cli/`):** `harness2` (`run_sweep`), `harness2-judge`, `harness2-report`, `harness2-setup`, `harness2-check`, `harness2-demo`, `harness2-bridge`.
- **Test & Lint:** `pytest` suite in `tests/` (15 test modules + fixture evaluations) and `ruff` configured in `pyproject.toml`.

### 2.2 Core Orchestration & Recursive Harnessing Engine
- **Two-Level Recursion:**
  1. **Task-level recursion (`harness2/core/recursion.py`):** Contrastive **Propose–Probe–Compose** loop (`R = 4k` rollouts and `P = 3k` improvement stages) supporting `parallel` (`agg` mode: `k` invariant + `k` domain proposals -> `k` compositions) and `sequential` (`seq` mode: iterative refinement across `k` steps).
  2. **Harnessing-level recursion (`harness2/core/library.py`):** Persistent per-domain `Library` storing adopted `c1..c8` trees alongside `EXPERIENCE.md` (`cue`, `lesson`, `evidence`, `confidence`) and `INDEX.md`.
- **Editable Surface (`harness2/core/tree.py`):** `SurfaceSpec` defines the 8 editable harness components (`c1..c8`):
  - Always-on context: `systemprompt.md`, `guardrails.md`, `LongTermMEMORY.md`, `tool_descriptions/tool_guidance.md`
  - Dynamic/modular: `sub_agents/*/AGENT.md`, `skills/*/SKILL.md`, `scripts/*.py`, `plugin/*.ts` (or hooks).
- **Evidence & Selection (`harness2/core/context.py`, `selection.py`, `ledger.py`, `schedule.py`):**
  - Builds isolated `context/` evidence directories (`task.md`, `rollouts/*.md`, `deliverables/`, `harness/`, `pool/`, `library/`) without prompt-budget truncation.
  - `selection.py` anonymizes candidate outputs (`A..Z`), invokes selector/reflector (`Proposer`), records experience lessons, and prevents grader leakage (`assert_tree_has_no_grader_verdicts`).
  - `ledger.py` enforces budget accounting (`expected_rollouts(k) == 4k`, `expected_sessions(k) == 3k`).

### 2.3 Substrates, Benchmarks & Trajectory Logging
- **Substrates (`harness2/substrate/`):** `Substrate` protocol (`surface()`, `materialise()`, `execute()`, `read_trajectory()`, `preflight()`), implemented by `OpencodeSubstrate` (`workspace_agents_md`, `home_dir_jinja`, `workspace_config`) and `CodexSubstrate` (`codex_root`).
- **Benchmarks (`harness2/benchmarks/`):** Adapters for `JobBench`, `LAB`, and `WorkBuddy-Bench`, plus `DemoAdapter` + `DemoProposer` (`harness2/demo.py`) for zero-credential deterministic local execution.
- **State & Trajectories:** Persisted under `HARNESS2_RUNS_DIR` (`runs/`): `summary.json`, `trajectory.md`, `answer.txt`/deliverables, `ledger`, `EXPERIENCE.md`, and `proposer` audit logs.
- **Note on OS Portability:** `harness2/core/schedule.py` imports `fcntl` directly for summary file locking and `harness2/cli/bridge.py` uses `os.execve`. On Windows hosts, `fcntl` is unavailable; integration runners and cross-platform adapters must avoid calling POSIX-only `flock` paths or guard them cleanly.

---

## 3. Stack & Boundary Decision

### 3.1 Runtime Decision
Vane (**TypeScript / Node.js 22+**) and `harness2` (**Python 3.12+**) operate on distinct runtimes with complementary responsibilities:
- Vane excels at interactive streaming UI, multi-provider LLM/embedding adapters, SearXNG metasearch, Playwright scraping, and SQLite conversation management.
- `harness2` excels at recursive Propose–Probe–Compose orchestration, `c1..c8` harness component refinement, trajectory evidence management, and verification/selection.

Attempting to rewrite either codebase into the other's language would forfeit upstream maintainability and native ecosystem libraries (`pdf-parse`, Playwright Readability, Drizzle ORM on Node; `FastAPI`, `Pydantic`, `harness2.core` recursion & benchmark adapters on Python).

### 3.2 Target Monorepo Topology
```text
/ (workspace root)
├── ARCHITECTURE_MERGE_PLAN.md
├── .env.example
├── config.unified.toml
├── docker-compose.yml              # Unified stack: searxng + harness2 + vane
├── Makefile                        # setup, dev, build, test, up, down
├── packages/
│   └── bridge-contracts/           # Shared typed contracts (JSON Schema -> Pydantic v2 + Zod)
│       ├── schema.json
│       ├── python/bridge_contracts.py
│       └── ts/bridgeContracts.ts
├── apps/
│   └── vane/                       # Upstream Vane Next.js app + src/lib/integrations/harness2/
└── services/
    └── harness2/                   # Upstream harness2 Python pkg + harness2/integrations/vane/
```

### 3.3 Bidirectional Integration Architecture
1. **Control & Data Plane (HTTP + NDJSON Streaming):**
   - `services/harness2` runs a FastAPI bridge server (`harness2.integrations.vane.server`, default port `8001`) exposing:
     - `GET /health` — Readiness + version + Vane tool callback health.
     - `POST /v1/execute` — Executes a task through `harness2` (`Propose–Probe–Compose` recursive harnessing or direct Vane-assisted execution) and streams NDJSON `HarnessStreamEvent` frames (`phase`, `reasoning`, `tool_call`, `tool_result`, `candidate`, `selection`, `text`, `sources`, `trajectory`, `done`, `error`).
     - `GET /v1/runs/{run_id}` — Returns persisted trajectory artifacts (`summary`, `steps`, `harness_tree`, `experience`, `deliverables`) for replay/inspection.
2. **Vane Retrieval -> Native `harness2` Tools:**
   - Vane exposes a dedicated internal retrieval/tool endpoint (`POST /api/integrations/harness2/tools/search` & `POST /api/integrations/harness2/tools/scrape`) backed by Vane's `searchSearxng`, `executeSearch`, `UploadStore`, and `Scraper.scrape()`.
   - `services/harness2/harness2/integrations/vane/vane_tools.py` registers `vane_web_search`, `vane_academic_search`, `vane_social_search`, `vane_uploads_search`, and `vane_scrape_url` as callable tools inside `harness2`'s execution environment and attaches structured citations (URLs, titles, snippets, extracted text, scores) into `harness2` trajectories.
3. **`harness2` Execution -> Vane Focus/Execution Mode:**
   - Vane adds a `"harness2"` execution mode in `Optimization.tsx`, `/api/chat`, and `SearchAgent` (`src/lib/integrations/harness2/runner.ts`).
   - When `mode === 'harness2'`, `SearchAgent` delegates orchestration to `POST ${HARNESS2_URL}/v1/execute`, maps incoming `HarnessStreamEvent` frames onto Vane's `SessionManager` `ResearchBlock` subSteps, `SourceBlock`, and `TextBlock` patches, so Vane's UI streams live `harness2` phases, tool calls, Propose–Probe–Compose steps, and grounded citations.
4. **Unified Configuration & Shared Persistence:**
   - Root `.env.example` + `config.unified.toml` serve as the single configuration source for both Vane and `harness2` (LLM providers, API keys, SearXNG URL, bridge ports, run dirs).
   - SQLite (`apps/vane/data/db.sqlite`) gains a `harness_trajectories` table (`drizzle/0003_harness_trajectories.sql`) linking `chatId` + `messageId` <-> `harness2` `runId` + `trajectoryPath` + `mode` + `status`, exposed at `GET /api/harness2/trajectories/[messageId]` for inspection and replay.
5. **Upstream Cleanliness:**
   - All integration logic lives under `apps/vane/src/lib/integrations/harness2/`, `apps/vane/src/app/api/harness2/`, `apps/vane/src/app/api/integrations/`, and `services/harness2/harness2/integrations/vane/`. Existing standalone Vane modes (`speed`, `balanced`, `quality`) and standalone `harness2` CLIs (`harness2-demo`, `harness2`, `harness2-judge`, etc.) remain 100% intact.
