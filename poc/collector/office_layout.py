"""Versioned office layout overlay stored separately from the shipped manifest."""

import hashlib
import json
import os
from fcntl import LOCK_EX, flock
from math import isclose
from typing import Annotated, Literal
from unicodedata import category

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import AfterValidator, ConfigDict, Field, FiniteFloat, StringConstraints, TypeAdapter
from starlette.concurrency import run_in_threadpool
from typing_extensions import NotRequired, TypedDict

from .office_config import DisplayLabel, MAX_BODY, ROOT, chosen_path, editable, write_file

router = APIRouter()
EMPTY = b'{"version":1,"items":{}}'


def safe_id(value: str) -> str:
    if value in {"constructor", "prototype", "__proto__"}:
        raise ValueError("예약된 식별자입니다.")
    return value


ItemId = Annotated[str, StringConstraints(max_length=96, pattern=r"^[a-z][a-z0-9-]*$"), AfterValidator(safe_id)]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9A-Fa-f]{6}$")]
Dimension = Annotated[FiniteFloat, Field(gt=0, le=500)]


class ItemEdit(TypedDict, total=False):
    label: DisplayLabel
    type: str
    x: FiniteFloat
    z: FiniteFloat
    yaw: Annotated[FiniteFloat, Field(ge=0, lt=360)]
    color: Color
    accent: Color
    linked_instrument: ItemId
    visitable: bool
    desk_owner: Annotated[str, StringConstraints(max_length=128, pattern=r"^[a-z0-9][a-z0-9_-]*$")]
    station: ItemId


class Size(TypedDict):
    width: Dimension
    depth: Dimension


class Room(TypedDict):
    # Stored BG rooms allowed up to 128 characters. Only an unchanged saved name
    # may exceed the new limit when publishing the next overlay.
    label: Annotated[str, StringConstraints(min_length=1, max_length=128, pattern=r"^[^\p{Cc}]+$")]
    bounds: Annotated[list[FiniteFloat], Field(min_length=4, max_length=4)]
    finish: Literal["carpet", "wood", "tile"]
    scaleTable: NotRequired[bool]


class Overlay(TypedDict):
    __pydantic_config__ = ConfigDict(strict=True, extra="forbid")
    version: Annotated[int, Field(ge=1, le=1)]
    items: dict[ItemId, ItemEdit | None]
    sizes: NotRequired[dict[Literal["office", "cleanroom"], Size]]
    rooms: NotRequired[dict[ItemId, Room | None]]
    signs: NotRequired[dict[str, DisplayLabel]]


overlay_schema = TypeAdapter(Overlay)


def layout_path():
    return chosen_path("AGENT_OFFICE_LAYOUT", "office-layout.json")


def json_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("중복된 JSON 키입니다.")
    return result


def validate_layout(data: bytes, error_status: int):
    try:
        overlay = overlay_schema.validate_python(json.loads(data.decode("utf-8"), object_pairs_hook=json_object))
    except (ValueError, RecursionError):
        raise HTTPException(error_status, "배치 JSON의 버전, 항목, 크기와 방 형식을 확인하세요.") from None

    web = ROOT / "poc/web"
    assets = web / "public" if (web / "public/manifest.json").is_file() else web / "dist"
    try:
        manifest = json.loads((assets / "manifest.json").read_bytes())
        validate_items(manifest, overlay["items"], error_status)
        validate_space(manifest, overlay, error_status)
        old_names = {key: room["label"] for key, room in overlay.get("rooms", {}).items()
                     if room and len(room["label"]) > 40}
        if any(any(category(c).startswith("C") for c in name) for name in old_names.values()):
            raise HTTPException(error_status, "방 이름을 확인하세요.")
        return old_names
    except (KeyError, IndexError, ValueError, TypeError, OSError):
        raise HTTPException(503, "오피스 매니페스트와 배치 카탈로그를 확인하세요.") from None


def validate_items(manifest, edits, error_status):
    office = manifest["office"]
    fab = manifest["cleanroom"]
    equipment = fab.get("equipment", [])
    instruments = fab.get("instruments", [])
    instrument_types = {item["prop"]["type"] for item in instruments}
    machine_types = {item["prop"]["type"] for item in equipment}
    stations = {s["id"] for s in manifest["stations"]}
    base_items = {item["id"]: item["prop"] for item in office["layout"]["furniture"] + equipment}
    removable = set(base_items)
    station_spots = {s["spot"] for s in manifest["stations"] if isinstance(s["spot"], str)}
    for item in instruments:
        key = "instrument-" + item["id"]
        base_items[key] = item["prop"]
        if item.get("spot") not in station_spots and item["prop"]["type"] != "stocker":
            removable.add(key)
    base_items.update({"desk-" + item["id"]: item.get("desk_prop", {"type": "workstation"})
                       for item in manifest["team"]["members"]})
    base_items.update({"resource-" + s["id"]: s["prop"] for s in manifest["stations"]
                       if not s["requires_cleanroom"] and s["prop"]["type"] != "existing"})
    base_items.update({"resource-" + key: zone["prop"] for key, zone in office["zones"].items() if "prop" in zone})
    glb_types = {office["layout"]["chairAsset"]: "officeChair"}
    for key, prop in base_items.items():
        base_items[key] = (glb_types.setdefault(prop["params"]["asset"], "glb-" + key)
                           if prop["type"] == "glb" else prop["type"])
    # Match the loose procedural props and manifest chair in the editor's catalog.
    types = set(base_items.values()) | {"desk", "reception", "wallMonitor", "officeChair"}
    reserved = stations | set(office["zones"]) | set(office["navigation"]["nodes"])
    reserved.update(o["id"] for o in office["navigation"]["obstacles"])
    reserved.update(i["id"] for i in instruments)
    linked_ids = {i["id"] for i in instruments if edits.get("instrument-" + i["id"], {}) is not None}
    linked_ids.update(key for key, edit in edits.items()
                      if key not in base_items and edit and edit.get("type") in instrument_types)
    machine_links = {m["id"]: m["linked_instrument"] for m in equipment}
    type_links = {m["prop"]["type"]: m["linked_instrument"] for m in reversed(equipment)}
    desk_owners = set()
    for key, edit in edits.items():
        if edit is None:
            machine_links.pop(key, None)
            if key not in removable:
                raise HTTPException(error_status, "삭제할 수 없는 항목입니다.")
            continue
        base_type = base_items.get(key)
        kind = edit.get("type", base_type)
        if not base_type and (key in reserved or not {"type", "x", "z"} <= edit.keys() or kind in {"queryTool", "stocker"}):
            raise HTTPException(error_status, "새 배치 항목의 ID, 종류와 바닥 좌표를 확인하세요.")
        if kind not in types or base_type and kind != base_type:
            raise HTTPException(error_status, "배치할 수 없는 종류입니다.")
        if "desk_owner" in edit:
            owner = edit["desk_owner"]
            if kind not in {"desk", "workstation"} or owner in desk_owners:
                raise HTTPException(error_status, "책상 한 개에만 자리 주인을 지정하세요.")
            desk_owners.add(owner)
        if "station" in edit and edit["station"] not in stations:
            raise HTTPException(error_status, "매니페스트에 없는 스테이션입니다.")
        if "visitable" in edit and kind not in machine_types and kind not in instrument_types:
            raise HTTPException(error_status, "팹 설비와 분석 장비만 방문 대상으로 설정할 수 있습니다.")
        if kind in machine_types:
            machine_links[key] = edit.get("linked_instrument", machine_links.get(key, type_links[kind]))
        elif "linked_instrument" in edit:
            raise HTTPException(error_status, "팹 설비에서만 분석 장비를 연결할 수 있습니다.")
    if set(machine_links.values()) - linked_ids:
        raise HTTPException(error_status, "설비에 연결된 분석 장비를 확인하세요.")


def validate_space(manifest, overlay, error_status):
    # Defaults match officeFloor / originalFabFloor in web/src/office-layout.ts.
    office = manifest["office"]
    bounds = {"office": office.get("bounds", [-31.65, -13.95, 0, 15.13]),
              "cleanroom": manifest["cleanroom"].get("bounds", [0, -13.95, 20.24, 15.13])}
    rooms = office["layout"]["rooms"]
    signs = {"fab", "airlock"} | {"zone:" + key for key in office["zones"]}
    signs.update("station:" + row["id"] for row in manifest["stations"])
    signs.update(f"bay:{i}" for i in range(len(manifest["cleanroom"].get("bay_signs", []))))
    if set(overlay.get("signs", {})) - signs:
        raise HTTPException(error_status, "현장 표지판을 찾을 수 없습니다.")
    for zone, size in overlay.get("sizes", {}).items():
        west, north, east, south = bounds[zone]
        for value, base in zip((size["width"], size["depth"]), (east - west, south - north)):
            if value % 0.5 and not isclose(value, base, rel_tol=0, abs_tol=1e-9):
                raise HTTPException(error_status, "변경한 바닥 크기는 0.5 m 단위로 입력하세요.")
    floor = bounds["office"]
    resized = floor
    if size := overlay.get("sizes", {}).get("office"):
        center = (floor[1] + floor[3]) / 2
        resized = [floor[2] - size["width"], center - size["depth"] / 2, floor[2], center + size["depth"] / 2]
    for key, room in overlay.get("rooms", {}).items():
        if room is None:
            if key not in rooms:
                raise HTTPException(error_status, "삭제할 방을 찾을 수 없습니다.")
            continue
        if "scaleTable" in room and key != "meeting":
            raise HTTPException(error_status, "회의실만 테이블 크기를 조절할 수 있습니다.")
        west, north, east, south = room["bounds"]
        if west >= east or north >= south or not room["label"].strip():
            raise HTTPException(error_status, "방 이름과 방의 경계 순서를 확인하세요.")
        if min(east - west, south - north) < 2.5:
            raise HTTPException(error_status, "방의 폭과 깊이는 2.5 m 이상이어야 합니다.")
        previous = rooms.get(key, {}).get("bounds", [None] * 4)
        for edge, base, outer, new_outer in zip(room["bounds"], previous, floor, resized):
            if not edge % 0.5 or edge == base:
                continue
            if base is not None and abs(base - outer) < 0.5 and isclose(
                edge, round(base + new_outer - outer, 6), rel_tol=0, abs_tol=1e-9
            ):
                continue
            raise HTTPException(error_status, "변경한 방 경계는 0.5 m 단위로 입력하세요.")


def read_layout(path):
    try:
        with path.open("rb") as stream:
            data = stream.read(MAX_BODY + 1)
    except FileNotFoundError:
        return EMPTY
    except OSError:
        raise HTTPException(503, "저장된 배치의 경로와 접근 권한을 확인하세요.") from None
    if len(data) > MAX_BODY:
        raise HTTPException(503, "저장된 배치가 64 KiB를 초과합니다.")
    validate_layout(data, 503)
    return data


def etag(data):
    return '"' + hashlib.sha256(data).hexdigest() + '"'


def layout_response(data):
    return Response(data, media_type="application/json", headers={
        "Cache-Control": "no-cache", "ETag": etag(data), "X-Office-Editable": "1" if editable() else "0",
    })


@router.get("/office/layout")
def get_layout():
    return layout_response(read_layout(layout_path()))


def save_layout(data, if_match):
    old_names = validate_layout(data, 422)
    path = layout_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        # Lock a stable inode across workers; the layout file itself is atomically replaced.
        directory = os.open(path.parent, os.O_RDONLY)
        try:
            flock(directory, LOCK_EX)
            current = read_layout(path) if old_names or if_match not in (None, "*") else EMPTY
            if if_match is not None and if_match != "*":
                current_tag = etag(current)
                if current_tag not in [tag.strip() for tag in if_match.split(",")]:
                    raise HTTPException(412, "다른 사용자가 배치를 변경했습니다. 최신 배치를 불러오세요.")
            if old_names:
                previous = json.loads(current).get("rooms", {})
                if any((previous.get(key) or {}).get("label") != name for key, name in old_names.items()):
                    raise HTTPException(422, "방 이름은 제어 문자 없이 1–40자로 입력하세요.")
            write_file(path, data)
        finally:
            os.close(directory)
    except OSError:
        raise HTTPException(503, "배치 저장 경로와 쓰기 권한을 확인하세요.") from None
    return layout_response(data)


@router.put("/office/layout")
async def put_layout(request: Request):
    if not editable():
        raise HTTPException(403, "오피스 배치가 읽기 전용입니다.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BODY:
            raise HTTPException(413, "배치 요청은 64 KiB 이하여야 합니다.")
        data.extend(chunk)
    return await run_in_threadpool(save_layout, bytes(data), request.headers.get("if-match"))
