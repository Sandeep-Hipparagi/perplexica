"""Exposes Vane retrieval, scraping, and RAG upload search as native harness2 tools."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx
from bridge_contracts import (
    VaneCitation,
    VaneSearchToolRequest,
    VaneSearchToolResponse,
)

from . import config_bridge  # noqa: F401 - ensures bridge_contracts on sys.path
from .config_bridge import get_bridge_secret

VANE_TOOL_GUIDANCE_MD = """# Vane Retrieval Tools

You have access to Vane's grounded retrieval tools, which execute against SearXNG,
Playwright Readability scraping, and user-uploaded document embeddings:

- `vane_web_search(queries)`: Search the general web (`sources=["web"]`). Use concise keyword queries (1-3 per call).
- `vane_academic_search(queries)`: Search scholarly sources (`arXiv`, `Google Scholar`, `PubMed`).
- `vane_social_search(queries)`: Search community discussions (`Reddit`).
- `vane_uploads_search(queries, file_ids)`: Semantic cosine + RRF (`k=60`) retrieval over user-uploaded PDFs/DOCX/TXT.
- `vane_scrape_url(urls)`: Scrape and extract clean article text from up to 3 explicit URLs.

Always cite retrieved findings inline using `[N]` matching the 1-based citation index.
"""

VANE_SEARCH_SCRIPT_PY = '''"""c7 helper script allowing harness2 rollouts to invoke Vane retrieval tools."""
import json
import os
import sys
import urllib.request

def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python scripts/vane_search.py <query> [source]", file=sys.stderr)
        return 2
    query = sys.argv[1]
    source = sys.argv[2] if len(sys.argv) > 2 else "web"
    base_url = os.environ.get("VANE_INTERNAL_URL", "http://127.0.0.1:3000").rstrip("/")
    payload = json.dumps({"queries": [query], "sources": [source], "mode": "balanced"}).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/api/integrations/harness2/tools/search",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        print(resp.read().decode("utf-8"))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
'''


@dataclass
class VaneToolClient:
    """HTTP client calling Vane's internal retrieval & scrape tool endpoints."""

    vane_url: str
    timeout_s: float = 30.0
    bridge_secret: str | None = None

    def _auth_headers(self) -> dict[str, str]:
        secret = self.bridge_secret if self.bridge_secret is not None else get_bridge_secret()
        return {"Authorization": f"Bearer {secret}"} if secret else {}

    @staticmethod
    def _use_env_proxy(url: str) -> bool:
        low = url.lower()
        return not any(
            h in low for h in ("//127.0.0.1", "//localhost", "//[::1]", "//vane:", "//vane/")
        )

    def search(self, req: VaneSearchToolRequest, tool_name: str = "vane_web_search") -> VaneSearchToolResponse:
        t0 = time.perf_counter()
        endpoint = f"{self.vane_url.rstrip('/')}/api/integrations/harness2/tools/search"
        try:
            with httpx.Client(
                timeout=self.timeout_s,
                trust_env=self._use_env_proxy(endpoint),
            ) as client:
                resp = client.post(endpoint, json=req.model_dump(), headers=self._auth_headers())
            latency = round((time.perf_counter() - t0) * 1000, 2)
            if resp.status_code >= 400:
                return VaneSearchToolResponse(
                    ok=False,
                    toolName=tool_name,
                    results=[],
                    latencyMs=latency,
                    error=f"HTTP {resp.status_code}: {resp.text[:300]}",
                )
            data = resp.json()
            data.setdefault("toolName", tool_name)
            data.setdefault("latencyMs", latency)
            return VaneSearchToolResponse.model_validate(data)
        except Exception as exc:
            latency = round((time.perf_counter() - t0) * 1000, 2)
            return VaneSearchToolResponse(
                ok=False,
                toolName=tool_name,
                results=[],
                latencyMs=latency,
                error=f"{type(exc).__name__}: {exc}",
            )

    def scrape(self, urls: list[str]) -> VaneSearchToolResponse:
        t0 = time.perf_counter()
        endpoint = f"{self.vane_url.rstrip('/')}/api/integrations/harness2/tools/scrape"
        try:
            with httpx.Client(
                timeout=max(self.timeout_s, 45.0),
                trust_env=self._use_env_proxy(endpoint),
            ) as client:
                resp = client.post(
                    endpoint,
                    json={"urls": urls[:3]},
                    headers=self._auth_headers(),
                )
            latency = round((time.perf_counter() - t0) * 1000, 2)
            if resp.status_code >= 400:
                return VaneSearchToolResponse(
                    ok=False,
                    toolName="vane_scrape_url",
                    results=[],
                    latencyMs=latency,
                    error=f"HTTP {resp.status_code}: {resp.text[:300]}",
                )
            data = resp.json()
            data.setdefault("toolName", "vane_scrape_url")
            data.setdefault("latencyMs", latency)
            return VaneSearchToolResponse.model_validate(data)
        except Exception as exc:
            latency = round((time.perf_counter() - t0) * 1000, 2)
            return VaneSearchToolResponse(
                ok=False,
                toolName="vane_scrape_url",
                results=[],
                latencyMs=latency,
                error=f"{type(exc).__name__}: {exc}",
            )


@dataclass
class VaneToolRegistry:
    """Stateful per-run tool registry that records all tool calls and deduplicated citations."""

    client: VaneToolClient
    file_ids: list[str] = field(default_factory=list)
    embedding_provider_id: str | None = None
    embedding_model_key: str | None = None
    citations: list[VaneCitation] = field(default_factory=list)
    _seen_urls: dict[str, int] = field(default_factory=dict)

    def _merge_citations(self, incoming: list[VaneCitation]) -> list[VaneCitation]:
        added: list[VaneCitation] = []
        for item in incoming:
            key = item.url or f"{item.sourceType}:{item.title}"
            if key in self._seen_urls:
                idx = self._seen_urls[key]
                existing = self.citations[idx]
                if item.content and item.content not in existing.content:
                    existing.content = f"{existing.content}\n\n{item.content}"
                added.append(existing)
            else:
                new_index = len(self.citations) + 1
                citation = VaneCitation(
                    index=new_index,
                    title=item.title,
                    url=item.url,
                    content=item.content,
                    score=item.score,
                    sourceType=item.sourceType,
                )
                self._seen_urls[key] = len(self.citations)
                self.citations.append(citation)
                added.append(citation)
        return added

    def invoke(self, tool_name: str, args: dict[str, Any]) -> VaneSearchToolResponse:
        queries = [str(q) for q in (args.get("queries") or []) if str(q).strip()][:3]
        top_k = int(args.get("topK") or 6)

        if tool_name == "vane_web_search":
            req = VaneSearchToolRequest(
                queries=queries,
                sources=["web"],
                mode="balanced",
                topK=top_k,
                embeddingProviderId=self.embedding_provider_id,
                embeddingModelKey=self.embedding_model_key,
            )
            res = self.client.search(req, tool_name=tool_name)
        elif tool_name == "vane_academic_search":
            req = VaneSearchToolRequest(
                queries=queries,
                sources=["academic"],
                mode="balanced",
                topK=top_k,
                embeddingProviderId=self.embedding_provider_id,
                embeddingModelKey=self.embedding_model_key,
            )
            res = self.client.search(req, tool_name=tool_name)
        elif tool_name == "vane_social_search":
            req = VaneSearchToolRequest(
                queries=queries,
                sources=["discussions"],
                mode="balanced",
                topK=top_k,
                embeddingProviderId=self.embedding_provider_id,
                embeddingModelKey=self.embedding_model_key,
            )
            res = self.client.search(req, tool_name=tool_name)
        elif tool_name == "vane_uploads_search":
            fids = list(args.get("fileIds") or self.file_ids)
            req = VaneSearchToolRequest(
                queries=queries,
                sources=[],
                mode="balanced",
                fileIds=fids,
                topK=top_k,
                embeddingProviderId=self.embedding_provider_id,
                embeddingModelKey=self.embedding_model_key,
            )
            res = self.client.search(req, tool_name=tool_name)
        elif tool_name == "vane_scrape_url":
            urls = [str(u) for u in (args.get("urls") or []) if str(u).strip()][:3]
            res = self.client.scrape(urls)
        else:
            return VaneSearchToolResponse(
                ok=False,
                toolName=tool_name,
                results=[],
                latencyMs=0.0,
                error=f"Unknown Vane tool: {tool_name}",
            )

        if res.ok and res.results:
            merged = self._merge_citations(res.results)
            res.results = merged
        return res

    def format_citations_context(self) -> str:
        if not self.citations:
            return "<search_results>No external search citations retrieved.</search_results>"
        lines = ["<search_results>"]
        for c in self.citations:
            lines.append(
                f'<result index="{c.index}" title={json.dumps(c.title)} url={json.dumps(c.url)} sourceType="{c.sourceType}">\n{c.content}\n</result>'
            )
        lines.append("</search_results>")
        return "\n".join(lines)
