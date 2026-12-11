"""Harness2 orchestration & execution engine embedded for Vane."""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import httpx
from bridge_contracts import (
    HarnessExecuteRequest,
    HarnessStreamEvent,
    ModelConfig,
    TrajectoryRecord,
)

from harness2.core import tree as harness_tree
from harness2.core.library import Library
from harness2.core.selection import assign_ids
from harness2.substrate.opencode import OPENCODE_SURFACE

from . import config_bridge  # noqa: F401
from .config_bridge import UnifiedConfig, load_unified_config
from .vane_tools import (
    VANE_SEARCH_SCRIPT_PY,
    VANE_TOOL_GUIDANCE_MD,
    VaneToolClient,
    VaneToolRegistry,
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _extract_json_obj(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.S)
    if fence:
        cleaned = fence.group(1)
    else:
        brace = re.search(r"\{.*\}", cleaned, re.S)
        if brace:
            cleaned = brace.group(0)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


class VaneLLMClient:
    """Unified LLM adapter speaking to the provider inherited from Vane's ModelConfig."""

    def __init__(self, model_cfg: ModelConfig):
        self.cfg = model_cfg
        self.mock_mode = (
            os.environ.get("HARNESS2_MOCK_LLM") == "1"
            or model_cfg.providerType.lower() == "mock"
        )

    def chat(self, system: str, user: str, *, temperature: float = 0.2) -> str:
        if self.mock_mode:
            return self._mock_chat(system, user)

        ptype = self.cfg.providerType.lower()
        if ptype == "ollama":
            return self._ollama_chat(system, user, temperature=temperature)
        if ptype == "anthropic":
            return self._anthropic_chat(system, user, temperature=temperature)
        if ptype == "gemini":
            return self._gemini_chat(system, user, temperature=temperature)
        return self._openai_compat_chat(system, user, temperature=temperature)

    def stream_chat(self, system: str, user: str, *, temperature: float = 0.3) -> Iterator[str]:
        if self.mock_mode:
            text = self._mock_chat(system, user)
            for token in text.split(" "):
                yield token + " "
            return

        ptype = self.cfg.providerType.lower()
        if ptype == "ollama":
            yield from self._ollama_stream(system, user, temperature=temperature)
            return
        # Fallback to single-shot completion chunked cleanly for providers without SSE adapter here.
        full = self.chat(system, user, temperature=temperature)
        chunk_size = 24
        for i in range(0, len(full), chunk_size):
            yield full[i : i + chunk_size]

    def _mock_chat(self, system: str, user: str) -> str:
        low_sys = system.lower()
        if "tool_plan" in low_sys or "plan which vane retrieval tools" in low_sys:
            return json.dumps(
                {
                    "reasoning": "Planning retrieval via Vane tools to gather grounded evidence.",
                    "tool_calls": [
                        {"tool": "vane_web_search", "queries": [user[:80]]},
                    ],
                }
            )
        if "propose" in low_sys and "systemprompt" in low_sys:
            return json.dumps(
                {
                    "notes": "Tighten verification and citation grounding in guardrails.md.",
                    "guardrails_append": "- Verify every numerical claim against retrieved tool outputs before citing.",
                }
            )
        if "selector" in low_sys or "select" in low_sys and "candidate" in low_sys:
            return json.dumps(
                {
                    "chosen": "A",
                    "why": "Candidate A provides the clearest grounded synthesis and lesson.",
                    "cue": "When answering queries requiring verified retrieval",
                    "lesson": "Run targeted retrieval before synthesis and cite [1] inline.",
                    "evidence": "Observed grounded tool citations incorporated cleanly.",
                }
            )
        return (
            "Harness² completed recursive verification and synthesized this response using Vane's retrieval pipeline. [1]"
        )

    def _ollama_chat(self, system: str, user: str, *, temperature: float) -> str:
        base = (self.cfg.baseURL or os.environ.get("OLLAMA_BASE_URL") or "http://localhost:11434").rstrip("/")
        payload = {
            "model": self.cfg.modelKey,
            "stream": False,
            "options": {"temperature": temperature},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }
        with httpx.Client(timeout=120.0, trust_env=False) as client:
            resp = client.post(f"{base}/api/chat", json=payload)
            resp.raise_for_status()
            data = resp.json()
        return (data.get("message") or {}).get("content", "")

    def _ollama_stream(self, system: str, user: str, *, temperature: float) -> Iterator[str]:
        base = (self.cfg.baseURL or os.environ.get("OLLAMA_BASE_URL") or "http://localhost:11434").rstrip("/")
        payload = {
            "model": self.cfg.modelKey,
            "stream": True,
            "options": {"temperature": temperature},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }
        with httpx.Client(timeout=180.0, trust_env=False) as client:
            with client.stream("POST", f"{base}/api/chat", json=payload) as resp:
                resp.raise_for_status()
                for line in resp.iter_lines():
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    chunk = (obj.get("message") or {}).get("content") or ""
                    if chunk:
                        yield chunk

    def _openai_compat_chat(self, system: str, user: str, *, temperature: float) -> str:
        default_urls = {
            "openai": "https://api.openai.com/v1",
            "groq": "https://api.groq.com/openai/v1",
            "lmstudio": "http://localhost:1234/v1",
            "lemonade": "http://localhost:8000/api/v1",
        }
        base = (self.cfg.baseURL or default_urls.get(self.cfg.providerType.lower(), "https://api.openai.com/v1")).rstrip("/")
        api_key = self.cfg.apiKey or os.environ.get("OPENAI_API_KEY") or os.environ.get("GROQ_API_KEY") or "local"
        headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
        payload = {
            "model": self.cfg.modelKey,
            "temperature": temperature,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(f"{base}/chat/completions", headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        choices = data.get("choices") or []
        return ((choices[0].get("message") or {}).get("content") or "") if choices else ""

    def _anthropic_chat(self, system: str, user: str, *, temperature: float) -> str:
        api_key = self.cfg.apiKey or os.environ.get("ANTHROPIC_API_KEY") or ""
        headers = {
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.cfg.modelKey,
            "max_tokens": 4096,
            "temperature": temperature,
            "system": system,
            "messages": [{"role": "user", "content": user}],
        }
        with httpx.Client(timeout=120.0) as client:
            resp = client.post("https://api.anthropic.com/v1/messages", headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        blocks = data.get("content") or []
        return "".join(b.get("text", "") for b in blocks if b.get("type") == "text")

    def _gemini_chat(self, system: str, user: str, *, temperature: float) -> str:
        api_key = self.cfg.apiKey or os.environ.get("GEMINI_API_KEY") or ""
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.cfg.modelKey}:generateContent?key={api_key}"
        )
        payload = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"temperature": temperature},
        }
        with httpx.Client(timeout=120.0) as client:
            resp = client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        cands = data.get("candidates") or []
        parts = ((cands[0].get("content") or {}).get("parts") or []) if cands else []
        return "".join(p.get("text", "") for p in parts)


class VaneHarnessOrchestrator:
    """Executes Vane requests through Harness2's c1..c8 tree, Library, and Propose-Probe-Compose flow."""

    def __init__(self, cfg: UnifiedConfig | None = None):
        self.cfg = cfg or load_unified_config()

    def _runs_root(self) -> Path:
        root = self.cfg.runs_dir / "vane_runs"
        root.mkdir(parents=True, exist_ok=True)
        return root

    def _library(self, domain: str = "vane-research") -> Library:
        lib_root = self.cfg.runs_dir / "library"
        return Library(root=lib_root, domain=domain, surface=OPENCODE_SURFACE)

    def _build_base_tree(self, req: HarnessExecuteRequest) -> harness_tree.Tree:
        tree: harness_tree.Tree = {name: "" for name in OPENCODE_SURFACE.always_on}
        tree["systemprompt.md"] = (
            "You are Harness² operating inside Vane.\n"
            "Use Vane retrieval tools for factual verification and cite every external claim with [N].\n"
            + (f"\nUser system instructions:\n{req.systemInstructions}\n" if req.systemInstructions else "")
        )
        tree["guardrails.md"] = (
            "- Never fabricate URLs, statistics, or citations.\n"
            "- Cross-check retrieved snippets against the user's question before concluding.\n"
        )
        tree["LongTermMEMORY.md"] = ""
        tree["tool_descriptions/tool_guidance.md"] = VANE_TOOL_GUIDANCE_MD
        tree["scripts/vane_search.py"] = VANE_SEARCH_SCRIPT_PY
        return tree

    def get_run(self, run_id: str) -> TrajectoryRecord | None:
        p = self._runs_root() / run_id / "trajectory.json"
        if not p.is_file():
            return None
        return TrajectoryRecord.model_validate_json(p.read_text(encoding="utf-8"))

    def list_library_entries(self, domain: str = "vane-research") -> list[dict[str, str]]:
        lib = self._library(domain)
        out: list[dict[str, str]] = []
        for entry_id in lib.entries():
            exp = lib.entry_dir(entry_id) / "EXPERIENCE.md"
            out.append(
                {
                    "taskId": entry_id,
                    "experiencePath": str(exp),
                    "summary": exp.read_text(encoding="utf-8")[:600] if exp.is_file() else "",
                }
            )
        return out

    def execute_stream(self, req: HarnessExecuteRequest) -> Iterator[HarnessStreamEvent]:
        run_id = f"h2-{uuid.uuid4().hex[:12]}"
        run_dir = self._runs_root() / run_id
        run_dir.mkdir(parents=True, exist_ok=True)
        started_at = _now_iso()

        steps: list[dict[str, Any]] = []
        llm = VaneLLMClient(req.modelConfig)
        vane_url = (req.vaneCallbackUrl or self.cfg.vane_url).rstrip("/")
        registry = VaneToolRegistry(
            client=VaneToolClient(vane_url=vane_url),
            file_ids=list(req.fileIds),
            embedding_provider_id=req.modelConfig.embeddingProviderId,
            embedding_model_key=req.modelConfig.embeddingModelKey,
        )

        def record(ev: HarnessStreamEvent) -> HarnessStreamEvent:
            steps.append(ev.model_dump())
            return ev

        try:
            # 1. Initialize Harness2 c1..c8 tree + Library context
            base_tree = self._build_base_tree(req)
            domain = "+".join(req.sources) if req.sources else "general"
            lib = self._library(domain)
            prior_entries = lib.entries()
            if prior_entries:
                latest = lib.tree_of(prior_entries[-1])
                if latest.get("guardrails.md"):
                    base_tree["LongTermMEMORY.md"] = (
                        f"Prior adopted harness entries in domain '{domain}': {len(prior_entries)}"
                    )
            harness_tree.write_tree(OPENCODE_SURFACE, base_tree, run_dir / "base_harness", stubs=False)

            yield record(
                HarnessStreamEvent(
                    type="phase",
                    runId=run_id,
                    timestamp=_now_iso(),
                    phase="init",
                    content=(
                        f"Initialized Harness² ({req.recursionMode}, k={req.k}) "
                        f"with {len(prior_entries)} library entries"
                    ),
                    metadata={"domain": domain, "libraryEntries": len(prior_entries)},
                )
            )

            # 2. Plan & Invoke Vane Retrieval Tools (Probe / Grounding)
            effective_query = req.standaloneQuery or req.query
            if req.enableWebSearch or req.fileIds:
                available_tools = []
                if req.fileIds:
                    available_tools.append("vane_uploads_search")
                if req.enableWebSearch:
                    if "web" in req.sources:
                        available_tools.append("vane_web_search")
                    if "academic" in req.sources:
                        available_tools.append("vane_academic_search")
                    if "discussions" in req.sources:
                        available_tools.append("vane_social_search")

                plan_sys = (
                    "You are the Harness2 tool planner inside Vane. Output a JSON tool_plan object ONLY:\n"
                    '{"reasoning": "<short plan>", "tool_calls": [{"tool": "<tool_name>", "queries": ["<q1>", "<q2>"]}]}\n'
                    f"Available tools: {', '.join(available_tools) or 'none'}."
                )
                plan_raw = llm.chat(plan_sys, f"User query: {effective_query}")
                plan_json = _extract_json_obj(plan_raw)
                reasoning_text = str(
                    plan_json.get("reasoning")
                    or f"Planning Vane retrieval across {', '.join(available_tools)}."
                )
                yield record(
                    HarnessStreamEvent(
                        type="reasoning",
                        runId=run_id,
                        timestamp=_now_iso(),
                        phase="probe",
                        content=reasoning_text,
                    )
                )

                planned_calls = plan_json.get("tool_calls") or []
                if not isinstance(planned_calls, list) or len(planned_calls) == 0:
                    planned_calls = [
                        {"tool": t, "queries": [effective_query]}
                        for t in available_tools[:2]
                    ]

                for call in planned_calls[:3]:
                    if not isinstance(call, dict):
                        continue
                    tname = str(call.get("tool") or (available_tools[0] if available_tools else "vane_web_search"))
                    if available_tools and tname not in available_tools:
                        tname = available_tools[0]
                    targs = {"queries": call.get("queries") or [effective_query]}
                    yield record(
                        HarnessStreamEvent(
                            type="tool_call",
                            runId=run_id,
                            timestamp=_now_iso(),
                            phase="probe",
                            toolName=tname,
                            toolArgs=targs,
                            content=f"Invoking {tname}: {', '.join(targs['queries'])}",
                        )
                    )
                    tool_res = registry.invoke(tname, targs)
                    yield record(
                        HarnessStreamEvent(
                            type="tool_result",
                            runId=run_id,
                            timestamp=_now_iso(),
                            phase="probe",
                            toolName=tname,
                            citations=tool_res.results,
                            content=(
                                f"Retrieved {len(tool_res.results)} grounded citations ({tool_res.latencyMs}ms)"
                                if tool_res.ok
                                else f"Tool warning ({tname}): {tool_res.error}"
                            ),
                            metadata={"ok": tool_res.ok, "latencyMs": tool_res.latencyMs, "error": tool_res.error},
                        )
                    )

            if registry.citations:
                yield record(
                    HarnessStreamEvent(
                        type="sources",
                        runId=run_id,
                        timestamp=_now_iso(),
                        phase="probe",
                        citations=registry.citations,
                    )
                )

            # 3. Task-level Propose-Probe-Compose recursion (when recursionMode != "direct")
            adopted_tree = dict(base_tree)
            experience: dict[str, str] | None = None

            if req.recursionMode != "direct":
                yield record(
                    HarnessStreamEvent(
                        type="phase",
                        runId=run_id,
                        timestamp=_now_iso(),
                        phase="propose",
                        content=f"Running Harness² {req.recursionMode} Propose-Probe-Compose (k={req.k})",
                    )
                )

                candidates: dict[str, dict[str, Any]] = {}
                for step_idx in range(1, req.k + 1):
                    prop_sys = (
                        "You are the Harness2 editor refining systemprompt/guardrails for this task. "
                        'Respond with JSON ONLY: {"notes": "...", "guardrails_append": "- ..."}'
                    )
                    prop_raw = llm.chat(
                        prop_sys,
                        f"Query: {effective_query}\nCitations count: {len(registry.citations)}\n"
                        f"Current guardrails:\n{adopted_tree['guardrails.md']}",
                    )
                    prop_json = _extract_json_obj(prop_raw)
                    cand_tree = dict(adopted_tree)
                    extra_rule = str(prop_json.get("guardrails_append") or "").strip()
                    if extra_rule and extra_rule not in cand_tree["guardrails.md"]:
                        cand_tree["guardrails.md"] = cand_tree["guardrails.md"].rstrip() + "\n" + extra_rule + "\n"
                    harness_tree.validate(OPENCODE_SURFACE, cand_tree, allow_subagents=False)
                    label = f"agg{step_idx}" if req.recursionMode == "parallel" else f"c{step_idx}"
                    candidates[label] = {
                        "tree": cand_tree,
                        "notes": str(prop_json.get("notes") or "Refined verification guardrails."),
                    }
                    yield record(
                        HarnessStreamEvent(
                            type="candidate",
                            runId=run_id,
                            timestamp=_now_iso(),
                            phase="propose",
                            content=f"Candidate {label}: {candidates[label]['notes']}",
                            metadata={"label": label, "step": step_idx},
                        )
                    )

                id_map = assign_ids(list(candidates.keys()), task_id=req.messageId, k=req.k, mode=req.recursionMode)
                sel_sys = (
                    "You are the Harness2 selector & experience reflector. "
                    'Respond with JSON ONLY: {"chosen": "<ID>", "why": "...", "cue": "...", "lesson": "...", "evidence": "..."}'
                )
                cand_summary = "\n".join(
                    f"- Candidate {anon_id}: {candidates[lbl]['notes']}"
                    for anon_id, lbl in id_map.items()
                )
                sel_raw = llm.chat(sel_sys, f"Task: {effective_query}\nCandidates:\n{cand_summary}")
                sel_json = _extract_json_obj(sel_raw)
                chosen_anon = str(sel_json.get("chosen") or next(iter(id_map.keys())))
                chosen_label = id_map.get(chosen_anon, next(iter(candidates.keys())))
                adopted_tree = candidates[chosen_label]["tree"]
                experience = {
                    "cue": str(sel_json.get("cue") or f"When handling {domain} queries"),
                    "lesson": str(sel_json.get("lesson") or candidates[chosen_label]["notes"]),
                    "evidence": str(
                        sel_json.get("evidence")
                        or f"Selected {chosen_label} with {len(registry.citations)} citations."
                    ),
                    "confidence": "medium",
                }
                yield record(
                    HarnessStreamEvent(
                        type="selection",
                        runId=run_id,
                        timestamp=_now_iso(),
                        phase="compose",
                        content=f"Selected harness {chosen_label}: {sel_json.get('why') or experience['lesson']}",
                        metadata={"chosenLabel": chosen_label, "experience": experience},
                    )
                )

                if self.cfg.enable_library_experience:
                    lib.add(
                        req.messageId,
                        adopted_tree,
                        why=str(sel_json.get("why") or experience["lesson"]),
                        label=chosen_label,
                        run_id=run_id,
                        experience=experience,
                    )

            harness_tree.write_tree(OPENCODE_SURFACE, adopted_tree, run_dir / "adopted_harness", stubs=False)

            # 4. Synthesize final answer using adopted harness & Vane citations
            yield record(
                HarnessStreamEvent(
                    type="phase",
                    runId=run_id,
                    timestamp=_now_iso(),
                    phase="synthesize",
                    content="Synthesizing verified response",
                )
            )
            citation_ctx = registry.format_citations_context()
            history_txt = "\n".join(f"{m.role}: {m.content}" for m in req.history[-8:])
            writer_sys = (
                adopted_tree["systemprompt.md"]
                + "\n## Guardrails\n"
                + adopted_tree["guardrails.md"]
                + "\n\nUse the following retrieved context to answer accurately. Cite sources as [1], [2], etc.\n"
                + citation_ctx
            )
            writer_user = (
                (f"<history>\n{history_txt}\n</history>\n" if history_txt else "")
                + f"Question: {req.query}"
            )
            answer_chunks: list[str] = []
            for chunk in llm.stream_chat(writer_sys, writer_user):
                answer_chunks.append(chunk)
                yield HarnessStreamEvent(
                    type="text",
                    runId=run_id,
                    timestamp=_now_iso(),
                    phase="synthesize",
                    content=chunk,
                )

            final_answer = "".join(answer_chunks)
            completed_at = _now_iso()

            traj = TrajectoryRecord(
                runId=run_id,
                chatId=req.chatId,
                messageId=req.messageId,
                recursionMode=req.recursionMode,
                k=req.k,
                status="completed",
                trajectoryDir=str(run_dir),
                steps=steps,
                citations=registry.citations,
                adoptedHarness=adopted_tree,
                experience=experience,
                finalAnswer=final_answer,
                startedAt=started_at,
                completedAt=completed_at,
            )
            (run_dir / "trajectory.json").write_text(traj.model_dump_json(indent=2), encoding="utf-8")
            (run_dir / "trajectory.md").write_text(
                "\n".join(
                    f"[{s.get('timestamp')}] ({s.get('phase')}/{s.get('type')}) {s.get('content') or ''}"
                    for s in steps
                )
                + f"\n\n## Final Answer\n{final_answer}\n",
                encoding="utf-8",
            )

            yield HarnessStreamEvent(
                type="trajectory",
                runId=run_id,
                timestamp=completed_at,
                phase="persist",
                content=f"Trajectory persisted at {run_dir}",
                metadata={"trajectoryDir": str(run_dir), "status": "completed"},
            )
            yield HarnessStreamEvent(
                type="done",
                runId=run_id,
                timestamp=completed_at,
                phase="done",
            )
        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}"
            traj = TrajectoryRecord(
                runId=run_id,
                chatId=req.chatId,
                messageId=req.messageId,
                recursionMode=req.recursionMode,
                k=req.k,
                status="error",
                trajectoryDir=str(run_dir),
                steps=steps,
                citations=registry.citations,
                finalAnswer=None,
                startedAt=started_at,
                completedAt=_now_iso(),
            )
            (run_dir / "trajectory.json").write_text(traj.model_dump_json(indent=2), encoding="utf-8")
            yield HarnessStreamEvent(
                type="error",
                runId=run_id,
                timestamp=_now_iso(),
                phase="error",
                content=err_msg,
            )
