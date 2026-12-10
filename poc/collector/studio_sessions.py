"""Session history projected from the public office stream and OpenCode session IDs."""
import asyncio

import httpx
from fastapi import APIRouter, HTTPException, Request

router = APIRouter(prefix="/studio")


async def upstream_sessions(service):
    if not service.url:
        return "unconfigured", {}
    try:
        async with httpx.AsyncClient(base_url=service.url + "/", auth=service.auth,
                                     timeout=3, trust_env=False) as client:
            listing, active = await asyncio.gather(
                client.get("api/session", params={"limit": 40}), client.get("api/session/active"))
            listing.raise_for_status()
            active.raise_for_status()
            running = active.json()["data"]
            sessions = {}
            for item in listing.json()["data"][:40]:
                sid = item["id"]
                if isinstance(sid, str):
                    status = "running" if sid in running else item.get("outcome")
                    sessions[sid] = status if status in {"running", "succeeded", "failed", "cancelled"} else "idle"
            return "online", sessions
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return "offline", {}


@router.get("/sessions")
async def sessions(request: Request):
    health, upstream = await upstream_sessions(request.app.state.ask)
    ring = request.app.state.store.ring
    items = {}
    logs = []
    for _, event, received in reversed(ring):
        if event["agent_id"] != "opencode":
            continue
        sid = event["session_id"]
        if sid not in items:
            items[sid] = {"id": sid, "status": upstream.get(sid, "unknown"), "latest": received,
                          "events": 0, "partial": True}
        entry = items[sid]
        entry["events"] += 1
        if event["step_type"] == "turn":
            if entry["status"] == "unknown":
                entry["status"] = event["status"]
            if event["status"] == "started":
                entry["partial"] = False
        if len(logs) < 40:
            logs.append({"time": received, "type": event["step_type"], "status": event["status"], "session": sid})
    for sid, status in upstream.items():
        items.setdefault(sid, {"id": sid, "status": status, "latest": None, "events": 0, "partial": False})
    return {"collector": "online", "opencode": health, "sessions": list(items.values())[:80], "logs": logs}


@router.get("/replay")
async def replay(request: Request, session: str):
    events = [event for _, event, _ in request.app.state.store.ring
              if event["session_id"] == session and event["agent_id"] == "opencode"]
    if not events:
        raise HTTPException(404, "재생할 이벤트가 만료되었습니다.")
    return {"events": events}
