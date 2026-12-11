"""Pydantic v2 bridge contracts shared with Vane (apps/vane)."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class ModelConfig(BaseModel):
    providerType: str
    providerId: str
    modelKey: str
    baseURL: str | None = None
    apiKey: str | None = None
    embeddingProviderId: str | None = None
    embeddingModelKey: str | None = None


class ChatMessageTurn(BaseModel):
    role: Literal["user", "assistant", "system"]
    content: str


class VaneCitation(BaseModel):
    index: int = Field(ge=1)
    title: str
    url: str
    content: str
    score: float | None = None
    sourceType: Literal["web", "academic", "discussions", "uploads", "scrape"] = "web"


class VaneSearchToolRequest(BaseModel):
    queries: list[str] = Field(default_factory=list)
    sources: list[Literal["web", "academic", "discussions"]] = Field(default_factory=lambda: ["web"])
    mode: Literal["speed", "balanced", "quality"] = "balanced"
    fileIds: list[str] = Field(default_factory=list)
    urls: list[str] = Field(default_factory=list)
    topK: int = Field(default=8, ge=1, le=20)
    embeddingProviderId: str | None = None
    embeddingModelKey: str | None = None


class VaneSearchToolResponse(BaseModel):
    ok: bool
    toolName: str
    results: list[VaneCitation] = Field(default_factory=list)
    latencyMs: float
    error: str | None = None


class HarnessExecuteRequest(BaseModel):
    chatId: str = Field(min_length=1)
    messageId: str = Field(min_length=1)
    query: str = Field(min_length=1)
    standaloneQuery: str | None = None
    history: list[ChatMessageTurn] = Field(default_factory=list)
    sources: list[Literal["web", "academic", "discussions"]] = Field(default_factory=lambda: ["web"])
    fileIds: list[str] = Field(default_factory=list)
    recursionMode: Literal["parallel", "sequential", "direct"] = "parallel"
    k: int = Field(default=1, ge=1, le=4)
    enableWebSearch: bool = True
    systemInstructions: str | None = None
    modelConfig: ModelConfig
    vaneCallbackUrl: str | None = None


HarnessEventType = Literal[
    "phase",
    "reasoning",
    "tool_call",
    "tool_result",
    "candidate",
    "selection",
    "text",
    "sources",
    "trajectory",
    "done",
    "error",
]


class HarnessStreamEvent(BaseModel):
    type: HarnessEventType
    runId: str
    timestamp: str
    phase: str | None = None
    content: str | None = None
    toolName: str | None = None
    toolArgs: dict[str, Any] | None = None
    citations: list[VaneCitation] = Field(default_factory=list)
    metadata: dict[str, Any] | None = None


class TrajectoryRecord(BaseModel):
    runId: str
    chatId: str
    messageId: str
    recursionMode: str
    k: int
    status: Literal["running", "completed", "error"]
    trajectoryDir: str
    steps: list[dict[str, Any]] = Field(default_factory=list)
    citations: list[VaneCitation] = Field(default_factory=list)
    adoptedHarness: dict[str, Any] | None = None
    experience: dict[str, Any] | None = None
    finalAnswer: str | None = None
    startedAt: str
    completedAt: str | None = None
