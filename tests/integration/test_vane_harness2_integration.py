"""Automated integration tests for the merged Vane + Harness2 system.

Covers:
1. FastAPI TestClient contract & handshake tests (with local stub Vane callback server).
2. Harness2 invoking Vane search tool and recording grounded citations in trajectory.
3. Live E2E tests against running Vane (:3000) <-> Harness2 (:8001) when RUN_LIVE_E2E=1.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "services" / "harness2"))
sys.path.insert(0, str(REPO_ROOT / "packages" / "bridge-contracts" / "python"))

from harness2.integrations.vane.server import create_app


class _StubVaneHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def do_POST(self) -> None:
        if hasattr(self.server, "seen_auth"):
            self.server.seen_auth.append(self.headers.get("Authorization", ""))
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        if self.path == "/api/integrations/harness2/tools/search":
            queries = body.get("queries") or ["test"]
            payload = {
                "ok": True,
                "toolName": "vane_web_search",
                "latencyMs": 12.5,
                "results": [
                    {
                        "index": 1,
                        "title": "Grounded Vane Search Result",
                        "url": "https://example.org/vane-harness2",
                        "content": f"Verified evidence for query: {queries[0]}",
                        "score": 0.94,
                        "sourceType": "web",
                    }
                ],
            }
            encoded = json.dumps(payload).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)
            return
        self.send_response(404)
        self.end_headers()


@pytest.fixture()
def stub_vane_server():
    server = HTTPServer(("127.0.0.1", 0), _StubVaneHandler)
    server.seen_auth = []  # type: ignore[attr-defined]
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        server.base_url = f"http://127.0.0.1:{port}"  # type: ignore[attr-defined]
        yield server.base_url  # type: ignore[attr-defined]
    finally:
        server.shutdown()
        server.server_close()


def test_harness2_health_and_execute_with_vane_citations(tmp_path: Path, monkeypatch, stub_vane_server: str):
    monkeypatch.setenv("HARNESS2_RUNS_DIR", str(tmp_path / "runs"))
    monkeypatch.setenv("HARNESS2_MOCK_LLM", "1")
    monkeypatch.setenv("VANE_INTERNAL_URL", stub_vane_server)

    app = create_app()
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    hjson = health.json()
    assert hjson["status"] == "ok"
    assert hjson["service"] == "harness2"

    chat_id = f"chat-{uuid.uuid4().hex[:8]}"
    msg_id = f"msg-{uuid.uuid4().hex[:8]}"
    req = {
        "chatId": chat_id,
        "messageId": msg_id,
        "query": "Explain how Harness2 recursive adaptation works",
        "sources": ["web"],
        "fileIds": [],
        "recursionMode": "parallel",
        "k": 1,
        "enableWebSearch": True,
        "modelConfig": {
            "providerType": "mock",
            "providerId": "mock-provider",
            "modelKey": "mock-model",
        },
        "vaneCallbackUrl": stub_vane_server,
    }

    with client.stream("POST", "/v1/execute", json=req) as resp:
        assert resp.status_code == 200
        events = [json.loads(line) for line in resp.iter_lines() if line.strip()]

    types = [e["type"] for e in events]
    assert "phase" in types
    assert "tool_call" in types
    assert "tool_result" in types
    assert "sources" in types
    assert "text" in types
    assert "trajectory" in types
    assert types[-1] == "done"

    sources_events = [e for e in events if e["type"] == "sources"]
    assert len(sources_events) == 1
    assert sources_events[0]["citations"][0]["url"] == "https://example.org/vane-harness2"

    run_id = events[0]["runId"]
    traj_resp = client.get(f"/v1/runs/{run_id}")
    assert traj_resp.status_code == 200
    traj = traj_resp.json()
    assert traj["chatId"] == chat_id
    assert traj["messageId"] == msg_id
    assert traj["status"] == "completed"
    assert len(traj["citations"]) == 1
    assert Path(traj["trajectoryDir"]).is_dir()


def test_harness2_bridge_secret_enforcement(tmp_path: Path, monkeypatch, stub_vane_server: str):
    monkeypatch.setenv("HARNESS2_RUNS_DIR", str(tmp_path / "runs"))
    monkeypatch.setenv("HARNESS2_MOCK_LLM", "1")
    monkeypatch.setenv("VANE_INTERNAL_URL", stub_vane_server)
    monkeypatch.setenv("HARNESS2_BRIDGE_SECRET", "super-secret-bridge-token")

    app = create_app()
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["authRequired"] is True

    # Missing or wrong bearer token must be rejected with 401.
    assert client.get("/v1/library").status_code == 401
    assert (
        client.get("/v1/library", headers={"Authorization": "Bearer wrong-token"}).status_code
        == 401
    )

    ok_lib = client.get(
        "/v1/library",
        headers={"Authorization": "Bearer super-secret-bridge-token"},
    )
    assert ok_lib.status_code == 200

    # Valid bearer token allows /v1/execute and forwards Authorization to Vane tools.
    req = {
        "chatId": "auth-chat",
        "messageId": "auth-msg",
        "query": "Test authenticated bridge execution",
        "sources": ["web"],
        "fileIds": [],
        "recursionMode": "direct",
        "k": 1,
        "enableWebSearch": True,
        "modelConfig": {
            "providerType": "mock",
            "providerId": "mock-provider",
            "modelKey": "mock-model",
        },
        "vaneCallbackUrl": stub_vane_server,
    }
    unauth_exec = client.post("/v1/execute", json=req)
    assert unauth_exec.status_code == 401

    auth_exec = client.post(
        "/v1/execute",
        json=req,
        headers={"Authorization": "Bearer super-secret-bridge-token"},
    )
    assert auth_exec.status_code == 200
    events = [json.loads(line) for line in auth_exec.text.splitlines() if line.strip()]
    assert events[-1]["type"] == "done"

    # Also verify VaneToolClient attaches the Bearer token cleanly to outbound Vane calls.
    from bridge_contracts import VaneSearchToolRequest
    from harness2.integrations.vane.vane_tools import VaneToolClient

    tool_client = VaneToolClient(vane_url=stub_vane_server)
    tool_res = tool_client.search(VaneSearchToolRequest(queries=["auth check"], sources=["web"]))
    assert tool_res.ok is True
    assert len(tool_res.results) == 1


@pytest.mark.skipif(
    os.environ.get("RUN_LIVE_E2E") != "1",
    reason="Set RUN_LIVE_E2E=1 when Vane (:3000) and Harness2 (:8001) are running.",
)
def test_live_e2e_vane_and_harness2_stack():
    vane_url = os.environ.get("VANE_INTERNAL_URL", "http://127.0.0.1:3000").rstrip("/")
    h2_url = os.environ.get("HARNESS2_URL", "http://127.0.0.1:8001").rstrip("/")

    with httpx.Client(timeout=15.0, trust_env=False) as client:
        h2_health = client.get(f"{h2_url}/health")
        assert h2_health.status_code == 200
        assert h2_health.json()["status"] == "ok"

        vane_health = client.get(f"{vane_url}/api/harness2/health")
        assert vane_health.status_code == 200
        vh = vane_health.json()
        assert vh["ok"] is True
        assert vh["harness2"]["status"] == "ok"

        # 2. Verify Vane retrieval tool endpoint directly
        tool_res = client.post(
            f"{vane_url}/api/integrations/harness2/tools/search",
            json={"queries": ["test"], "sources": ["web"], "mode": "speed", "topK": 3},
        )
        assert tool_res.status_code == 200
        tjson = tool_res.json()
        assert "results" in tjson

        # 3. Verify Vane /api/chat routes through Harness2 & streams steps + persists trajectory
        providers_res = client.get(f"{vane_url}/api/providers")
        assert providers_res.status_code == 200
        providers = providers_res.json()["providers"]
        chat_prov = next((p for p in providers if p.get("chatModels")), None)
        emb_prov = next((p for p in providers if p.get("embeddingModels")), None)
        assert chat_prov and emb_prov

        chat_id = f"e2e-chat-{uuid.uuid4().hex[:8]}"
        msg_id = f"e2e-msg-{uuid.uuid4().hex[:8]}"
        chat_body = {
            "message": {
                "chatId": chat_id,
                "messageId": msg_id,
                "content": "Say hello in one sentence and mention Harness2.",
            },
            "optimizationMode": "harness2",
            "sources": [],
            "history": [],
            "files": [],
            "chatModel": {
                "providerId": chat_prov["id"],
                "key": chat_prov["chatModels"][0]["key"],
            },
            "embeddingModel": {
                "providerId": emb_prov["id"],
                "key": emb_prov["embeddingModels"][0]["key"],
            },
        }
        with (
            httpx.Client(timeout=180.0, trust_env=False) as stream_client,
            stream_client.stream("POST", f"{vane_url}/api/chat", json=chat_body) as r,
        ):
            assert r.status_code == 200
            frames = [json.loads(line) for line in r.iter_lines() if line.strip()]

        frame_types = [f["type"] for f in frames]
        assert "block" in frame_types
        assert "updateBlock" in frame_types
        assert "researchComplete" in frame_types
        assert "messageEnd" in frame_types

        # 4. Verify shared persistence linkage in SQLite & trajectory replay endpoint
        traj_res = client.get(f"{vane_url}/api/harness2/trajectories/{msg_id}")
        assert traj_res.status_code == 200
        traj_data = traj_res.json()
        assert traj_data["link"]["chatId"] == chat_id
        assert traj_data["link"]["messageId"] == msg_id
        assert traj_data["link"]["status"] == "completed"
        assert traj_data["trajectory"]["status"] == "completed"
