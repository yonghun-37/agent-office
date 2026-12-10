"""Office display settings. The UI writes names, roles, and activity choices."""

import json
import os
import re
import tempfile
from fnmatch import fnmatchcase
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal
from unicodedata import category

from fastapi import HTTPException, Request
from pydantic import AfterValidator, AliasChoices, BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError, field_validator, model_validator

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / ".agent-office"
EXAMPLE = ROOT / "opencode/activity-map.example.json"
MAX_BODY = 64 * 1024
DISPLAY_NAME_ERROR = "표시 이름은 제어 문자 없이 40자 이내의 문자열로 입력하세요."
ACTIVITY_LABELS = {
    "glossary": "용어 확인", "catalog": "자료 조사", "library": "문서 검토",
    "structure": "구조 분석", "terminal": "데이터 조회", "validation": "검증",
    "histogram": "분포 분석", "anomaly": "이상 탐지", "other": "책상 작업",
}

Text = Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[^\p{C}]+$")]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


HexColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$", max_length=7)]
Part = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]*$", max_length=48)]
AgentKey = Annotated[str, StringConstraints(min_length=1, max_length=134, pattern=r"^[^\p{C}]+$")]


@lru_cache(maxsize=1)
def avatar_parts():
    web = ROOT / "poc/web"
    relative = Path("assets/characters/avatar-catalog.json")
    path = web / "public" / relative
    if not path.is_file():
        path = web / "dist" / relative
    try:
        return {k: frozenset(ids) for k, ids in json.loads(path.read_bytes())["parts"].items()}
    except (OSError, ValueError, TypeError, KeyError):
        raise HTTPException(503, "캐릭터 파츠 카탈로그를 확인하세요.") from None


class AvatarColors(StrictModel):
    skin: HexColor
    hair: HexColor
    top: HexColor
    topAccent: HexColor
    bottom: HexColor
    shoes: HexColor
    accessory: HexColor


class Avatar(StrictModel):
    body: Part
    eyes: Part
    brows: Part
    mouth: Part
    hair: Part
    top: Part
    bottom: Part
    shoes: Part
    accessories: list[Part] = Field(max_length=16)
    colors: AvatarColors

    @model_validator(mode="after")
    def known_parts(self):
        catalog = avatar_parts()
        for slot in ("body", "eyes", "brows", "mouth", "hair", "top", "bottom", "shoes"):
            if getattr(self, slot) not in catalog[slot]:
                raise ValueError("카탈로그에 없는 파츠입니다.")
        ids = set(self.accessories)
        if len(ids) != len(self.accessories) or not ids <= catalog["accessories"]:
            raise ValueError("액세서리를 확인하세요.")
        return self


class Recolor(StrictModel):
    primary: HexColor | None = None
    secondary: HexColor | None = None
    accent: HexColor | None = None


class MotionOverrides(StrictModel):
    working: Literal["typing", "typing_fast", "mouse_click", "read_screen", "think", "point", "present", "take_notes"] | None = None
    success: Literal["nod_yes", "cheer", "wave", "present"] | None = None
    error: Literal["shake_no", "sad", "facepalm", "error_shock"] | None = None


class Rule(StrictModel):
    match: Annotated[str, StringConstraints(min_length=1, max_length=257, pattern=r"^[^\p{C}]+$")]
    activity: Text
    label: Text | None = None
    motions: MotionOverrides | None = None


class AdminMap(StrictModel):
    rules: list[Rule]


class Choice(StrictModel):
    role: Text = Field(validation_alias=AliasChoices("role", "character"))
    activities: list[Text]
    name: str | None = None
    suit: Text | None = None
    recolor: Recolor | None = None
    avatar: Avatar | None = None

    @field_validator("name")
    @classmethod
    def display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        name = value.strip()
        if len(name) > 40 or any(category(char) == "Cc" for char in value):
            raise ValueError(DISPLAY_NAME_ERROR)
        return name or None


class Choices(StrictModel):
    # Agent names may include the visual namespace prefix used for office-role name collisions.
    choices: dict[AgentKey, Choice]


class Display(StrictModel):
    mode: Literal["day", "night", "auto"]
    sunrise: int = Field(ge=0, le=23)
    sunset: int = Field(ge=0, le=23)
    cameraPreset: Literal["front", "iso", "top"]

    @model_validator(mode="after")
    def daylight_hours(self):
        if self.sunrise >= self.sunset:
            raise ValueError("일출은 일몰보다 이른 시각이어야 합니다.")
        return self


DEFAULT_DISPLAY = Display(mode="day", sunrise=7, sunset=19, cameraPreset="front")


def nonblank_label(value: str) -> str:
    if not value.strip():
        raise ValueError("빈 이름은 사용할 수 없습니다.")
    return value


DisplayLabel = Annotated[str, StringConstraints(min_length=1, max_length=40, pattern=r"^[^\p{Cc}]+$"),
                         AfterValidator(nonblank_label)]
TitleKey = Literal["pageTitle", "subtitle", "browserTitle", "product", "teamName", "countFormat", "chatTitle",
                   "stage1", "stage2", "stage3", "stage4", "stage5", "stage6", "stage7"]


def count_placeholder(titles):
    value = titles.get("countFormat")
    if value is not None and "{count}" not in value:
        raise ValueError("팀 인원 표시 형식에 {count}를 넣으세요.")
    return titles


class TitlesUpdate(StrictModel):
    titles: Annotated[dict[TitleKey, DisplayLabel | None], AfterValidator(count_placeholder)]


class DisplayUpdate(StrictModel):
    display: Display


class SavedConfig(Choices):
    titles: Annotated[dict[TitleKey, DisplayLabel], AfterValidator(count_placeholder)] | None = None
    display: Display | None = None


class AvatarUpdate(StrictModel):
    agent: AgentKey
    avatar: Avatar | None
    role: Text | None = None


update_schema = TypeAdapter(Choices | AvatarUpdate | DisplayUpdate | TitlesUpdate)


def chosen_path(env, name):
    return Path(os.getenv(env) or Path(os.getenv("AGENT_OFFICE_DATA_DIR") or DATA) / name)


def editable():
    return os.getenv("AGENT_OFFICE_UI_EDIT") != "0"


def write_file(path, content, *, create_only=False):
    """Publish a complete file, preserving an existing admin map during first-use races."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp_path = Path(tmp.name)
    try:
        with tmp:
            tmp.write(content)
        if create_only:
            try:
                os.link(temp_path, path)
            except FileExistsError:
                pass
        else:
            os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def seed_default_map():
    path = chosen_path("AGENT_OFFICE_ACTIVITY_MAP", "activity-map.json")
    if not os.getenv("AGENT_OFFICE_ACTIVITY_MAP") and not path.exists():
        write_file(path, EXAMPLE.read_bytes(), create_only=True)


def load_rules(path, ids):
    try:
        try:
            raw = path.read_bytes()
        except FileNotFoundError:
            seed_default_map()
            raw = path.read_bytes()
    except OSError:
        raise HTTPException(503, "관리자 활동 매핑 파일의 경로와 접근 권한을 확인하세요.") from None
    try:
        rules = AdminMap.model_validate_json(raw).rules
    except ValidationError as exc:
        error = exc.errors(include_input=False, include_url=False)[0]
        location = error["loc"]
        if len(location) >= 2 and location[0] == "rules" and isinstance(location[1], int):
            known = {"match", "activity", "label", "motions", "working", "success", "error"}
            field = ".".join(str(part) for part in location[2:] if part in known)
            detail = f"{field or '규칙'} 값을 확인하세요."
            if error["type"] == "extra_forbidden":
                detail = "지원하지 않는 필드가 있습니다."
            raise HTTPException(503, f"관리자 활동 매핑 {location[1] + 1}번 규칙 · {detail}") from None
        raise HTTPException(503, "관리자 활동 매핑 JSON의 rules 배열과 필드를 확인하세요.") from None
    for number, rule in enumerate(rules, 1):
        if rule.activity not in ids:
            raise HTTPException(503, f"관리자 활동 매핑 {number}번 규칙의 activity가 카탈로그에 없습니다.")
    return [rule.model_dump(exclude_none=True) for rule in rules]


def catalog_defaults():
    web = ROOT / "poc" / "web"
    path = web / "public" / "manifest.json"
    if not path.is_file():
        path = web / "dist" / "manifest.json"
    try:
        manifest = json.loads(path.read_bytes())
        members = manifest["team"]["members"]
        choices = {member["id"]: {"role": member["id"], "activities": []} for member in members}
        roles = set(choices) | {spare["id"] for spare in manifest.get("spare_members", [])}
        costumes = manifest.get("characters", {})
        roles.update(key for key, spec in costumes.items() if spec.get("label") and key != "default"
                     and not key.endswith("-suit") and key + "-suit" in costumes)
        station_motions = {}
        for server in manifest.get("mcp_servers", []):
            if "motions" in server:
                station_motions.setdefault((server["station"], server["member"]), server["motions"])
        catalog = []
        for station in manifest["stations"]:
            key = station["id"]
            choices[station["member"]]["activities"].append(key)
            work = {"glossary": "mouse_click", "validation": "take_notes", "other": "typing"}.get(key, "think")
            motions = {"working": work, "success": "nod_yes", "error": "error_shock"}
            catalog.append({
                "id": key, "station": key, "label": ACTIVITY_LABELS.get(key, station["label"]),
                "requires_cleanroom": station["requires_cleanroom"],
                "motions": station_motions.get((key, station["member"]), motions),
            })
        return catalog, choices, roles
    except (KeyError, OSError, TypeError, ValueError):
        raise HTTPException(503, "오피스 매니페스트의 역할과 스테이션 설정을 확인하세요.") from None


def validate_choices(payload, roles, ids):
    owned = set()
    for agent, choice in payload.choices.items():
        if not agent.strip() or agent in {"__proto__", "prototype", "constructor"}:
            raise ValueError("에이전트 식별자를 확인하세요.")
        if choice.role not in roles:
            raise ValueError("카탈로그에 없는 역할입니다.")
        if choice.suit and (not choice.suit.endswith("-suit") or choice.suit[:-5] not in roles):
            raise ValueError("카탈로그에 없는 방진복입니다.")
        for key in choice.activities:
            if key not in ids:
                raise ValueError("카탈로그에 없는 활동입니다.")
            if key in owned:
                raise ValueError("같은 활동은 한 에이전트에만 배정할 수 있습니다.")
            owned.add(key)


def unmatched_tools(ring, mapping, descriptions=None):
    # fnmatch also supports [] and ?. Quote both to match the UI's star-only globs.
    descriptions = descriptions or {}
    patterns = [rule["match"].replace("[", "[[]").replace("?", "[?]") for rule in mapping if not rule["match"].startswith("keyword:")]
    keywords = [rule["match"][8:].strip().lower() for rule in mapping if rule["match"].startswith("keyword:")]
    seen = set()
    unmapped = []
    for _, event, _ in reversed(ring):
        name = event.get("tool_name")
        if not name or event["step_type"] not in {"tool", "retrieval"}:
            continue
        server = event.get("mcp_server")
        if server:
            name = name.removeprefix(re.sub(r"[^A-Za-z0-9_-]", "_", server) + "_")
        key = (server, name)
        if key in seen:
            continue
        seen.add(key)
        alias = f"{server}:{name}" if server else name
        text = (name + " " + descriptions.get(alias, "")).lower()
        if not any(fnmatchcase(alias, pattern) for pattern in patterns) and not any(k in text for k in keywords):
            unmapped.append({"server": server, "tool": name})
    return unmapped


async def read_update(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BODY:
            raise HTTPException(413, "설정 요청은 64 KiB 이하여야 합니다.")
        data.extend(chunk)
    try:
        return update_schema.validate_json(data)
    except ValidationError as exc:
        if any(error["loc"] == ("TitlesUpdate", "titles") and "{count}" in error["msg"] for error in exc.errors(include_input=False)):
            raise HTTPException(422, "팀 인원 표시 형식에 {count}를 넣으세요.") from None
        if any(error["loc"][:2] == ("TitlesUpdate", "titles") and error["type"] != "missing"
               for error in exc.errors(include_input=False)):
            raise HTTPException(422, "표시 이름은 제어 문자 없이 1–40자로 입력하세요.") from None
        if any(error["loc"][:2] == ("DisplayUpdate", "display") and error["type"] != "missing"
               for error in exc.errors(include_input=False)):
            raise HTTPException(422, "화면 모드, 카메라 및 일출·일몰 시각(0~23시)을 확인하세요.") from None
        if any(error["loc"][-1:] == ("name",) for error in exc.errors(include_input=False)):
            raise HTTPException(422, DISPLAY_NAME_ERROR) from None
        if any("avatar" in error["loc"] and error["type"] != "missing" for error in exc.errors(include_input=False)):
            raise HTTPException(422, "목록에서 외형 파츠를 선택하고 #RRGGBB 색상을 입력하세요.") from None
        raise HTTPException(422, "에이전트별 역할과 활동 목록을 JSON 형식으로 보내세요.") from None


def config(ring, update=None):
    from .studio_store import team_lock
    # Appearance edits share a file with the legacy panel's full choice list.
    with team_lock:
        return _config(ring, update)


def _config(ring, update):
    from . import studio_mapping
    from .studio_agents import office_team
    from .studio_store import data_dir, load_team
    catalog, choices, roles = catalog_defaults()
    catalog = studio_mapping.scene_catalog(catalog)
    ids = {item["id"] for item in catalog}
    map_path = chosen_path("AGENT_OFFICE_ACTIVITY_MAP", "activity-map.json")
    path = chosen_path("AGENT_OFFICE_OFFICE_CONFIG", "office-config.json")
    if path.resolve() == map_path.resolve():
        raise HTTPException(503, "관리자 활동 매핑과 오피스 배역은 서로 다른 파일 경로를 지정하세요.")
    mapping = load_rules(map_path, ids)
    sources = load_team()["agents"] if (data_dir() / "team.json").exists() else {}
    # In a published studio team the agent documents own activities and roles.
    # An older panel snapshot may still mention activities the studio has removed.
    studio_team = bool(sources) and all(isinstance(ref, str) for ref in sources.values())
    if isinstance(update, Choices) and any(isinstance(ref, str) for ref in sources.values()):
        raise HTTPException(409, "설정의 에이전트에서 편집하세요.")
    display = None
    titles = {}
    try:
        saved = SavedConfig.model_validate_json(path.read_bytes())
        display = saved.display
        titles = saved.titles or {}
        if not isinstance(update, Choices):
            if not studio_team:
                validate_choices(saved, roles, ids)
            choices = saved.model_dump(exclude_none=True)["choices"]
    except FileNotFoundError:
        if studio_team:
            choices = {}
    except (OSError, ValueError):
        raise HTTPException(503, "저장된 오피스 설정의 경로, 이름, 역할, 활동과 화면 설정을 확인하세요.") from None
    if isinstance(update, TitlesUpdate):
        for key, name in update.titles.items():
            if name is None:
                titles.pop(key, None)
            else:
                titles[key] = name
        update = Choices(choices=choices)
    if isinstance(update, DisplayUpdate):
        display = update.display
        update = Choices(choices=choices)
    if isinstance(update, AvatarUpdate):
        projection, roster = office_team(choices)
        if roster is not None and update.agent not in projection:
            raise HTTPException(422, "팀에 등록된 에이전트를 선택하세요.")
        role = projection.get(update.agent, {}).get("role", update.role or "generic")
        choice = dict(choices.get(update.agent) or {"role": role, "activities": []})
        if update.avatar is None:
            choice.pop("avatar", None)
        else:
            choice["avatar"] = update.avatar.model_dump()
        choices[update.agent] = choice
        update = Choices(choices=choices)
    if update is not None:
        try:
            if not studio_team:
                validate_choices(update, roles, ids)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        saved = SavedConfig(choices=update.choices, display=display, titles=titles or None)
        document = (saved.model_dump_json(indent=2, exclude_none=True) + "\n").encode("utf-8")
        if len(document) > MAX_BODY:
            raise HTTPException(413, "오피스 설정은 64 KiB 이하여야 합니다.")
        try:
            write_file(path, document)
        except OSError:
            raise HTTPException(503, "오피스 설정 저장 경로와 쓰기 권한을 확인하세요.") from None
        choices = update.model_dump(exclude_none=True)["choices"]
    choices, roster = office_team(choices)
    descriptions = studio_mapping.tool_descriptions() if any(r["match"].startswith("keyword:") for r in mapping) else {}
    return {"catalog": catalog, "mapping": mapping, "choices": choices, "editable": editable(),
            "titles": titles, "display": (display or DEFAULT_DISPLAY).model_dump(),
            "unmapped": unmatched_tools(ring, mapping, descriptions), "tool_descriptions": descriptions,
            **({"roster": roster} if roster is not None else {})}
