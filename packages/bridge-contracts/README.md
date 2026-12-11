# Bridge Contracts (`packages/bridge-contracts`)

Canonical cross-runtime message & data contracts shared between:
- **`apps/vane`** (TypeScript / Zod v4): `ts/bridgeContracts.ts`
- **`services/harness2`** (Python 3.12+ / Pydantic v2): `python/bridge_contracts.py`

Defined in `schema.json`:
1. `ModelConfig` — Passed from Vane's `ModelRegistry` / `config.json` into `harness2` per-request so `harness2` inherits the user's configured provider (Ollama, OpenAI, Anthropic, Gemini, Groq, etc.).
2. `VaneSearchToolRequest` / `VaneSearchToolResponse` / `VaneCitation` — Contract for `harness2` calling Vane's retrieval & scraping tools (`/api/integrations/harness2/tools/search`, `/api/integrations/harness2/tools/scrape`).
3. `HarnessExecuteRequest` / `HarnessStreamEvent` — NDJSON SSE contract between Vane's `SearchAgent` (`mode === "harness2"`) and `harness2`'s FastAPI service (`POST /v1/execute`).
4. `TrajectoryRecord` — Shared execution trace schema linking Vane `chatId`/`messageId` to `harness2` `runId`, `c1..c8` adopted harness tree, and experience lessons.
