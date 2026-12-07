"""
title: 후공정 이상감지 Tools
id: agent_office_backend_anomaly_tools
version: 1.2.0
requirements:
"""

# INSERT_SHARED_WORLD

import asyncio
import json
from datetime import datetime, timezone
from queue import Queue
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from pydantic import BaseModel, Field


def office_identity(metadata):
    message_id = metadata.get("message_id")
    if not message_id:
        message_id = metadata.setdefault("agent_office_message_id", uuid4().hex)
    run_id = "LOT-" + str(message_id).replace("-", "")[:8].upper()
    return run_id, str(metadata.get("chat_id") or run_id)[:128]


_WORLD_FIELDS = {"tool_kind", "artifact", "stage"}


def _send_event(url, event):
    request = Request(url, json.dumps(event).encode(), {"Content-Type": "application/json"})
    with urlopen(request, timeout=0.5):
        pass


def _send_events(queue):
    while True:
        url, event = queue.get()
        try:
            try:
                _send_event(url, event)
            except HTTPError as error:
                with error:
                    if error.code != 422 or not _WORLD_FIELDS.intersection(event):
                        continue
                    issues = json.load(error).get("detail", [])
                # A still-running v1 collector can reject new fields until it is upgraded.
                if issues and all(
                    issue.get("type") == "extra_forbidden" and
                    issue.get("loc", [None])[-1] in _WORLD_FIELDS for issue in issues
                ):
                    _send_event(url, {key: val for key, val in event.items() if key not in _WORLD_FIELDS})
        except Exception:
            pass


def _event_queue():
    try:
        queue = Queue(maxsize=256)
        Thread(target=_send_events, args=(queue,), daemon=True).start()
        return queue
    except Exception:
        return None


_EVENTS = _event_queue()


class OfficeRun:
    def __init__(self, valves, metadata):
        self.url = valves.COLLECTOR_URL.rstrip("/") + "/events" if valves.ENABLE_OFFICE_EVENTS else ""
        self.run_id, self.session = office_identity(metadata)

    def step(self, step_type, status, *, step_id=None, **fields):
        if not self.url or _EVENTS is None:
            return
        try:
            _EVENTS.put_nowait((self.url, {
                "schema_version": 1, "event_id": uuid4().hex, "session_id": self.session,
                "run_id": self.run_id, "agent_id": "agent_office_anomaly_analyst", "role": "analyst",
                "step_id": step_id or step_type, "step_type": step_type, "status": status,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
                **fields,
            }))
        except Exception:
            pass

TOOL_LABELS = {
    "glossary_lookup": "용어 정의 확인",
    "catalog_search": "카탈로그 검색",
    "catalog_table": "스키마 및 계보 확인",
    "clickhouse_query": "ClickHouse 조회",
    "doc_search": "관련 문서 검색",
    "product_structure": "패키지 구조 대조",
}


async def _status(emitter, description, done=False):
    if emitter:
        try:
            await emitter({"type": "status", "data": {"description": description, "done": done}})
        except Exception:
            pass


class Tools:
    class Valves(BaseModel):
        COLLECTOR_URL: str = "http://127.0.0.1:8790"
        TOOL_LATENCY_SCALE: float = Field(default=1.0, ge=0)
        ENABLE_OFFICE_EVENTS: bool = True

    def __init__(self):
        self.valves = self.Valves()

    async def _lookup(self, office, name, world, args, emitter):
        label = TOOL_LABELS[name]
        kind = TOOL_KINDS[name]
        fields = dict(step_id=uuid4().hex, parent_step_id="turn", tool_name=name, tool_kind=kind, label=label)
        fields["tool_call_id"] = fields["step_id"]
        office.step("tool", "started", artifact=make_artifact(kind, label), **fields)
        await _status(emitter, f"{label} 중")
        try:
            result = getattr(world, name)(**args)
            await asyncio.sleep(tool_latency(kind, result) * self.valves.TOOL_LATENCY_SCALE)
        except asyncio.CancelledError:
            office.step("tool", "cancelled", **fields)
            raise
        except (TypeError, ValueError):
            result = {"error": "도구 인자를 확인하세요."}
        artifact = artifact_for(name, result, args)
        outcome = "failed" if result.get("error") else "succeeded"
        office.step("tool", outcome, artifact=artifact, **fields)
        await _status(emitter, f"{label} {'실패' if outcome == 'failed' else '완료'}", done=True)
        return result

    async def _analyst_lookup(self, name, args, metadata, emitter):
        metadata = {} if metadata is None else metadata
        world = World(metadata.get("agent_office_day"))
        office = OfficeRun(self.valves, metadata)
        return await self._lookup(office, name, world, args, emitter)

    async def glossary_lookup(self, term: str, __metadata__=None, __event_emitter__=None) -> dict:
        """가상 후공정 용어의 표준 코드, 정의와 관련 열을 확인합니다.
        :param term: 보이드, 본드 리프트, OOC 등 확인할 용어 하나
        """
        return await self._analyst_lookup("glossary_lookup", {"term": term}, __metadata__, __event_emitter__)

    async def catalog_search(self, query: str, __metadata__=None, __event_emitter__=None) -> dict:
        """OpenMetadata에서 가상 후공정 테이블을 찾습니다.
        :param query: anomaly_mart, 공정 ID, 용어 또는 지표
        """
        return await self._analyst_lookup("catalog_search", {"query": query}, __metadata__, __event_emitter__)

    async def catalog_table(self, fqn: str, __metadata__=None, __event_emitter__=None) -> dict:
        """OpenMetadata의 열, 소유자, 계보, 상류 신선도와 실행 가능한 SQL 예시를 확인합니다.
        :param fqn: catalog_search에서 확인한 이름. 예 fab.anomaly_mart
        """
        return await self._analyst_lookup("catalog_table", {"fqn": fqn}, __metadata__, __event_emitter__)

    async def clickhouse_query(self, sql: str, __metadata__=None, __event_emitter__=None) -> dict:
        """가상 데이터에 읽기 전용 SELECT를 실행합니다. 카탈로그 예시 SQL을 권장합니다.
        :param sql: 단일 테이블 SELECT. WHERE와 LIMIT를 지원하며 결과는 20행 이하입니다.
        """
        return await self._analyst_lookup("clickhouse_query", {"sql": sql}, __metadata__, __event_emitter__)

    async def doc_search(self, query: str, top_k: int = 5, __metadata__=None, __event_emitter__=None) -> dict:
        """가상 장비 매뉴얼, 4M 변경 기록, 과거 사건 보고서 및 SOP를 검색합니다.
        :param query: 불량명, 관련 설비, 공정, 변경 사항 중 구체적 키워드
        :param top_k: 검색 결과 수. 기본 5
        """
        return await self._analyst_lookup(
            "doc_search", {"query": query, "top_k": top_k}, __metadata__, __event_emitter__,
        )

    async def product_structure(self, failure_mode: str | None = None, component: str | None = None,
                                __metadata__=None, __event_emitter__=None) -> dict:
        """FBGA BOM과 불량 모드 또는 부품의 담당 공정을 확인합니다.
        :param failure_mode: 조회에서 확인한 불량 코드 또는 용어
        :param component: 부품 ID 또는 이름. 불량 모드 확인 시 생략 가능
        """
        return await self._analyst_lookup(
            "product_structure", {"failure_mode": failure_mode, "component": component},
            __metadata__, __event_emitter__,
        )
