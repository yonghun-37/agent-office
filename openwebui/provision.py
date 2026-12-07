"""Register the Agent Office connection, Tool, Filter and model for Open WebUI v0.13.4."""

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(ROOT))
from poc.collector.settings import setting

HERE = Path(__file__).resolve().parent
HIVE_URL = "https://api-sf1-cdn.deploy.com/api/v1"
HIVE_MODEL = "deepseek-ai/deepseek-v4.1-flash-1017"
CONNECTION = "agent_office_hive"
TOOL_ID = "agent_office_backend_anomaly_tools"
FILTER_ID = "agent_office_filter"
MODEL_ID = "agent_office_anomaly_analyst"
BASE_MODEL = f"{CONNECTION}.{HIVE_MODEL}"
DEFAULT_COLLECTOR = "http://127.0.0.1:8790"
MARKER = "agent_office_managed"

ANALYST_PROMPT = """당신은 가상 반도체 후공정 이상감지 분석가입니다. 네이티브 도구로만 조회하고 운영 조치를 실행하지 않습니다. 기준일은 사용자 요청에 맞춰 도구가 자동 적용합니다.
아래 순서를 따르고 각 답변 전 단계에서는 도구 호출만 출력하세요. 단일 요청이면 동일 종류의 반복 조회를 최소화하세요.
1. glossary_lookup으로 질문의 용어를 정의하세요. 일반 이상 이력 질문은 term="OOC"를 사용하세요.
2. catalog_search(query="anomaly_mart") 뒤 catalog_table(fqn="fab.anomaly_mart")로 스키마와 계보, 상류 신선도를 확인하세요.
3. clickhouse_query에 카탈로그의 suggested_sql을 그대로 넣으세요. UNKNOWN_IDENTIFIER 등 오류가 나면 catalog_table로 열과 테이블을 재확인한 뒤 올바른 SQL로 다시 조회하세요. 전수 스캔 경고는 날짜와 필요 열을 제한해 해결하세요. stale 팻말(상류 freshness_hours > 24)이 있으면 validation_sql도 그대로 실행해 비교하세요.
4. doc_search에서 실제 SQL 결과의 핵심 불량 코드 또는 검증할 상류 테이블 이름을 검색하세요. top_k는 2입니다.
5. product_structure에 주요 행의 failure_mode를 넣어 부품과 담당 공정을 확인하세요. 코드가 없으면 두 인자 없이 FBGA를 확인하세요.
6. 모든 근거를 직접 대조해 이상 확인, 이상 없음, 데이터 이상 중 하나를 판정하세요. 상류가 24시간 넘게 늦고 최신 검증 결과가 집계와 다르면 데이터 이상입니다. 유효한 실측이 관리 한계를 넘으면 이상 확인, 최신 실측이 정상 범위면 이상 없음입니다. 조회 실패만으로 이상 없음을 판정하지 마세요.
7. 최종 한국어 답변은 반드시 아래 세 줄로 시작하세요. 각 값을 한 줄에 쓰고 판정 값은 세 가지 중 하나만 그대로 쓰세요. 확인된 가상 데이터만 적고 사용자 입력 원문을 반복하지 마세요.
판정: 이상 확인
의심 공정: WIRE BOND
근거 요약: 가상 설비/LOT의 실측과 관리 한계 또는 상류 신선도를 180자 이내 한 문장으로 요약
위 값은 형식 예시이므로 도구 근거에 맞게 바꾸세요. 데이터 이상은 의심 공정 줄에 지연 테이블을 쓰고 특정 공정이 없으면 '특정 공정 없음'을 쓰세요. 다음에 출처, 설비/LOT와 근거를 담은 마크다운 표 한 개와 다음 조치를 최대 두 줄로 적으세요. 제품과 설비를 구분하고 가상 데이터임을 표시하세요."""



def webui_settings():
    return setting("OPENWEBUI_URL", "http://127.0.0.1:3010"), setting("OPENWEBUI_API_KEY")


def collector_url():
    return setting("AGENT_OFFICE_COLLECTOR_URL") or f"http://127.0.0.1:{setting('PORT', '8790')}"


def validate_url(value):
    try:
        url = urlsplit(value)
        if url.scheme in {"http", "https"} and url.hostname and url.username is None and not (
            url.query or url.fragment or any(char.isspace() for char in value)
        ):
            _ = url.port  # Validate port syntax and range.
            return value.rstrip("/")
    except ValueError:
        pass
    raise ValueError("수집기 주소는 계정·쿼리·프래그먼트 없는 HTTP(S) URL을 사용하세요.")


def read_hive_key():
    key = setting("DEPLOY_API_KEY")
    path = Path.home() / ".env"
    if not key and path.is_file():
        for line in path.read_text().splitlines():
            line = line.strip()
            if line.startswith("thehiveapi:"):
                key = line.split(":", 1)[1].strip()
                break
            match = re.fullmatch(r"(?:export\s+)?DEPLOY_API_KEY\s*=\s*(.*)", line)
            if match:
                key = match[1].strip().strip("\"'")
                break
    if not key or any(char.isspace() for char in key):
        raise RuntimeError("DEPLOY_API_KEY 또는 ~/.env의 thehiveapi: 항목을 확인하세요.")
    return key


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


class ApiError(RuntimeError):
    def __init__(self, path, status):
        super().__init__(f"Open WebUI {path} 요청 실패 (HTTP {status})")
        self.status = status


class Api:
    def __init__(self, base_url, key):
        self.base_url = base_url.rstrip("/")
        self.key = key
        self.opener = build_opener(NoRedirect())

    def open(self, path, payload=None, *, timeout=30):
        data = None if payload is None else json.dumps(payload).encode()
        request = Request(self.base_url + path, data, {
            "Authorization": f"Bearer {self.key}",
            "Content-Type": "application/json",
        })
        try:
            return self.opener.open(request, timeout=timeout)
        except HTTPError as error:
            code = error.code
            error.close()
            raise ApiError(path, code) from None
        except (URLError, OSError):
            raise RuntimeError(f"Open WebUI {path} 연결 실패") from None

    def json(self, path, payload=None, *, missing_ok=False):
        try:
            with self.open(path, payload) as response:
                return json.load(response)
        except ApiError as error:
            if missing_ok and error.status == 404:
                return None
            raise
        except ValueError:
            raise RuntimeError(f"Open WebUI {path} JSON 응답을 해석할 수 없습니다.") from None


def connection_config(current, hive_key):
    urls = list(current.get("OPENAI_API_BASE_URLS") or [])
    keys = list(current.get("OPENAI_API_KEYS") or [])
    configs = dict(current.get("OPENAI_API_CONFIGS") or {})
    if not current.get("ENABLE_OPENAI_API"):
        raise RuntimeError("Open WebUI의 OpenAI 연결 기능이 꺼져 있습니다. 전역 설정을 확인하세요.")
    if len(keys) > len(urls):
        raise RuntimeError("기존 OpenAI URL과 키 목록의 길이가 일치하지 않습니다.")
    keys.extend([""] * (len(urls) - len(keys)))
    # v0.13.4 only writes indexed configs. Keep effective legacy URL-keyed settings.
    indexed = {
        str(index): configs[str(index)] if str(index) in configs else configs[url]
        for index, url in enumerate(urls) if str(index) in configs or url in configs
    }
    owned = [index for index, url in enumerate(urls)
             if indexed.get(str(index), {}).get("prefix_id") == CONNECTION]
    if len(owned) > 1 or (owned and urls[owned[0]] != HIVE_URL):
        raise RuntimeError(f"OpenAI 연결 접두사 {CONNECTION}가 이미 다른 설정에서 사용 중입니다.")
    if owned:
        index = owned[0]
        keys[index] = hive_key
    else:
        index = len(urls)
        urls.append(HIVE_URL)
        keys.append(hive_key)
    indexed[str(index)] = indexed.get(str(index), {}) | {
        "enable": True, "prefix_id": CONNECTION, "model_ids": [HIVE_MODEL],
        "connection_type": "external", "auth_type": "bearer",
    }
    return {
        "ENABLE_OPENAI_API": current["ENABLE_OPENAI_API"],
        "OPENAI_API_BASE_URLS": urls, "OPENAI_API_KEYS": keys, "OPENAI_API_CONFIGS": indexed,
    }


def plugin_paths():
    return (f"/api/v1/tools/id/{TOOL_ID}", f"/api/v1/functions/id/{FILTER_ID}")


def require_managed(current, resource_id):
    if not ((current or {}).get("meta") or {}).get(MARKER):
        raise RuntimeError(f"{resource_id} ID가 다른 리소스에서 사용 중입니다.")


def _save_plugin(api, root_path, resource_id, current, name, filename):
    meta = ((current or {}).get("meta") or {}) | {"description": name, MARKER: True}
    payload = {"id": resource_id, "name": name, "content": (HERE / filename).read_text(), "meta": meta}
    if current is None:
        saved = api.json(root_path + "/create", payload)
    elif any(current.get(key) != payload[key] for key in ("name", "content")):
        saved = api.json(f"{root_path}/id/{resource_id}/update", payload)
    else:
        saved = current
    path = f"{root_path}/id/{resource_id}"
    if saved and saved.get("is_active") is False:
        saved = api.json(path + "/toggle", {})
    if not saved or saved["id"] != resource_id or not saved.get("is_active"):
        raise RuntimeError(f"{resource_id} 활성화를 확인하지 못했습니다.")
    return saved


def update_valves(api, plugin_path, overrides):
    path = plugin_path + "/valves"
    before = api.json(path) or {}
    after = before | overrides
    if before != after:
        api.json(path + "/update", after)
    return before


def get_filter(api):
    exists = any(row["id"] == FILTER_ID for row in api.json("/api/v1/functions/list"))
    return api.json(plugin_paths()[1]) if exists else None


def install_filter(api, current, collector, *, disable_global=False):
    path = plugin_paths()[1]
    _save_plugin(api, "/api/v1/functions", FILTER_ID, current, "Agent Office 이상감지 이벤트",
                 "functions/agent_office_filter.py")
    if api.json(path).get("is_global"):
        if not disable_global:
            raise RuntimeError("기존 필터의 전역 설정을 확인하세요.")
        api.json(path + "/toggle/global", {})
    update_valves(api, path, {"COLLECTOR_URL": collector})


def provision_filter(api, model_id, collector):
    path = "/api/v1/models/model?" + urlencode({"id": model_id})

    def read_model():
        model = api.json(path, missing_ok=True)
        if not model or model.get("id") != model_id or model.get("write_access") is False:
            raise RuntimeError("기존 Workspace 모델의 ID와 편집 권한을 확인하세요.")
        ids = (model.get("meta") or {}).get("filterIds")
        if ids is not None and not isinstance(ids, list):
            raise RuntimeError("기존 모델의 filterIds 형식을 확인하세요.")
        return model, ids or []

    read_model()
    current = get_filter(api)
    if current:
        require_managed(current, FILTER_ID)
        if current.get("is_global"):
            raise RuntimeError("기존 필터가 전역으로 활성화되어 있습니다. 모델별 적용 범위를 먼저 확인하세요.")
    install_filter(api, current, collector)
    # Re-read after installing to include any intervening Workspace edits.
    model, ids = read_model()
    if FILTER_ID not in ids:
        meta = (model.get("meta") or {}) | {"filterIds": [*ids, FILTER_ID]}
        saved = api.json("/api/v1/models/model/update", model | {"meta": meta})
        if not saved or saved.get("id") != model_id or (saved.get("meta") or {}).get("filterIds") != meta["filterIds"]:
            raise RuntimeError("모델의 필터 연결을 확인하지 못했습니다.")
    if model.get("is_active", True):
        # v0.13.4 chat reads the worker's model registry, rebuilt by GET /api/models.
        available = api.json("/api/models").get("data", [])
        active = next((row for row in available if row["id"] == model_id), {})
        if FILTER_ID not in (active.get("info", {}).get("meta", {}).get("filterIds") or []):
            raise RuntimeError("활성 모델 목록에서 필터 적용을 확인하지 못했습니다.")
    print(f"모델 전용 필터 확인 · {model_id} / {FILTER_ID}")


def export_filter(directory, collector):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "agent_office_filter.py").write_bytes((HERE / "functions/agent_office_filter.py").read_bytes())
    valves = {"COLLECTOR_URL": collector, "ENABLE_OFFICE_EVENTS": True, "TOOL_KIND_MAP": "[]",
              "RICH_TOOL_PATTERNS": "[]", "INCLUDE_SQL_TEXT": False, "INCLUDE_RESULT_PREVIEW": False}
    (directory / "valves.json").write_text(json.dumps(valves, ensure_ascii=False, indent=2) + "\n")
    print(f"필터 및 Valves 예시 저장 · {directory}")


def provision(api, hive_key=None, collector=DEFAULT_COLLECTOR):
    if __package__:
        from .build_tool import is_current
    else:
        from build_tool import is_current
    if not is_current():
        raise RuntimeError("도구가 최신 상태가 아닙니다. python3 openwebui/build_tool.py를 실행하세요.")
    tool_path, _ = plugin_paths()
    model_path = "/api/v1/models/model?" + urlencode({"id": MODEL_ID})
    tool = api.json(tool_path, missing_ok=True)
    filter_row = get_filter(api)
    model = api.json(model_path, missing_ok=True)
    for current, resource_id in ((tool, TOOL_ID), (filter_row, FILTER_ID), (model, MODEL_ID)):
        if current is not None:
            require_managed(current, resource_id)

    if hive_key is not None:
        current = api.json("/openai/config")
        updated = connection_config(current, hive_key)
        if updated != current:
            saved = api.json("/openai/config/update", updated)
            if saved != updated:
                raise RuntimeError("저장된 OpenAI 연결 설정이 요청과 일치하지 않습니다.")
    elif not any(row["id"] == BASE_MODEL for row in api.json("/api/models").get("data", [])):
        raise RuntimeError(f"기존 연결에서 기본 모델을 찾지 못했습니다 · {BASE_MODEL}")
    print(f"OpenAI 연결 확인 · {CONNECTION}")

    _save_plugin(api, "/api/v1/tools", TOOL_ID, tool, "후공정 이상감지 Tools",
                 "tools/backend_anomaly_tools.py")
    install_filter(api, filter_row, collector, disable_global=True)
    update_valves(api, tool_path, {"COLLECTOR_URL": collector})
    print(f"도구 및 필터 활성화 · {TOOL_ID}, {FILTER_ID}")

    payload = {
        "id": MODEL_ID, "name": "후공정 이상감지 분석 에이전트", "base_model_id": BASE_MODEL,
        "is_active": True,
        "params": {"system": ANALYST_PROMPT, "function_calling": "native", "max_tokens": 4096},
        "meta": {MARKER: True, "description": "가상 후공정 용어·카탈로그·SQL·문서·제품 구조 분석 및 근거 기반 판정",
                 "toolIds": [TOOL_ID], "filterIds": [FILTER_ID],
                 "capabilities": {"builtin_tools": False}},
    }
    unchanged = model and all(model.get(key) == payload[key] for key in ("name", "base_model_id", "is_active"))
    if unchanged:
        unchanged = all(model.get(section, {}).get(key) == value for section in ("params", "meta")
                        for key, value in payload[section].items())
    if not unchanged:
        path = "/api/v1/models/model/update" if model else "/api/v1/models/create"
        saved = api.json(path, payload)
        if not saved or saved.get("id") != MODEL_ID:
            raise RuntimeError("커스텀 모델 저장을 확인하지 못했습니다.")
    available = api.json("/api/models")
    if not any(row["id"] == MODEL_ID for row in available.get("data", [])):
        raise RuntimeError(f"모델 목록에서 {MODEL_ID}을 찾지 못했습니다.")
    print(f"커스텀 모델 확인 · {MODEL_ID}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Print the provisioning plan without reading keys.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--existing-connection", action="store_true",
                        help="Reuse the existing base model and only write Agent Office Tool, Filter and model.")
    mode.add_argument("--filter-only", action="store_true", help="Attach only the Filter to an existing Workspace model.")
    parser.add_argument("--model", help="Existing editable Workspace model ID for --filter-only.")
    parser.add_argument("--collector-url", help="Collector base URL as reached by the Open WebUI backend.")
    parser.add_argument("--export", type=Path, metavar="DIR", help="Write the standalone Filter and valve example offline.")
    args = parser.parse_args()
    if args.export and (args.existing_connection or args.model):
        parser.error("--export는 모델이나 연결 설정을 사용하지 않습니다.")
    if not args.export and bool(args.model) != args.filter_only:
        parser.error("--filter-only와 --model 기존_모델_ID를 함께 지정하세요.")
    try:
        collector = validate_url(args.collector_url or collector_url())
    except ValueError as error:
        parser.error(str(error))
    if args.export:
        if args.dry_run:
            print(f"필터 및 Valves 예시 내보내기 · {args.export}")
        else:
            export_filter(args.export, collector)
        return 0
    if args.dry_run:
        if args.filter_only:
            print(f"필터 설치 또는 갱신 · {FILTER_ID} / 수집기 {collector}")
            print(f"기존 모델 필터 목록에 추가 · {args.model}")
            return 0
        connection_action = "기존 연결 사용" if args.existing_connection else "연결 추가 또는 갱신"
        print(f"{connection_action} · {CONNECTION} / {HIVE_URL} / {HIVE_MODEL}")
        print(f"도구·필터 등록 및 활성화 · {TOOL_ID}, {FILTER_ID} / 수집기 {collector}")
        print(f"모델 등록 또는 갱신 · {MODEL_ID} / Native / 도구·필터 연결")
        return 0
    url, key = webui_settings()
    if not key:
        print("등록 대기 · 저장소 .env에 OPENWEBUI_API_KEY가 필요합니다.", file=sys.stderr)
        return 1
    try:
        api = Api(url, key)
        if args.filter_only:
            provision_filter(api, args.model, collector)
        else:
            provision(api, None if args.existing_connection else read_hive_key(), collector)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
