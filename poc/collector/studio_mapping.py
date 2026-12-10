"""Project-local tool discovery, ordered mapping rules, and activity definitions."""

import hashlib
import time
import os
import re
from pathlib import Path
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import Field, StringConstraints, ValidationError, model_validator
from starlette.concurrency import run_in_threadpool

from . import office_config as office

router = APIRouter(prefix="/studio")
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,127}$")]
Selector = Annotated[str, StringConstraints(pattern=r"^(?:(?:type|tag):)?[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$")]
BUILTINS = ("read", "glob", "grep", "todowrite")


class Activity(office.StrictModel):
    id: Slug
    label: office.Text
    chat_verb: office.Text
    zone: Literal["office", "cleanroom"]
    places: Annotated[list[Selector], Field(max_length=256)]
    motion: Slug | None = None
    owner: Slug | None = None


class Definitions(office.StrictModel):
    activities: Annotated[list[Activity], Field(max_length=256)]

    @model_validator(mode="after")
    def unique(self):
        ids = {a.id for a in self.activities}
        if len(ids) != len(self.activities) or not office.ACTIVITY_LABELS.keys() <= ids:
            raise ValueError("활동 ID는 고유해야 하고 기본 활동은 유지해야 합니다.")
        return self


class DefinitionUpdate(Definitions):
    revision: str | None = None


class RuleUpdate(office.AdminMap):
    revision: str | None = None


def revision(rows):
    from .studio_store import json_bytes
    return hashlib.sha256(json_bytes(rows)).hexdigest()


def verify_revision(expected, rows):
    if expected is not None and expected != revision(rows):
        raise HTTPException(409, "다른 곳에서 설정을 변경했습니다. 이 화면을 다시 열어 최신 내용을 확인하세요.")


def activities_path():
    from .studio_store import data_dir
    return data_dir() / "activities.json"


def mapping_path():
    from .studio_store import data_dir
    return Path(os.getenv("AGENT_OFFICE_ACTIVITY_MAP") or data_dir() / "activity-map.json")


def read_activities():
    try:
        path = activities_path()
        if path.is_symlink():
            raise OSError()
        return Definitions.model_validate_json(path.read_bytes()).model_dump(exclude_none=True)["activities"]
    except FileNotFoundError:
        base, _, _ = office.catalog_defaults()
        return [{"id": row["id"], "label": row["label"], "chat_verb": row["label"],
                 "zone": "cleanroom" if row["requires_cleanroom"] else "office",
                 "places": [row["station"]]} for row in base]
    except (ValueError, OSError):
        raise HTTPException(503, "저장된 활동 파일의 목록, ID와 장소를 확인하세요.") from None


def scene_catalog(base):
    """Keep the legacy station fallback; the web resolves selectors against its live manifest."""
    if not activities_path().is_file():
        return [dict(row, chat_verb=row["label"], zone="cleanroom" if row["requires_cleanroom"] else "office",
                     places=[row["station"]]) for row in base]
    by_id = {item["id"]: item for item in base}
    catalog = []
    for activity in read_activities():
        clean = activity["zone"] == "cleanroom"
        fallback = "terminal" if clean else "other"
        station = by_id.get(activity["id"], by_id[fallback])
        if station["requires_cleanroom"] != clean:
            station = by_id[fallback]
        catalog.append({**station, **activity, "requires_cleanroom": clean})
    return catalog


def require_edit():
    if not office.editable():
        raise HTTPException(403, "설정이 읽기 전용입니다.")


async def body(request, model):
    size = 0
    chunks = []
    async for chunk in request.stream():
        size += len(chunk)
        if size > 256 * 1024:
            raise HTTPException(413, "설정 요청은 256 KiB 이하여야 합니다.")
        chunks.append(chunk)
    try:
        return model.model_validate_json(b"".join(chunks))
    except ValidationError:
        raise HTTPException(422, "설정 형식, 활동 ID와 필수 항목을 확인하세요.") from None


def fallback_tools(ring):
    from .studio_agents import source_agents
    from .studio_store import load_team
    team = load_team()
    servers = sorted(team.get("mcp", {}))
    prefixes = sorted(((re.sub(r"[^a-zA-Z0-9_-]", "_", s) + "_", s) for s in servers), reverse=True,
                      key=lambda pair: len(pair[0]))
    rows = {(None, name) for name in BUILTINS}
    for agent in source_agents(team):
        for name in agent.get("tools", []):
            if "*" in name:
                continue
            matched = next(((prefix, server) for prefix, server in prefixes if name.startswith(prefix)), None)
            rows.add((matched[1], name[len(matched[0]):]) if matched else (None, name))
    for _, event, _ in ring:
        name, server = event.get("tool_name"), event.get("mcp_server")
        if name and event.get("step_type") in ("tool", "retrieval"):
            if server:
                name = name.removeprefix(re.sub(r"[^a-zA-Z0-9_-]", "_", server) + "_")
            rows.add((server, name))
    return {"source": "fallback", "servers": sorted(set(servers) | {s for s, _ in rows if s}),
            "tools": [{"server": s, "tool": t, "description": ""} for s, t in
                      sorted(rows, key=lambda pair: (pair[0] or "", pair[1]))]}


# Only successful live discovery supplies descriptions for keyword matching.
# Cache by project/workspace so the 5s scene config poll never calls opencode.
_descriptions = {}


def description_key():
    from .studio_runtime import workspace_state
    return (str(activities_path().parent), workspace_state()["current"])


def tool_descriptions():
    return _descriptions.get(description_key(), {})


@router.get("/tools")
async def tools(request: Request):
    ask = request.app.state.ask
    if ask.url:
        key = description_key()
        try:
            async with httpx.AsyncClient(base_url=ask.url.rstrip("/") + "/", auth=ask.auth,
                                         trust_env=False, timeout=4) as client:
                result = await client.post("api/rpc/agent-office-tools/list", json={"input": {}},
                                           params={"location[directory]": key[1]})
                result.raise_for_status()
                inventory = result.json()["output"]
                servers = inventory["servers"]
                if not isinstance(servers, list) or not all(isinstance(s, str) for s in servers):
                    raise ValueError()
                rows = []
                for row in inventory["tools"]:
                    server, tool, description = row["server"], row["tool"], row["description"]
                    if ((server is not None and server not in servers) or not isinstance(tool, str)
                            or not isinstance(description, str)):
                        raise ValueError()
                    rows.append({"server": server, "tool": tool, "description": description[:480]})
                _descriptions[key] = {(row["server"] + ":" if row["server"] else "") + row["tool"]:
                                      row["description"] for row in rows}
                return {"source": "opencode", "servers": servers, "tools": rows}
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            _descriptions.pop(key, None)
    return await run_in_threadpool(fallback_tools, list(request.app.state.store.ring))


@router.get("/mapping")
def mapping():
    rows = office.load_rules(mapping_path(), {a["id"] for a in read_activities()})
    return {"rules": rows, "editable": office.editable(), "revision": revision(rows)}


@router.put("/mapping")
async def save_mapping(request: Request):
    require_edit()
    updated = await body(request, RuleUpdate)
    from .studio_store import team_lock
    with team_lock:
        ids = {a["id"] for a in read_activities()}
        if updated.revision is not None:
            verify_revision(updated.revision, office.load_rules(mapping_path(), ids))
        if any(rule.activity not in ids or not rule.match.strip()
               or rule.match.startswith("keyword:") and not rule.match[8:].strip() for rule in updated.rules):
            raise HTTPException(422, "규칙의 패턴과 활동을 확인하세요.")
        try:
            office.write_file(mapping_path(), (updated.model_dump_json(indent=2, exclude_none=True, exclude={"revision"}) + "\n").encode())
        except OSError:
            raise HTTPException(503, "도구 매핑 저장 경로를 확인하세요.") from None
    rows = updated.model_dump(exclude_none=True)["rules"]
    return {"rules": rows, "editable": True, "revision": revision(rows)}


@router.get("/activities")
def activities():
    from .studio_agents import selected_agents
    from .studio_store import load_team
    entries = read_activities()
    agents = selected_agents(load_team(), entries)
    owners = {activity: a["id"] for a in agents for activity in a.get("activities", [])}
    for entry in entries:
        entry.pop("owner", None)
        if entry["id"] in owners:
            entry["owner"] = owners[entry["id"]]
    return {"activities": entries, "agents": [a["id"] for a in agents], "editable": office.editable(),
            "revision": revision(entries)}


@router.put("/activities")
async def save_activities(request: Request):
    require_edit()
    payload = await body(request, DefinitionUpdate)
    updated = payload.model_dump(exclude_none=True)["activities"]
    return await run_in_threadpool(write_activities, updated, payload.revision)


def write_activities(updated, expected):
    from .studio_agents import save_activity_definitions
    from .studio_store import team_lock
    with team_lock:
        if expected is not None:
            verify_revision(expected, activities()["activities"])
        old_ids = {a["id"] for a in read_activities()}
        ids = {a["id"] for a in updated}
        if old_ids - ids and any(r["activity"] not in ids for r in office.load_rules(mapping_path(), old_ids)):
            raise HTTPException(422, "매핑에서 사용 중인 활동입니다. 해당 규칙을 먼저 변경하세요.")
        save_activity_definitions(updated)
    return activities()

_last_refresh = {}


async def office_scene_config(request, ring):
    snapshot = list(ring)
    config = await run_in_threadpool(office.config, snapshot)
    if request.app.state.ask.url and any(r["match"].startswith("keyword:") for r in config["mapping"]):
        key = description_key()
        now = time.monotonic()
        if now - _last_refresh.get(key, float("-inf")) > 30:
            _last_refresh[key] = now
            await tools(request)
            config["tool_descriptions"] = tool_descriptions()
            config["unmapped"] = office.unmatched_tools(snapshot, config["mapping"], config["tool_descriptions"])
    return config
