# Contributing to Perplexica (Vane + Harness²)

Thank you for contributing to the unified **Perplexica** monorepo!

## Repository Boundaries & Upstream Hygiene

To keep future upstream syncs with `ItzCrazyKns/Vane` and `google-research/harness2` clean:
- **Vane integration code** lives under `apps/vane/src/lib/integrations/harness2/`, `apps/vane/src/app/api/harness2/`, and `apps/vane/src/app/api/integrations/harness2/`.
- **Harness² integration code** lives under `services/harness2/harness2/integrations/vane/`.
- **Shared contracts** live under `packages/bridge-contracts/` (`schema.json`, `python/bridge_contracts.py`, `ts/bridgeContracts.ts`).
- Keep changes to core Vane (`src/lib/agents/search/`) and core Harness² (`harness2/core/`) minimal.

## Local Development Workflow

1. Copy `.env.example` to `.env` and fill in any needed provider keys or SearXNG URL.
2. Install dependencies:
   - Python 3.12+ via `uv`: `uv venv --python 3.12 services/harness2/.venv && uv pip install --python services/harness2/.venv -e services/harness2 fastapi uvicorn pydantic httpx pytest ruff tomli`
   - Node.js 22+: `cd apps/vane && npm install --legacy-peer-deps`
3. Run checks before committing:
   - Python lint: `ruff check services/harness2/harness2/integrations tests/integration`
   - Integration tests: `pytest --basetemp=.pytest_tmp tests/integration -v`
   - TypeScript & Next.js build: `cd apps/vane && npx tsc --noEmit && npm run build`
