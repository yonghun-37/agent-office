import asyncio
import hmac
import json
import logging
import os
import re
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import (
    AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator,
)

from . import office_config, studio_agents, studio_mapping, studio_runtime, studio_sessions
from .ask import AskService, router as ask_router
from .office_layout import router as layout_router
from .team import router as team_router

Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]
TERMINAL = {"succeeded", "failed", "cancelled"}
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Summary = Annotated[str, StringConstraints(max_length=280)]
ToolKind = Literal["glossary", "catalog", "sql", "rag", "structure", "handoff"]
NonNegativeInt = Annotated[int, Field(ge=0)]
NonNegativeNumber = Annotated[float, Field(ge=0, allow_inf_nan=False)]
ArtifactText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class ArtifactMetrics(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    rows: NonNegativeInt | None = None
    rows_scanned: NonNegativeInt | None = None
    ms: NonNegativeNumber | None = None
    score: Annotated[float, Field(allow_inf_nan=False)] | None = None
    freshness_hours: NonNegativeNumber | None = None


class Artifact(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: ArtifactText
    title: ArtifactText
    items: Annotated[list[str], Field(max_length=6)] | None = None
    metrics: ArtifactMetrics | None = None
    sql: Annotated[str, StringConstraints(max_length=300)] | None = None
    error: Annotated[str, StringConstraints(max_length=160)] | None = None

    @model_validator(mode="before")
    @classmethod
    def limit_utf8_size(cls, value):
        if isinstance(value, dict):
            encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            if len(encoded) > 2048:
                raise ValueError("artifact exceeds 2048 UTF-8 bytes")
        return value

    @model_validator(mode="after")
    def limit_serialized_size(self):
        data = self.model_dump(mode="json", exclude_none=True)
        if len(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > 2048:
            raise ValueError("serialized artifact exceeds 2048 UTF-8 bytes")
        return self


class TodoProgress(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    total: NonNegativeInt
    completed: NonNegativeInt
    titles: Annotated[list[Annotated[str, StringConstraints(min_length=1, max_length=80)]],
                      Field(max_length=6)] | None = None

    @model_validator(mode="after")
    def valid_counts(self):
        if self.completed > self.total:
            raise ValueError("completed exceeds total")
        return self


class Speech(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["say", "report", "answer", "thinking"]
    text: Annotated[str, StringConstraints(min_length=1, max_length=1500)]
    streaming: bool = False

    @field_validator("text")
    @classmethod
    def clean_text(cls, text):
        # Preserve Markdown whitespace, including spaces at continuation boundaries.
        text = text.replace("\r\n", "\n").replace("\r", "\n")
        text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]", "", text)
        if not text:
            raise ValueError("speech text is empty")
        return text

    @model_validator(mode="after")
    def limit_thinking_text(self):
        if self.kind == "thinking" and len(self.text) > 200:
            raise ValueError("thinking text exceeds 200 characters")
        return self


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    schema_version: Literal[1]
    event_id: Identifier
    session_id: Identifier
    run_id: Identifier
    step_id: Identifier
    parent_step_id: Identifier | None = None
    parent_run_id: Identifier | None = None
    target_zone: Identifier | None = None
    role: Literal["analyst", "engineer"] | None = None
    seq: Annotated[int, Field(ge=0)] | None = None
    agent_id: Identifier
    step_type: Literal["turn", "thinking", "retrieval", "tool", "answer", "verify", "user_input",
                       "handoff", "report", "speech"]
    status: Literal["started", "running", "waiting", "succeeded", "failed", "cancelled"]
    tool_name: Identifier | None = None
    tool_call_id: Identifier | None = None
    tool_kind: ToolKind | None = None
    mcp_server: Identifier | None = None
    subagent_type: Identifier | None = None
    todo_progress: TodoProgress | None = None
    speech: Speech | None = None
    artifact: Artifact | None = None
    stage: Annotated[int, Field(ge=1, le=8)] | None = None
    label: Label | None = None
    summary: Summary | None = None
    occurred_at: AwareDatetime

    @field_validator("schema_version", mode="before")
    @classmethod
    def integer_version(cls, value):
        if type(value) is not int:
            raise ValueError("schema_version must be an integer")
        return value

    @field_validator("occurred_at", mode="before")
    @classmethod
    def parse_timestamp(cls, value):
        if isinstance(value, datetime):
            return value
        if isinstance(value, str):
            return datetime.fromisoformat(value)
        raise ValueError("occurred_at must be an ISO 8601 timestamp")

    @model_validator(mode="after")
    def validate_speech_step(self):
        if (self.step_type == "speech") != (self.speech is not None):
            raise ValueError("speech payload belongs on a speech step and is required there")
        return self


def frame(kind, payload, cursor=None):
    event_id = f"id: {cursor}\n" if cursor is not None else ""
    return f"{event_id}event: {kind}\ndata: {json.dumps(payload, ensure_ascii=False, separators=(',', ':'))}\n\n"


class RunTiming:
    """Constant-size timing summary, including events evicted from the SSE ring."""

    def __init__(self, event, arrived):
        self.first_occurred = self.last_occurred = event.occurred_at
        self.first_received = self.last_received = arrived
        self.starts_at_inlet = event.step_type == "turn" and event.status == "started"
        self.tail_start = self.tail_end = None
        self.ends_at_outlet = False
        self.spaced_gaps = 0
        self.tool_event_count = int(event.step_type == "tool")
        self.terminal_status = event.status if event.step_type == "turn" and event.status in TERMINAL else None
        self.terminal_elapsed_s = 0. if self.terminal_status else None

    def update(self, event, arrived):
        occurred = event.occurred_at
        self.first_occurred = min(self.first_occurred, occurred)
        self.last_occurred = max(self.last_occurred, occurred)
        if self.tail_start is None:
            self.tail_start = self.tail_end = occurred
        else:
            self.tail_start = min(self.tail_start, occurred)
            self.tail_end = max(self.tail_end, occurred)
        self.spaced_gaps += (arrived - self.last_received).total_seconds() >= 0.5
        self.tool_event_count += event.step_type == "tool"
        self.last_received = arrived
        self.ends_at_outlet = event.step_type == "turn" and event.status in TERMINAL
        if event.step_type == "turn" and event.status in TERMINAL:
            self.terminal_status = event.status
            self.terminal_elapsed_s = max(0., (arrived - self.first_received).total_seconds())

    def summary(self):
        return {
            "occurred_span_s": (self.last_occurred - self.first_occurred).total_seconds(),
            "received_span_s": max(0., (self.last_received - self.first_received).total_seconds()),
            "outlet_tail_span_s": (self.tail_end - self.tail_start).total_seconds()
            if self.starts_at_inlet and self.ends_at_outlet else None,
            "spaced_receive_gaps": self.spaced_gaps,
            "tool_event_count": self.tool_event_count,
            "terminal_status": self.terminal_status,
            "terminal_elapsed_s": self.terminal_elapsed_s,
        }


class EventStore:
    """All accesses run on one asyncio event loop, with no awaits during mutation."""

    def __init__(self, replay_size=512):
        self.epoch = uuid4().hex
        self.index = 0
        self.ring = deque(maxlen=replay_size)
        self.by_event = {}
        self.runs = {}
        self.changed = asyncio.Event()

    @property
    def cursor(self):
        return f"{self.epoch}:{self.index}"

    def append(self, event: Event):
        if event.event_id in self.by_event:
            return self.by_event[event.event_id]

        run = self.runs.setdefault(event.run_id, {
            "run_id": event.run_id, "session_id": event.session_id, "agent_id": event.agent_id,
            "seq": 0, "steps": {}, "open_tools": set(), "parallel_tools": False,
        })
        if (run["session_id"], run["agent_id"]) != (event.session_id, event.agent_id):
            raise HTTPException(409, "run_id already belongs to another session or agent")

        received_at = datetime.now(timezone.utc)
        if run["seq"]:
            run["timing"].update(event, received_at)
        else:
            run["timing"] = RunTiming(event, received_at)
        previous = run["steps"].get(event.step_id, {})
        run["seq"] += 1
        record = event.model_dump(mode="json")
        record["seq"] = run["seq"]
        if event.step_type == "speech" or (event.agent_id == "opencode" and event.step_type == "tool"):
            # Snapshots retain only the latest state. Keep the order in which steps began.
            record["first_seq"] = previous.get("first_seq", run["seq"])
            record["first_index"] = previous.get("first_index", self.index + 1)
        if event.speech is None:
            del record["speech"]
        else:
            record["speech"] = event.speech.model_dump(exclude_unset=True)
        if event.artifact is not None:
            record["artifact"] = event.artifact.model_dump(mode="json", exclude_none=True)
        for key in ("mcp_server", "subagent_type", "todo_progress"):
            if record[key] is None:
                del record[key]
                if key in previous:
                    record[key] = previous[key]
        if event.todo_progress is not None:
            record["todo_progress"] = event.todo_progress.model_dump(exclude_none=True)
        for key in ("tool_kind", "artifact", "stage"):
            if record[key] is None and not (key == "stage" and event.step_type == "turn"):
                record[key] = previous.get(key)
        has_finding = bool(event.summary) and event.step_type in {"thinking", "answer"}
        if event.role is None and "role" not in run and (has_finding or event.step_type == "handoff"):
            record["role"] = "analyst"
        for key in ("role", "parent_run_id"):
            if record[key] is not None:
                run[key] = record[key]
            record[key] = run.get(key)
        if record["role"] == "engineer":
            if event.target_zone is not None:
                run["target_zone"] = event.target_zone
            record["target_zone"] = run.get("target_zone")
        elif (event.step_type == "handoff" or record["tool_kind"] == "structure") and event.target_zone is None:
            record["target_zone"] = previous.get("target_zone")

        if record["role"] == "analyst" and has_finding:
            run["finding"] = record
        if event.step_type == "report":
            for key in ("label", "summary"):
                if record[key] is None:
                    record[key] = previous.get(key)
        run["steps"][event.step_id] = record
        if event.step_type == "tool":
            open_tools = run["open_tools"]
            if event.status in TERMINAL:
                open_tools.discard(event.step_id)
            else:
                open_tools.add(event.step_id)
            run["parallel_tools"] = bool(open_tools) and (run["parallel_tools"] or len(open_tools) > 1)

        self.by_event[event.event_id] = record
        self.index += 1
        self.ring.append((self.index, record, received_at.isoformat()))
        self.changed.set()
        self.changed = asyncio.Event()
        return record

    def snapshot(self):
        return {
            "runs": [
                {
                    "run_id": run["run_id"], "session_id": run["session_id"],
                    "agent_id": run["agent_id"], "seq": run["seq"],
                    "parallel_tools": run["parallel_tools"], "steps": list(run["steps"].values()),
                    **{key: run[key] for key in ("role", "parent_run_id", "target_zone", "finding") if key in run},
                }
                for run in self.runs.values()
            ],
            "recent": [record for _, record, _ in list(self.ring)[-16:]],
        }

    def debug_runs(self):
        recent = dict.fromkeys(record["run_id"] for _, record, _ in reversed(self.ring))
        return {"runs": [
            {"run_id": run_id, "event_count": self.runs[run_id]["seq"], **self.runs[run_id]["timing"].summary()}
            for run_id in recent
        ]}

    def can_replay(self, index):
        oldest = self.ring[0][0] if self.ring else self.index + 1
        return oldest - 1 <= index <= self.index

    def read_cursor(self, last_id):
        if last_id and last_id.startswith(f"{self.epoch}:"):
            try:
                index = int(last_id.split(":", 1)[1])
            except ValueError:
                return None
            if self.can_replay(index):
                return index
        return None

    async def stream(self, last_id):
        index = self.read_cursor(last_id)
        snapshot_index = self.index
        # A reconnect receives current state immediately, then catch-up frames for its prior cursor.
        yield frame("snapshot", self.snapshot(), self.cursor if index is None else None)
        if index is None:
            index = snapshot_index

        while True:
            if not self.can_replay(index):
                index = self.index
                yield frame("snapshot", self.snapshot(), self.cursor)
                continue

            if index < self.index:
                pending = [entry for entry in self.ring if entry[0] > index]
                for index, record, received_at in pending:
                    yield frame(
                        "delta", {"event": record, "replay": index <= snapshot_index, "received_at": received_at},
                        f"{self.epoch}:{index}",
                    )
                continue

            try:
                await asyncio.wait_for(self.changed.wait(), timeout=15)
            except asyncio.TimeoutError:
                yield ": ping\n\n"


class CachedStaticFiles(StaticFiles):
    """Revalidate public files; cache only Vite assets with content hashes."""

    _hashed_asset = re.compile(r"-[A-Za-z0-9_-]{8,}\.")

    def file_response(self, path, stat_result, scope, status_code=200):
        response = super().file_response(path, stat_result, scope, status_code)
        request_path = scope.get("path", "")
        filename = Path(request_path).name
        if request_path.startswith("/assets/") and self._hashed_asset.search(filename):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
        return response


@asynccontextmanager
async def lifespan(application):
    try:
        office_config.seed_default_map()
    except OSError:
        # Ingestion and SSE stay available when the display configuration needs repair.
        logging.getLogger(__name__).warning("기본 활동 매핑 파일을 만들 수 없습니다. 경로와 쓰기 권한을 확인하세요.")
    try:
        yield
    finally:
        await application.state.ask.shutdown()


app = FastAPI(title="Agent Office Collector", lifespan=lifespan)
app.state.ask = AskService()
app.include_router(ask_router)
app.include_router(team_router)
app.include_router(layout_router)
for studio_router in (studio_agents.router, studio_mapping.router, studio_runtime.router, studio_sessions.router):
    app.include_router(studio_router)


@app.exception_handler(RequestValidationError)
async def invalid_input(request, error):
    if request.url.path.startswith("/studio/"):
        # FastAPI's default error includes the rejected field value.
        return JSONResponse({"detail": "입력 형식이나 필수 항목을 확인하세요."}, status_code=422)
    return await request_validation_exception_handler(request, error)


def admin_authorized(headers):
    expected = os.getenv("AGENT_OFFICE_ADMIN_TOKEN", "")
    return not expected or hmac.compare_digest(
        headers.get("x-admin-token", "").encode("latin-1"), expected.encode("utf-8")
    )


@app.middleware("http")
async def admin_access(request, call_next):
    path = request.url.path
    if path in {"/admin", "/admin/"} and not admin_authorized(request.headers):
        return FileResponse(Path(__file__).with_name("admin-login.html"), status_code=401,
                            headers={"Cache-Control": "no-store"})
    if path.startswith(("/office/", "/studio/")) and request.method in {"PUT", "POST", "DELETE"}:
        if not admin_authorized(request.headers):
            return JSONResponse({"detail": "관리자 토큰을 확인하세요."}, status_code=401,
                                headers={"Cache-Control": "no-store"})
        preview = request.method == "POST" and path == "/studio/agents/preview"
        if not preview and not office_config.editable():
            return JSONResponse({"detail": "오피스 설정이 읽기 전용입니다."}, status_code=403)
    if path.startswith("/studio/"):
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            if origin and origin != str(request.base_url).rstrip("/") and origin not in origins:
                return JSONResponse({"detail": "같은 출처에서 설정을 변경하세요."}, status_code=403)
            if request.method in {"POST", "PUT"} and request.headers.get("content-type", "").split(";")[0] != "application/json":
                return JSONResponse({"detail": "JSON 요청이 필요합니다."}, status_code=415)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response
    return await call_next(request)

origins = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=None if origins else r"http://(localhost|127\.0\.0\.1):\d+",
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Last-Event-ID", "X-Ask-Token", "X-Admin-Token", "If-Match"],
    expose_headers=["ETag", "X-Office-Editable"],
)
replay_size = int(os.getenv("RING_SIZE", "512"))
if replay_size < 1:
    raise ValueError("RING_SIZE must be positive")
store = EventStore(replay_size=replay_size)
app.state.store = store


@app.get("/healthz")
async def health():
    return {"ok": True}


@app.post("/events")
async def post_event(event: Event):
    record = store.append(event)
    app.state.ask.progress(record)
    return record


@app.get("/office/config")
async def get_office_config(request: Request):
    return await studio_mapping.office_scene_config(request, store.ring)


@app.put("/office/config")
async def put_office_config(request: Request):
    if not office_config.editable():
        raise HTTPException(403, "오피스 설정이 읽기 전용입니다.")
    update = await office_config.read_update(request)
    return await asyncio.to_thread(office_config.config, list(store.ring), update)


@app.get("/debug/runs")
async def debug_runs():
    return store.debug_runs()


@app.get("/stream")
async def stream(last_event_id: Annotated[str | None, Header()] = None):
    return StreamingResponse(
        store.stream(last_event_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


dist = Path(__file__).resolve().parents[1] / "web" / "dist"


@app.api_route("/admin", methods=["GET", "HEAD"], include_in_schema=False)
@app.api_route("/admin/", methods=["GET", "HEAD"], include_in_schema=False)
async def admin_page(request: Request):
    headers = {"Cache-Control": "no-store"}
    # Vite checks access here before transforming its own dev/preview index.
    if request.method == "HEAD":
        return Response(status_code=204, headers=headers)
    index = dist / "index.html"
    if not index.is_file():
        raise HTTPException(503, "웹 앱을 먼저 빌드하세요.")
    return FileResponse(index, headers=headers)


if dist.is_dir():
    app.mount("/", CachedStaticFiles(directory=dist, html=True), name="web")
