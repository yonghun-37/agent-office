"""Project-owned runtime settings, workspace selection and write-only credentials."""

import json
import os
import re
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from .office_config import MAX_BODY, ROOT, editable, write_file
from .settings import setting
from .studio_store import data_dir, generator, json_bytes, load_team, publish, save_team, team_lock

router = APIRouter(prefix="/studio")
NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:+-]*(?:/[A-Za-z0-9][A-Za-z0-9_.:+-]*)*")
MODEL_REF = re.compile(r"\{env:(OFFICE_LLM_MODEL(?:_[A-Z0-9_]+)?)\}")
SECRET_NAME = re.compile(r"OFFICE_STUDIO_(?:LLM|MCP)_[A-Z0-9_]+")
ENV_REF = re.compile(r"\{env:([A-Z][A-Z0-9_]*)\}")
SENSITIVE = re.compile(r"sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9_]{8,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.", re.I)
PACKAGE = "@opencode/ai/providers/openai-compatible"


def invalid(detail):
    raise HTTPException(422, detail)


def writable():
    if not editable():
        raise HTTPException(403, "읽기 전용 모드입니다.")


async def read_fields(request, fields):
    writable()
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_BODY:
            raise HTTPException(413, "설정 요청이 너무 큽니다.")
    try:
        payload = json.loads(data)
    except (ValueError, UnicodeError):
        invalid("JSON 입력을 확인하세요.")
    if not isinstance(payload, dict) or payload.keys() - fields:
        invalid("지원되는 설정 항목을 확인하세요.")
    return payload


def fields(*names):
    async def parse(request: Request):
        return await read_fields(request, set(names))
    return Depends(parse)


def name_id(name):
    if (not isinstance(name, str) or not NAME.fullmatch(name) or SENSITIVE.search(name)
            or name in {"__proto__", "prototype", "constructor"}):
        invalid("식별자는 영문 소문자, 숫자, 밑줄, 하이픈으로 입력하세요.")
    return name


def safe_url(url):
    if not isinstance(url, str) or re.search(r"[\s{}\\]", url) or SENSITIVE.search(url):
        invalid("인증 정보가 없는 HTTP(S) 주소를 입력하세요.")
    try:
        parts = urlsplit(url)
        valid = (parts.scheme in {"https", "http"} and parts.hostname and not parts.username
                 and not parts.password and not parts.query and not parts.fragment)
        _ = parts.port
    except ValueError:
        valid = False
    if not valid:
        invalid("인증 정보와 쿼리가 없는 HTTP(S) 주소를 입력하세요.")
    return url.rstrip("/")


def display_url(url):
    if isinstance(url, str) and ENV_REF.fullmatch(url):
        return url
    try:
        return safe_url(url)
    except HTTPException:
        return ""


def public_models(models):
    result = {}
    for alias, value in models.items():
        if not NAME.fullmatch(alias) or SENSITIVE.search(alias) or not isinstance(value, str):
            continue
        provider, _, model = value.partition("/")
        if NAME.fullmatch(provider) and (MODEL.fullmatch(model) or MODEL_REF.fullmatch(model)) and not SENSITIVE.search(value):
            result[alias] = value
    return result


def roots():
    entries = [ROOT, *(Path(p) for p in os.getenv("AGENT_OFFICE_WORKSPACE_ROOTS", "").split(os.pathsep) if p)]
    return list(dict.fromkeys(path.resolve() for path in entries if path.is_absolute() and path.is_dir()))


def allowed_directory(value):
    if not isinstance(value, str) or len(value) > 4096:
        invalid("허용된 작업 디렉터리를 선택하세요.")
    try:
        path = Path(value)
        if not path.is_absolute():
            raise ValueError
        path = path.resolve(strict=True)
        if path.is_dir() and any(path.is_relative_to(root) and not any(
                part.startswith(".") for part in path.relative_to(root).parts) for root in roots()):
            return str(path)
    except (OSError, RuntimeError, ValueError):
        pass
    invalid("허용된 작업 디렉터리를 선택하세요.")


def workspace_state(directory=None, *, browse=False):
    try:
        saved = json.loads((data_dir() / "workspace.json").read_bytes())
    except FileNotFoundError:
        saved = {}
    except (OSError, ValueError):
        raise HTTPException(503, "워크스페이스 설정 파일을 확인하세요.") from None
    recent = []
    for path in saved.get("recent", []):
        try:
            recent.append(allowed_directory(path))
        except HTTPException:
            continue
    default = (str(ROOT / "opencode/demo/project") if os.getenv("AGENT_OFFICE_ASK_DEMO") == "1"
               else os.getenv("AGENT_OFFICE_PROJECT_DIR", str(ROOT)))
    if not recent:
        try:
            default = allowed_directory(default)
        except HTTPException:
            default = str(ROOT)
    current = recent[0] if recent else default
    result = {"roots": list(map(str, roots())), "recent": recent, "current": current}
    if browse:
        at = Path(allowed_directory(directory or current))
        try:
            result["children"] = sorted(str(p) for p in at.iterdir()
                                        if not p.name.startswith(".") and not p.is_symlink() and p.is_dir())
        except OSError:
            raise HTTPException(403, "이 디렉터리의 하위 목록을 읽을 수 없습니다.") from None
    return result


@router.get("/workspace")
def get_workspace(directory: str | None = None):
    return workspace_state(directory, browse=True)


@router.put("/workspace")
def set_workspace(payload: dict = fields("directory")):
    directory = allowed_directory(payload.get("directory"))
    with team_lock:
        previous = workspace_state()["recent"]
        recent = [directory, *(p for p in previous if p != directory)][:8]
        write_file(data_dir() / "workspace.json", json.dumps({"recent": recent}).encode())
    return workspace_state(browse=True)


@router.get("/runtime")
def get_runtime():
    team = load_team()
    models = public_models(team.get("models", {}))
    fallback = team.get("fallback_model")
    return {
        "editable": editable(), "apply_enabled": apply_enabled(),
        "workspace": workspace_state(), "models": models,
        "fallback_model": fallback if isinstance(fallback, str) and fallback in models else None,
        "providers": [{"id": k, "base_url": display_url(v.get("base_url")), "key_set": credential_set(v.get("api_key"))}
                      for k, v in team.get("providers", {}).items() if NAME.fullmatch(k) and not SENSITIVE.search(k)],
        "mcp": [{"id": k, "url": display_url(v.get("url")), "enabled": v.get("enabled", True) is not False,
                 "auth_set": bool(v.get("headers"))} for k, v in team.get("mcp", {}).items() if NAME.fullmatch(k) and not SENSITIVE.search(k)],
    }


def secret_store():
    path = data_dir() / "secrets.env"
    if path.resolve() != path.absolute() or path.exists() and (not path.is_file() or path.stat().st_mode & 0o077):
        raise HTTPException(503, "secrets.env는 600 권한의 일반 파일이어야 합니다.")
    try:
        lines = path.read_text().splitlines()
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeError):
        raise HTTPException(503, "프로젝트 비밀 저장소를 읽을 수 없습니다.") from None
    values = {}
    for line in lines:
        key, sep, value = line.partition("=")
        if not sep or not SECRET_NAME.fullmatch(key):
            raise HTTPException(503, "프로젝트 비밀 저장소의 형식을 확인하세요.")
        values[key] = value
    return values


def key_text(value):
    if not isinstance(value, str) or not value.isascii() or re.search(r"[^!-~]", value) or len(value) > 8192:
        invalid("공백과 제어 문자가 없는 키를 입력하세요.")
    return value


def credential_set(ref):
    if not isinstance(ref, str) or not ref:
        return False
    match = ENV_REF.fullmatch(ref)
    if not match:
        return ref.startswith("{file:")  # File references remain opaque.
    name = match[1]
    if SECRET_NAME.fullmatch(name):
        return name in secret_store()
    return bool(setting(name)) if name == "OFFICE_LLM_API_KEY" else True


def save_with_secret(team, replacements):
    if not replacements:
        save_team(team)
        return
    generator("check", team)
    old_values = secret_store()
    # A backup of team.json must retain its credential references when a key rotates.
    refs = json.dumps([load_team(), team])
    values = {name: value for name, value in old_values.items() if "{env:" + name + "}" in refs}
    values.update(replacements)
    path = data_dir() / "secrets.env"
    had_file = path.exists()

    def write_secrets(items):
        write_file(path, "".join(f"{name}={key}\n" for name, key in items.items()).encode())

    # New unique references keep the previous configuration usable until team.json is published.
    write_secrets(values)
    try:
        publish({data_dir() / "team.json": json_bytes(team)})
    except Exception:
        if had_file:
            write_secrets(old_values)
        else:
            path.unlink(missing_ok=True)
        raise


def new_ref(kind, id):
    return f"OFFICE_STUDIO_{kind}_{id.replace('-', '_').upper()}_{secrets.token_hex(5).upper()}"


def same_or_new_url(payload, field, old):
    raw = payload.get(field)
    if isinstance(raw, str) and raw == old and ENV_REF.fullmatch(raw):
        return raw
    return safe_url(raw)


@router.put("/providers/{id}")
def put_provider(id: str, payload: dict = fields("base_url", "api_key")):
    name_id(id)
    with team_lock:
        team = load_team()
        providers = team.setdefault("providers", {})
        old = providers.get(id, {})
        url = same_or_new_url(payload, "base_url", old.get("base_url"))
        obj = {"package": PACKAGE, "base_url": url}
        replacements = {}
        if payload.get("api_key"):
            name = new_ref("LLM", id)
            replacements[name] = key_text(payload["api_key"])
            obj["api_key"] = "{env:" + name + "}"
        elif old.get("api_key") and old["base_url"] == url and "api_key" not in payload:
            obj["api_key"] = old["api_key"]
        providers[id] = obj
        save_with_secret(team, replacements)
    return {"saved": True}


@router.delete("/providers/{id}")
def delete_provider(id: str):
    writable()
    with team_lock:
        team = load_team()
        if name_id(id) not in team["providers"]:
            raise HTTPException(404, "공급자가 없습니다.")
        if any(model.startswith(id + "/") for model in team["models"].values()):
            invalid("이 공급자를 사용하는 모델 별칭을 먼저 변경하세요.")
        del team["providers"][id]
        save_team(team)
    return {"saved": True}


def api_endpoint(base_url, old):
    if base_url == "{env:OFFICE_LLM_BASE_URL}" and old.get("base_url") == base_url:
        base_url = setting("OFFICE_LLM_BASE_URL")
    return safe_url(base_url)


@router.post("/providers/{id}/test")
async def test_provider(id: str, request: Request):
    payload = await read_fields(request, {"base_url", "api_key"})
    old = load_team()["providers"].get(name_id(id), {})
    base_url = payload.get("base_url")
    endpoint = api_endpoint(base_url, old)
    key = ""
    if payload.get("api_key"):
        key = key_text(payload["api_key"])
    elif "api_key" not in payload and old.get("api_key") and base_url == old.get("base_url"):
        match = ENV_REF.fullmatch(old["api_key"])
        if match and match[1] == "OFFICE_LLM_API_KEY":
            key = setting(match[1])
        elif match and SECRET_NAME.fullmatch(match[1]):
            key = secret_store().get(match[1], "")
        else:
            invalid("연결 테스트용 키를 직접 입력하세요.")
    # Most deployments configure their compatible base including /v1. A bare host uses /v1.
    suffix = "/models" if urlsplit(endpoint).path.strip("/") else "/v1/models"
    try:
        async with httpx.AsyncClient(timeout=6, trust_env=False, follow_redirects=False) as client:
            async with client.stream("GET", endpoint + suffix,
                                     headers={"Authorization": f"Bearer {key}"} if key else {}) as reply:
                reply.raise_for_status()
                raw = bytearray()
                async for chunk in reply.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 2_000_000:
                        raise ValueError
                rows = json.loads(raw)["data"]
                if not isinstance(rows, list):
                    raise ValueError
                models = sorted({row["id"] for row in rows if isinstance(row, dict)
                                 and isinstance(row.get("id"), str) and MODEL.fullmatch(row["id"])
                                 and len(row["id"]) <= 256 and not SENSITIVE.search(row["id"])
                                 and (not key or key not in row["id"])})
    except (httpx.HTTPError, UnicodeError, ValueError, TypeError, KeyError):
        raise HTTPException(502, "모델 목록을 가져오지 못했습니다. 공급자 주소와 키를 확인하세요.") from None
    return {"models": models}


@router.put("/models")
def set_models(payload: dict = fields("models", "fallback_model")):
    models = payload.get("models")
    if not isinstance(models, dict) or public_models(models) != models:
        invalid("모델 별칭과 공급자/모델 ID를 확인하세요.")
    with team_lock:
        team = load_team()
        for value in models.values():
            if "{" in value and value not in team["models"].values():
                invalid("환경 변수 참조는 기존 모델 설정만 사용할 수 있습니다.")
        team["models"] = models
        if payload.get("fallback_model"):
            team["fallback_model"] = name_id(payload["fallback_model"])
        else:
            team.pop("fallback_model", None)
        save_team(team)
    return {"saved": True}


@router.put("/mcp/{id}")
def put_mcp(id: str, payload: dict = fields("url", "enabled", "auth_header", "auth_env", "auth_value", "bearer")):
    if "-" in name_id(id) or type(payload.get("enabled", True)) is not bool:
        invalid("서버 식별자와 활성화 여부를 확인하세요.")
    with team_lock:
        team = load_team()
        servers = team.setdefault("mcp", {})
        old = servers.get(id, {})
        url = same_or_new_url(payload, "url", old.get("url"))
        obj = {"url": url, "enabled": payload.get("enabled", True)}
        replacements = {}
        if payload.get("auth_value") or payload.get("auth_env"):
            header = payload.get("auth_header") or "Authorization"
            if not isinstance(header, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,63}", header):
                invalid("인증 헤더 이름을 확인하세요.")
            if type(payload.get("bearer", True)) is not bool:
                invalid("인증 방식을 확인하세요.")
            if payload.get("auth_value"):
                name = new_ref("MCP", id)
                replacements[name] = key_text(payload["auth_value"])
            else:
                # Admin-managed credentials may only be sent to the admin-configured origin.
                name = payload["auth_env"]
                prefix = "OFFICE_MCP_" + id.upper()
                if name != prefix + "_TOKEN" or url != setting(prefix + "_URL") or not setting(name):
                    invalid("외부 변수는 서버별 OFFICE_MCP_<ID>_TOKEN과 일치하는 _URL을 설정하세요.")
            obj["headers"] = {header: ("Bearer " if payload.get("bearer", True) else "") + "{env:" + name + "}"}
        elif url == old.get("url") and old.get("headers") and not any(k in payload for k in ("auth_value", "auth_env", "auth_header")):
            obj["headers"] = old["headers"]
        servers[id] = obj
        save_with_secret(team, replacements)
    return {"saved": True}


@router.delete("/mcp/{id}")
def remove_mcp(id: str):
    writable()
    with team_lock:
        team = load_team()
        if name_id(id) not in team.get("mcp", {}):
            raise HTTPException(404, "MCP 서버가 없습니다.")
        del team["mcp"][id]
        save_team(team)
    return {"saved": True}


def apply_enabled():
    remote = os.getenv("AGENT_OFFICE_OPENCODE_URL", "").strip().rstrip("/")
    if remote:
        try:
            if remote != (data_dir() / "opencode.url").read_text().strip():
                return False
        except OSError:
            return False
    return (editable() and os.getenv("AGENT_OFFICE_UI_APPLY") == "1"
            and os.getenv("AGENT_OFFICE_ASK_DEMO") != "1"
            and os.access(ROOT / "scripts/run-opencode.sh", os.X_OK)
            and data_dir().resolve() == ROOT / ".agent-office")


@router.post("/apply")
def apply(request: Request):
    writable()
    if not apply_enabled():
        raise HTTPException(404, "프로젝트 런처 재시작이 비활성화되어 있습니다.")
    try:
        with team_lock:
            env = os.environ.copy()
            # An explicitly configured collector URL wins. Otherwise target this collector's listening port.
            server = request.scope.get("server")
            if server and server[1]:
                env.setdefault("AGENT_OFFICE_COLLECTOR_URL", f"http://127.0.0.1:{server[1]}")
            subprocess.run([str(ROOT / "scripts/run-opencode.sh"), "restart"], cwd=ROOT, env=env,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, check=True)
            # A collector started before its local server has no upstream or roster yet.
            state = data_dir()
            url = (state / "opencode.url").read_text().strip()
            if not re.fullmatch(r"http://127[.]0[.]0[.]1:[0-9]{4,5}", url):
                raise ValueError
            password = (state / "opencode.password").read_text().strip()
            service = request.app.state.ask
            if not service.token and env.get("AGENT_OFFICE_ASK_USE_TOKEN") == "1":
                service.token = (state / "ask.token").read_bytes().strip()
                service.token_required = True
            os.environ["AGENT_OFFICE_TEAM_ROSTER"] = str(state / "opencode/roster.json")
            service.auth = ("opencode", password)
            service.url = url
            service.enabled = True
    except (subprocess.SubprocessError, OSError, ValueError):
        raise HTTPException(503, "opencode 재시작에 실패했습니다. 프로젝트 런처 로그를 확인하세요.") from None
    return {"applied": True}
