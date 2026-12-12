"""FastAPI HTTP + NDJSON bridge service exposing Harness2 to Vane."""

from __future__ import annotations

import hmac
import os
from typing import Iterator

from bridge_contracts import HarnessExecuteRequest
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse

from . import config_bridge  # noqa: F401
from .config_bridge import get_bridge_secret, load_unified_config
from .executor import VaneHarnessOrchestrator


def _require_bridge_auth(authorization: str | None = Header(default=None)) -> None:
    expected = get_bridge_secret()
    if not expected:
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bridge bearer token")
    provided = authorization[7:].strip()
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(status_code=401, detail="Invalid bridge bearer token")


def create_app() -> FastAPI:
    cfg = load_unified_config()
    orchestrator = VaneHarnessOrchestrator(cfg)

    app = FastAPI(
        title="Harness2 Bridge Service",
        version="0.1.0",
        description="Recursive Harness2 orchestration service integrated with Vane.",
    )

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "service": "harness2",
            "version": "0.1.0",
            "runsDir": str(cfg.runs_dir),
            "vaneUrl": cfg.vane_url,
            "defaultRecursionMode": cfg.default_recursion_mode,
            "authRequired": bool(get_bridge_secret()),
        }

    @app.post("/v1/execute", dependencies=[Depends(_require_bridge_auth)])
    def execute(req: HarnessExecuteRequest) -> StreamingResponse:
        def event_stream() -> Iterator[bytes]:
            for ev in orchestrator.execute_stream(req):
                yield (ev.model_dump_json() + "\n").encode("utf-8")

        return StreamingResponse(
            event_stream(),
            media_type="application/x-ndjson",
            headers={
                "Cache-Control": "no-cache, no-transform",
                "Connection": "keep-alive",
            },
        )

    @app.get("/v1/runs/{run_id}", dependencies=[Depends(_require_bridge_auth)])
    def get_run(run_id: str) -> dict:
        traj = orchestrator.get_run(run_id)
        if traj is None:
            raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found")
        return traj.model_dump()

    @app.get("/v1/library", dependencies=[Depends(_require_bridge_auth)])
    def list_library(domain: str = "vane-research") -> dict:
        return {"domain": domain, "entries": orchestrator.list_library_entries(domain)}

    return app


app = create_app()


def main() -> None:
    import uvicorn

    cfg = load_unified_config()
    port = int(os.environ.get("HARNESS2_PORT") or cfg.harness2_port)
    host = os.environ.get("HARNESS2_HOST") or cfg.harness2_host
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
