"""Unified configuration & contract loader for the Vane <-> Harness2 integration."""

from __future__ import annotations

import json
import os
import sys
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from harness2 import config as h2_config


def find_workspace_root() -> Path:
    """Locate the monorepo root (containing config.unified.toml or packages/bridge-contracts)."""
    here = Path(__file__).resolve()
    for parent in [here.parent, *here.parents]:
        if (parent / "config.unified.toml").is_file() or (
            parent / "packages" / "bridge-contracts"
        ).is_dir():
            return parent
    return h2_config.ROOT


WORKSPACE_ROOT = find_workspace_root()


def ensure_contracts_on_path() -> None:
    """Ensure packages/bridge-contracts/python is importable."""
    candidates = [
        WORKSPACE_ROOT / "packages" / "bridge-contracts" / "python",
        Path("/app/packages/bridge-contracts/python"),
        h2_config.ROOT / "bridge_contracts",
    ]
    for candidate in candidates:
        if candidate.is_dir() and str(candidate) not in sys.path:
            sys.path.insert(0, str(candidate))


ensure_contracts_on_path()

# Load root .env if present (shell environment always wins via setdefault).
if (WORKSPACE_ROOT / ".env").is_file():
    h2_config.load_dotenv(WORKSPACE_ROOT / ".env")


@dataclass
class UnifiedConfig:
    vane_url: str
    harness2_host: str
    harness2_port: int
    runs_dir: Path
    searxng_url: str
    default_recursion_mode: str
    default_k: int
    max_tool_iterations: int
    enable_library_experience: bool
    vane_config_raw: dict[str, Any]


def _load_toml(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        return tomllib.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _load_vane_json(root: Path) -> dict[str, Any]:
    data_dir = os.environ.get("DATA_DIR")
    candidates = []
    if data_dir:
        candidates.append(Path(data_dir) / "config.json")
    candidates.extend(
        [
            root / "apps" / "vane" / "data" / "config.json",
            Path("/home/vane/data/config.json"),
        ]
    )
    for p in candidates:
        if p.is_file():
            try:
                return json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                return {}
    return {}


def load_unified_config() -> UnifiedConfig:
    toml_cfg = _load_toml(WORKSPACE_ROOT / "config.unified.toml")
    vane_cfg = _load_vane_json(WORKSPACE_ROOT)

    services_sec = toml_cfg.get("services", {})
    search_sec = toml_cfg.get("search", {})
    h2_sec = toml_cfg.get("harness2", {})

    vane_url = os.environ.get("VANE_INTERNAL_URL") or services_sec.get(
        "vane_url", "http://127.0.0.1:3000"
    )
    harness2_port = int(
        os.environ.get("HARNESS2_PORT") or services_sec.get("harness2_port", 8001)
    )
    harness2_host = os.environ.get("HARNESS2_HOST", "0.0.0.0")

    runs_env = os.environ.get("HARNESS2_RUNS_DIR")
    if runs_env:
        runs_dir = Path(runs_env).expanduser().resolve()
    else:
        rel_runs = h2_sec.get("runs_dir", "services/harness2/runs")
        runs_dir = (WORKSPACE_ROOT / rel_runs).resolve()

    searxng_url = (
        os.environ.get("SEARXNG_API_URL")
        or (vane_cfg.get("search") or {}).get("searxngURL")
        or search_sec.get("searxng_url")
        or ""
    )

    return UnifiedConfig(
        vane_url=vane_url.rstrip("/"),
        harness2_host=harness2_host,
        harness2_port=harness2_port,
        runs_dir=runs_dir,
        searxng_url=str(searxng_url).rstrip("/"),
        default_recursion_mode=os.environ.get("HARNESS2_RECURSION_MODE")
        or h2_sec.get("default_recursion_mode", "parallel"),
        default_k=int(os.environ.get("HARNESS2_RECURSION_K") or h2_sec.get("default_k", 1)),
        max_tool_iterations=int(h2_sec.get("max_tool_iterations", 4)),
        enable_library_experience=bool(h2_sec.get("enable_library_experience", True)),
        vane_config_raw=vane_cfg,
    )


def get_bridge_secret() -> str:
    """Return optional shared Bearer secret used between Vane and Harness2."""
    return os.environ.get("HARNESS2_BRIDGE_SECRET", "").strip()
