"""Editable team documents and their public projections for the office scene."""
import hashlib
import json
import re
from copy import deepcopy
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field, StringConstraints, ValidationError, field_validator
from starlette.concurrency import run_in_threadpool

from . import office_config
from .studio_store import ROOT, data_dir, generator, json_bytes, load_team, publish, team_lock

router = APIRouter(prefix="/studio/agents")
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,127}$")]
MAX_REQUEST = 1024 * 1024


class Agent(office_config.StrictModel):
    id: Slug
    name: str = ""
    role: Literal["leader", "subagent"]
    description: str = Field(default="", max_length=4000)
    model: Slug
    tools: list[str]
    delegates_to: list[Slug] = Field(default_factory=list)
    character: Slug = "generic"
    suit: Slug = "generic-suit"
    activities: list[Slug] = Field(default_factory=list)
    prompt: str = Field(default="", max_length=120000)
    allow_write: bool = False
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1)

    @field_validator("name")
    @classmethod
    def display_name(cls, value):
        return office_config.Choice.display_name(value) or ""


_source_cache = None


def source_stamp(team):
    """Include inline prompt sources and hand-edited Markdown in the validated projection."""
    stamp = [str(data_dir()), hashlib.sha256(json_bytes(team)).digest()]
    sources = team.get("agents")
    if not isinstance(sources, dict):
        return tuple(stamp)
    for id_, source in sources.items():
        if isinstance(source, str) and source == f"agents/{id_}.md" and re.fullmatch(r"[a-z0-9][a-z0-9_-]*", id_):
            base, ref = data_dir(), source
        elif isinstance(source, dict) and isinstance(source.get("prompt"), str):
            base, ref = ROOT, source["prompt"]
        else:
            continue
        path = Path(ref)
        if path.is_absolute() or path.suffix != ".md" or any(p in (".git", "..") or ".env" in p for p in path.parts):
            continue
        try:
            real = (base / path).resolve(strict=True)
            parts = real.relative_to(base.resolve()).parts
            if real.suffix != ".md" or any(p == ".git" or ".env" in p for p in parts):
                continue
            st = real.stat()
            stamp.append((str(real), st.st_dev, st.st_ino, st.st_mtime_ns, st.st_ctime_ns, st.st_size))
        except (OSError, RuntimeError, ValueError):
            stamp.append(None)
    return tuple(stamp)


def source_agents(team=None):
    global _source_cache
    with team_lock:
        team = load_team() if team is None else team
        stamp = source_stamp(team)
        if _source_cache is None or stamp != _source_cache[0]:
            _source_cache = (stamp, generator("read", team))
        agents = deepcopy(_source_cache[1])
    for agent in agents:
        # Older inline agents may have been dressed and named in the existing team panel.
        agent.setdefault("name", "")
        agent.setdefault("character", "leader" if agent["role"] == "leader" else "generic")
        agent.setdefault("suit", agent["character"] + "-suit")
        for field in ("activities", "delegates_to"):
            agent.setdefault(field, [])
        agent.setdefault("description", "")
        agent.setdefault("allow_write", False)
    return agents


def wardrobe():
    web = ROOT / "poc/web"
    manifest_path = web / "public/manifest.json"
    if not manifest_path.exists():
        manifest_path = web / "dist/manifest.json"
    manifest = json.loads(manifest_path.read_bytes())
    slots = manifest["team"]["members"] + manifest.get("spare_members", [])
    names = {m["id"]: m["label"] for m in slots}
    costumes = manifest["characters"]
    roles = [{"id": key, "label": names.get(key) or costume.get("label") or key, "suit": key + "-suit"}
             for key, costume in costumes.items() if key + "-suit" in costumes]
    return roles, {m["id"] for m in manifest["team"]["members"]}


def choice_key(id_, primary, permanent):
    if id_ == primary:
        return "leader"
    return ("agent:" if id_ in permanent else "") + id_


def migrate_appearances(files, before, after, roles):
    """The office's leader slot is stable even when two people exchange roles."""
    moved = {id_: key for id_, key in before.items() if key != after.get(id_)}
    if not moved:
        return
    path = office_config.chosen_path("AGENT_OFFICE_OFFICE_CONFIG", "office-config.json")
    try:
        choices = office_config.Choices.model_validate_json(path.read_bytes()).model_dump(exclude_none=True, exclude_unset=True)["choices"]
    except FileNotFoundError:
        return
    except (OSError, ValueError):
        raise HTTPException(503, "저장된 오피스 설정을 확인하세요.") from None
    looks = {}
    for id_, key in moved.items():
        source = choices.get(key, {})
        appearance = {k: source.pop(k) for k in ("avatar", "gowning") if k in source}
        if appearance:
            looks[id_] = appearance
    if not looks:
        return
    for id_, appearance in looks.items():
        if id_ in after:
            choices.setdefault(after[id_], {"role": roles[id_], "activities": []}).update(appearance)
    document = json_bytes({"choices": choices})
    if len(document) > office_config.MAX_BODY:
        raise HTTPException(413, "오피스 설정은 64 KiB 이하여야 합니다.")
    files[path] = document


def selected_agents(team, definitions, legacy=None):
    from .studio_mapping import activities_path
    agents = source_agents(team)
    _, permanent = wardrobe()
    if legacy is None and all(isinstance(ref, str) for ref in team["agents"].values()):
        legacy = {}
    if legacy is None:
        try:
            path = office_config.chosen_path("AGENT_OFFICE_OFFICE_CONFIG", "office-config.json")
            legacy = office_config.Choices.model_validate_json(path.read_bytes()).model_dump()["choices"]
        except FileNotFoundError:
            _, legacy, _ = office_config.catalog_defaults()
        except (OSError, ValidationError):
            raise HTTPException(503, "저장된 팀 구성 파일을 확인하세요.") from None
    for a in agents:
        source = team["agents"][a["id"]]
        if isinstance(source, dict):
            choice = legacy.get(choice_key(a["id"], team["default_agent"], permanent), {})
            if "name" not in source and choice.get("name"):
                a["name"] = choice["name"]
            if "character" not in source and choice.get("role"):
                a["character"] = choice["role"]
                a["suit"] = source.get("suit", choice["role"] + "-suit")
            if "activities" not in source and "activities" in choice:
                a["activities"] = choice["activities"]
    activity_file = activities_path()
    if activity_file.exists():
        # Both text editors and the layout API can change ownership. Read the newest
        # source for each agent, and keep exactly one owner during a manual transfer.
        published = activity_file.stat().st_mtime_ns
        owners = {d["id"]: d["owner"] for d in definitions if d.get("owner")}
        known = {d["id"] for d in definitions}
        edited = []
        for a in agents:
            ref = team["agents"][a["id"]]
            if isinstance(ref, str):
                changed = (data_dir() / ref).stat().st_mtime_ns
                if changed > published:
                    edited.append((changed, a["id"], a["activities"]))
        for _, agent_id, assigned in sorted(edited):
            if not set(assigned) <= known:
                raise HTTPException(422, "에이전트 파일에 등록되지 않은 활동이 있습니다.")
            owners = {k: v for k, v in owners.items() if v != agent_id}
            owners.update({activity: agent_id for activity in assigned})
        for a in agents:
            a["activities"] = [d["id"] for d in definitions if owners.get(d["id"]) == a["id"]]
    return agents


def office_team(choices):
    from .studio_mapping import read_activities
    with team_lock:
        if not (data_dir() / "team.json").exists():
            return choices, None
        team = load_team()
        agents = selected_agents(team, read_activities(), choices)
        _, permanent = wardrobe()
        projected = {}
        for a in agents:
            key = choice_key(a["id"], team["default_agent"], permanent)
            projected[key] = {"role": a["character"], "suit": a["suit"],
                              "activities": a["activities"], "name": a["name"] or a["id"]}
            for field in ("avatar", "recolor", "gowning"):
                if field in choices.get(key, {}):
                    projected[key][field] = choices[key][field]
        roster = {"default_agent": team["default_agent"], "agents": [{
            "name": a["id"], "role": a["role"], "model_alias": a["model"],
            "model_id": team["models"][a["model"]], "tools": a["tools"], "delegates_to": a["delegates_to"]
        } for a in agents]}
        return projected, roster


def agent_prompts():
    from .studio_runtime import SENSITIVE
    credential = re.compile(r"(?:authorization|api[_-]?key|password|cookie)[\"']?\s*[:=]\s*\S+|\{(?:env|file):", re.I)
    prompts = []
    for path in sorted((ROOT / "opencode/agents").glob("*.prompt.md")):
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 256 * 1024:
            continue
        body = path.read_text(encoding="utf8")
        if SENSITIVE.search(body) or credential.search(body):
            continue
        prompts.append({"path": "opencode/agents/" + path.name, "label": path.stem, "text": body})
    return prompts


def revision(agents):
    return hashlib.sha256(json_bytes(agents)).hexdigest()


def list_agents():
    from .studio_mapping import read_activities
    with team_lock:
        team = load_team()
        definitions = read_activities()
        agents = selected_agents(team, definitions)
        roles, permanent = wardrobe()
        return dict(agents=agents, models=list(team["models"]), characters=roles, available_desks=max(len(permanent), len(agents)),
                    unseated=[],
                    prompts=agent_prompts(), revision=revision(agents), editable=office_config.editable(),
                    activities=[{"id": d["id"], "label": d["label"]} for d in definitions])


def save(agents, definitions, preview=None):
    from .studio_mapping import activities_path
    team = load_team()
    original = team["agents"]
    original_leader = team["default_agent"]
    team["agents"] = {}
    bodies = {}
    owners = {}
    roles, permanent = wardrobe()
    costumes = {c["id"] for c in roles}
    suits = {c["suit"] for c in roles}
    activity_ids = {d["id"] for d in definitions}
    try:
        parsed = [Agent.model_validate(a) for a in agents]
    except ValidationError as exc:
        loc = exc.errors(include_input=False, include_url=False)[0]["loc"]
        field = next((f for f in Agent.model_fields if f in loc), None)
        raise HTTPException(422, f"에이전트 {field or '정의'} 값을 확인하세요.") from None
    for a in parsed:
        if a.id in team["agents"]:
            raise HTTPException(422, "에이전트 ID는 서로 달라야 합니다.")
        if a.character not in costumes or a.suit not in suits:
            raise HTTPException(422, "목록에서 캐릭터와 방진복을 선택하세요.")
        if any(v not in activity_ids for v in a.activities):
            raise HTTPException(422, "활동 목록에 있는 활동을 선택하세요.")
        for activity in a.activities:
            if activity in owners:
                raise HTTPException(422, "활동은 한 팀원에게만 배정할 수 있습니다.")
            owners[activity] = a.id
        if a.role == "leader":
            team["default_agent"] = a.id
        team["agents"][a.id] = a.model_dump(exclude={"id", "prompt"}, exclude_none=True)
        if not a.name:
            del team["agents"][a.id]["name"]
        bodies[a.id] = a.prompt
    if preview is not None:
        if preview not in team["agents"]:
            raise HTTPException(422, "효과를 확인할 에이전트를 선택하세요.")
        return generator("preview", team, bodies=bodies, id=preview)
    generator("check", team, bodies=bodies)
    base = data_dir()
    files = {}
    for id_, metadata in list(team["agents"].items()):
        ref = f"agents/{id_}.md"
        # JSON values are valid YAML scalars and flow sequences. The body stays byte-for-byte editable.
        header = "\n".join(k + ": " + json.dumps(v, ensure_ascii=False) for k, v in metadata.items())
        document = ("---\n" + header + "\n---\n" + bodies[id_]).encode()
        if len(document) > 256 * 1024:
            raise HTTPException(413, "에이전트 Markdown 파일은 256 KiB 이내로 입력하세요.")
        files[base / ref] = document
        team["agents"][id_] = ref
    for id_, ref in original.items():
        if id_ not in team["agents"] and isinstance(ref, str) and ref == f"agents/{id_}.md" and re.fullmatch(r"[a-z0-9][a-z0-9_-]*", id_):
            files[base / ref] = None
    normalized = [{k: v for k, v in d.items() if k != "owner"} for d in definitions]
    for d in normalized:
        if d["id"] in owners:
            d["owner"] = owners[d["id"]]
    files[activities_path()] = json_bytes({"activities": normalized})
    files[base / "team.json"] = json_bytes(team)
    old_keys = {id_: choice_key(id_, original_leader, permanent) for id_ in original}
    new_keys = {a.id: choice_key(a.id, team["default_agent"], permanent) for a in parsed}
    migrate_appearances(files, old_keys, new_keys, {a.id: a.character for a in parsed})
    publish(files)


def save_activity_definitions(definitions):
    with team_lock:
        team = load_team()
        ids = set(team["agents"])
        if any(d.get("owner") and d["owner"] not in ids for d in definitions):
            raise HTTPException(422, "담당자는 팀에 등록된 에이전트를 선택하세요.")
        from .studio_mapping import activities_path, read_activities
        agents = selected_agents(team, read_activities())
        current = {id_: a["id"] for a in agents for id_ in a["activities"]}
        requested = {d["id"]: d["owner"] for d in definitions if d.get("owner")}
        if current == requested:
            publish({activities_path(): json_bytes({"activities": definitions})})
            return
        for a in agents:
            a["activities"] = [d["id"] for d in definitions if d.get("owner") == a["id"]]
        save(agents, definitions)


async def input_body(request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_REQUEST:
            raise HTTPException(413, "팀 설정은 1 MiB 이내로 입력하세요.")
        data.extend(chunk)
    try:
        payload = json.loads(data)
        if not isinstance(payload, dict) or not isinstance(payload.get("agents"), list):
            raise ValueError()
        return payload
    except (ValueError, UnicodeError):
        raise HTTPException(422, "팀원의 JSON 목록을 확인하세요.") from None


def edit(payload, preview=False):
    from .studio_mapping import read_activities
    with team_lock:
        definitions = read_activities()
        if payload.get("revision") and payload["revision"] != revision(selected_agents(load_team(), definitions)):
            raise HTTPException(409, "다른 곳에서 팀 구성이 바뀌었습니다. 다시 열고 변경해 주세요.")
        if preview:
            if not isinstance(payload.get("id"), str):
                raise HTTPException(422, "미리 볼 팀원을 선택하세요.")
            return save(payload["agents"], definitions, payload["id"])
        save(payload["agents"], definitions)
        return list_agents()


@router.get("")
def get_agents():
    return list_agents()


@router.put("")
async def put_agents(request: Request):
    if not office_config.editable():
        raise HTTPException(403, "읽기 전용입니다.")
    return await run_in_threadpool(edit, await input_body(request))


@router.post("/preview")
async def preview_agent(request: Request):
    return await run_in_threadpool(edit, await input_body(request), True)
