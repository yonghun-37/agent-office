"""Owned root session metadata and the private team-chat conversation API."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, StringConstraints

from .office_config import write_file
from .studio_store import data_dir, json_bytes

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/conversations")
LOST = "opencode에서 이 대화를 찾을 수 없습니다. 새 대화를 시작하세요."


def now():
    return datetime.now(timezone.utc)


def session_path(sid):
    return "api/session/" + quote(sid, safe="")


class ConversationIndex:
    """Read and atomically replace a small index on the single collector event loop."""

    def __init__(self):
        self.path = data_dir() / "conversations.json"

    def rows(self):
        try:
            return {row["id"]: row for row in json.loads(self.path.read_bytes())}
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, TypeError, KeyError):
            raise HTTPException(503, "대화 목록 파일을 확인하세요.") from None

    def get(self, sid):
        row = self.rows().get(sid)
        if row is None:
            raise HTTPException(404, "등록된 대화가 없습니다. 새 대화를 시작하세요.")
        return row

    def save(self, rows):
        try:
            write_file(self.path, json_bytes(list(rows.values())))
        except OSError:
            raise HTTPException(503, "대화 목록을 저장할 수 없습니다.") from None

    def add(self, sid, title):
        stamp = now().isoformat()
        rows = self.rows()
        rows[sid] = dict(id=sid, title=title or "새 대화", created=stamp, updated=stamp, last_lot=None)
        self.save(rows)

    def update(self, sid, **fields):
        rows = self.rows()
        row = rows.get(sid)
        if row is None:
            raise HTTPException(404, LOST)
        if any(row.get(k) != v for k, v in fields.items()):
            row.update(fields)
            self.save(rows)
        return row

    def remove(self, sid):
        rows = self.rows()
        if sid in rows:
            del rows[sid]
            self.save(rows)


async def authorized(request: Request, response: Response, x_ask_token: Annotated[str | None, Header()] = None):
    service = request.app.state.ask
    service.authorize(x_ask_token)
    response.headers["Cache-Control"] = "no-store"
    return service


Service = Annotated[object, Depends(authorized)]


@contextmanager
def reserve(service, sid):
    service.claim(sid)
    try:
        yield
    finally:
        service.busy.discard(sid)


@asynccontextmanager
async def upstream(service):
    try:
        async with httpx.AsyncClient(base_url=service.url + "/", auth=service.auth,
                                     trust_env=False, timeout=30) as client:
            yield client
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 409:
            raise HTTPException(409, "대화를 처리 중입니다. 잠시 후 다시 시도하세요.") from None
        raise HTTPException(502, "opencode에서 대화를 처리할 수 없습니다.") from None
    except (httpx.HTTPError, ValueError, KeyError, TypeError, TimeoutError):
        raise HTTPException(502, "opencode에서 대화 정보를 확인할 수 없습니다.") from None


async def session_info(client, sid):
    response = await client.get(session_path(sid))
    if response.status_code == 404:
        raise HTTPException(410, LOST)
    response.raise_for_status()
    return response.json()["data"]


async def detail(service, client, sid):
    before = service.index.get(sid)
    info = await session_info(client, sid)
    messages = session_path(sid) + "/message"

    async def latest(kind):
        # Compaction can fail after a previous successful one. Find the last actual
        # context boundary, including across opencode's opaque cursor pages.
        params = {"type": kind, "order": "desc", "limit": 1 if kind == "assistant" else 8}
        while True:
            response = await client.get(messages, params=params)
            response.raise_for_status()
            page = response.json()
            for row in page["data"]:
                if kind == "assistant" or row.get("status") == "completed":
                    return row
            cursor = page.get("cursor", {}).get("next")
            if not cursor or kind == "assistant":
                return {}
            params = {"type": kind, "cursor": cursor, "limit": 8}

    assistant, compact = await asyncio.gather(latest("assistant"), latest("compaction"))
    model = assistant.get("model") or info.get("model")
    directory = info.get("location", {}).get("directory")
    params = {"location[directory]": directory} if directory else {}
    model_response = await client.get("api/model" if model else "api/model/default", params=params)
    model_response.raise_for_status()
    catalog = model_response.json().get("data")
    if model:
        found = next((m for m in catalog if m["providerID"] == model["providerID"] and m["id"] == model["id"]), {})
    else:
        found = catalog or {}
    tokens = assistant.get("tokens")
    used = None
    # A completed compaction invalidates the old provider measurement until the next step.
    if tokens and (not compact or assistant["time"]["created"] > compact["time"]["created"]):
        used = (tokens["input"] + tokens["output"] + tokens["reasoning"]
                + tokens["cache"]["read"] + tokens["cache"]["write"])
    current = service.index.get(sid)
    if info.get("title") and current == before:
        current = service.index.update(sid, title=info["title"])
    return {**current, "context": {"used": used, "limit": found.get("limit", {}).get("context"),
                                    "auto_compacted": compact.get("reason") == "auto"}}


@router.get("")
async def conversations(service: Service):
    return {"conversations": sorted(service.index.rows().values(), key=lambda row: row["updated"], reverse=True)}


@router.get("/{sid}")
async def conversation(sid: str, service: Service):
    async with upstream(service) as client:
        return await detail(service, client, sid)


class Rename(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


@router.patch("/{sid}")
async def rename(sid: str, body: Rename, service: Service):
    with reserve(service, sid):
        async with upstream(service) as client:
            result = await client.patch(session_path(sid), json={"title": body.title})
            if result.status_code == 404:
                raise HTTPException(410, LOST)
            result.raise_for_status()
            return service.index.update(sid, title=body.title, updated=now().isoformat())


async def remove(service, client, sid):
    result = await client.delete(session_path(sid))
    # An already-removed upstream root can still be removed from our picker.
    if result.status_code != 404:
        result.raise_for_status()
    service.index.remove(sid)


@router.delete("/{sid}")
async def delete(sid: str, service: Service):
    with reserve(service, sid):
        async with upstream(service) as client:
            await remove(service, client, sid)
    return {"ok": True}


@router.post("/{sid}/summarize")
async def summarize(sid: str, service: Service):
    with reserve(service, sid):
        async with upstream(service) as client:
            result = await client.post(session_path(sid) + "/compact", json={})
            if result.status_code == 404:
                raise HTTPException(410, LOST)
            result.raise_for_status()
            compact_id = result.json()["data"]["id"]
            await service.wait(client, sid, timeout=service.timeout)
            projected = await client.get(session_path(sid) + "/message/" + quote(compact_id, safe=""))
            projected.raise_for_status()
            msg = projected.json()["data"]
            if msg.get("type") != "compaction" or msg.get("status") != "completed":
                raise HTTPException(502, "opencode에서 대화를 요약하지 못했습니다.")
            service.index.update(sid, updated=now().isoformat())
            return await detail(service, client, sid)


async def cleanup_expired(service):
    cutoff = (now() - timedelta(days=service.retention_days)).isoformat()
    async with upstream(service) as client:
        for sid, candidate in service.index.rows().items():
            if candidate["updated"] >= cutoff or sid in service.busy:
                continue
            row = service.index.rows().get(sid)
            if row and row["updated"] < cutoff:
                with reserve(service, sid):
                    try:
                        await remove(service, client, sid)
                    except httpx.HTTPError:
                        logger.warning("만료된 대화 삭제 실패: %s", sid)


async def retention_loop(service):
    while True:
        if service.enabled:
            try:
                await cleanup_expired(service)
            except HTTPException:
                logger.warning("대화 보존 기간 정리에 실패했습니다.")
        await asyncio.sleep(86400)
