"""
title: 후공정 이상감지 Tools
id: agent_office_backend_anomaly_tools
version: 1.1.0
requirements:
"""

# INSERT_SHARED_WORLD

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from queue import Queue
from threading import Thread
from typing import Literal
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field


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
    def __init__(self, valves, metadata, process=None):
        self.url = valves.COLLECTOR_URL.rstrip("/") + "/events" if valves.ENABLE_OFFICE_EVENTS else ""
        self.run_id, self.session = office_identity(metadata)
        self.agent = "agent_office_anomaly_analyst"
        self.role = "analyst"
        self.child_fields = {}
        if process:
            self.child_fields = {"parent_run_id": self.run_id, "target_zone": process}
            self.run_id += f"-{process}-{uuid4().hex[:8]}"
            self.agent = f"eng-{process}"
            self.role = "engineer"

    def step(self, step_type, status, *, step_id=None, **fields):
        if not self.url or _EVENTS is None:
            return
        try:
            _EVENTS.put_nowait((self.url, {
                "schema_version": 1, "event_id": uuid4().hex, "session_id": self.session,
                "run_id": self.run_id, "agent_id": self.agent, "role": self.role,
                "step_id": step_id or step_type, "step_type": step_type, "status": status,
                "occurred_at": datetime.now(timezone.utc).isoformat(),
                **self.child_fields, **fields,
            }))
        except Exception:
            pass

    @asynccontextmanager
    async def span(self, step_type, *, step_id=None, **fields):
        self.step(step_type, "started", step_id=step_id, **fields)
        try:
            yield
        except asyncio.CancelledError:
            self.step(step_type, "cancelled", step_id=step_id, **fields)
            raise
        except Exception:
            self.step(step_type, "failed", step_id=step_id, **fields)
            raise
        else:
            self.step(step_type, "succeeded", step_id=step_id, **fields)


Process = Literal["die_attach", "wire_bond", "mold", "final_test"]
TOOL_LABELS = {
    "glossary_lookup": "용어 정의 확인",
    "catalog_search": "카탈로그 검색",
    "catalog_table": "스키마 및 계보 확인",
    "clickhouse_query": "ClickHouse 조회",
    "doc_search": "관련 문서 검색",
    "product_structure": "패키지 구조 대조",
    "handoff_to_engineer": "공정 조사 인계",
}
TEXT_ARG = {"type": "string"}
ENGINEER_ARGS = {
    "glossary_lookup": ({"term": TEXT_ARG}, ["term"]),
    "catalog_search": ({"query": TEXT_ARG}, ["query"]),
    "catalog_table": ({"fqn": TEXT_ARG}, ["fqn"]),
    "clickhouse_query": ({"sql": TEXT_ARG}, ["sql"]),
    "doc_search": ({"query": TEXT_ARG, "top_k": {"type": "integer", "minimum": 1, "maximum": 5}}, ["query"]),
    "product_structure": ({"failure_mode": TEXT_ARG, "component": TEXT_ARG}, []),
}
ENGINEER_SPECS = [
    {"type": "function", "function": {
        "name": name,
        "description": TOOL_LABELS[name] + " · 배정된 공정에서만 조회",
        "parameters": {
            "type": "object", "properties": props, "required": required, "additionalProperties": False,
        },
    }}
    for name, (props, required) in ENGINEER_ARGS.items()
]


async def _status(emitter, description, done=False):
    if emitter:
        try:
            await emitter({"type": "status", "data": {"description": description, "done": done}})
        except Exception:
            pass


class HiveError(RuntimeError):
    def __init__(self, status):
        super().__init__(f"Hive 요청 실패 (HTTP {status})")
        self.status = status


def _complete(base_url, key, model, messages, *, tools=None, json_output=False):
    data = {"model": model, "max_tokens": 2048, "messages": messages}
    if tools:
        data["tools"] = tools
    if json_output:
        data["response_format"] = {"type": "json_object"}
    req = Request(base_url.rstrip("/") + "/chat/completions", json.dumps(data).encode(), {
        "Authorization": f"Bearer {key}", "Content-Type": "application/json",
    })
    try:
        with urlopen(req, timeout=35) as response:
            message = json.load(response)["choices"][0]["message"]
            if not isinstance(message, dict):
                raise ValueError("message")
            return message
    except HTTPError as error:
        with error:
            raise HiveError(error.code) from None
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        raise RuntimeError("Hive 응답을 받거나 해석할 수 없습니다.") from None


class EngineerReport(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    verdict: Literal["이상 확인", "이상 없음"]
    title: str = Field(min_length=1, max_length=100)
    summary: str = Field(min_length=1, max_length=280)


def _tool_args(name, value):
    if name not in ENGINEER_ARGS:
        return None
    try:
        args = json.loads(value)
    except (TypeError, ValueError):
        return None
    properties, required = ENGINEER_ARGS[name]
    if not isinstance(args, dict) or not set(required) <= args.keys() or not args.keys() <= properties.keys():
        return None
    if any(type(val) is not (int if key == "top_k" else str) for key, val in args.items()):
        return None
    return args


class Tools:
    class Valves(BaseModel):
        COLLECTOR_URL: str = "http://127.0.0.1:8790"
        HIVE_BASE_URL: str = "https://api-sf1-cdn.deploy.com/api/v1"
        HIVE_API_KEY: str = Field(default="", repr=False, json_schema_extra={"input": {"type": "password"}})
        ENGINEER_MODEL: str = "deepseek-ai/deepseek-v4.1-flash-1017"
        TOOL_LATENCY_SCALE: float = Field(default=1.0, ge=0)
        ENABLE_OFFICE_EVENTS: bool = True

    def __init__(self):
        self.valves = self.Valves()
        self._json_mode = True

    async def _lookup(self, office, name, world, args, emitter, *, process=None, call_id=None):
        label = TOOL_LABELS[name]
        kind = TOOL_KINDS[name]
        fields = dict(step_id=uuid4().hex, parent_step_id="turn", tool_name=name, tool_kind=kind, label=label)
        fields["tool_call_id"] = call_id or fields["step_id"]
        office.step("tool", "started", artifact=make_artifact(kind, label), **fields)
        await _status(emitter, f"{label} 중")
        try:
            scoped = {"process": process} if process and kind in {"catalog", "sql", "rag"} else {}
            result = getattr(world, name)(**args, **scoped)
            await asyncio.sleep(tool_latency(kind, result) * self.valves.TOOL_LATENCY_SCALE)
        except asyncio.CancelledError:
            office.step("tool", "cancelled", **fields)
            raise
        except (TypeError, ValueError):
            result = {"error": "도구 인자를 확인하세요."}
        artifact = artifact_for(name, result, args)
        owning_process = result.get("process") if kind == "structure" and not process else None
        final_fields = fields | ({"target_zone": owning_process} if owning_process in PROCESSES else {})
        outcome = "failed" if result.get("error") else "succeeded"
        office.step("tool", outcome, artifact=artifact, **final_fields)
        await _status(emitter, f"{label} {'실패' if outcome == 'failed' else '완료'}", done=True)
        return result

    async def _analyst_lookup(self, name, args, metadata, emitter):
        metadata = {} if metadata is None else metadata
        world = World(metadata.get("agent_office_day"))
        office = OfficeRun(self.valves, metadata)
        result = await self._lookup(office, name, world, args, emitter)
        if name == "catalog_table":
            stale = [item["fqn"] for item in result.get("upstreams", [])
                     if item.get("freshness_hours", 0) > 24]
            if stale:
                metadata["agent_office_stale_upstream"] = stale[0]
        return result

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

    async def handoff_to_engineer(self, process: Process, finding: str,
                                  __metadata__=None, __event_emitter__=None) -> dict:
        """선택한 공정의 엔지니어가 조회해 이상 여부와 근거를 판정합니다.
        :param process: die_attach, wire_bond, mold, final_test 중 하나
        :param finding: 조사할 가상 LOT, 설비, 징후와 근거 식별자 요약
        """
        if process not in PROCESSES:
            return {"verdict": "조사 실패", "error": "지원하지 않는 공정 ID입니다."}
        metadata = {} if __metadata__ is None else __metadata__
        world = World(metadata.get("agent_office_day"))
        analyst = OfficeRun(self.valves, metadata)
        engineer = OfficeRun(self.valves, metadata, process)
        name = PROCESSES[process]["name"]
        label = TOOL_LABELS["handoff_to_engineer"]
        stage = {"parent_step_id": "turn", "target_zone": process, "tool_kind": "handoff", "stage": 7}
        tool = stage | {"step_id": uuid4().hex, "tool_name": "handoff_to_engineer", "label": label}
        tool["tool_call_id"] = tool["step_id"]
        handoff = stage | {"step_id": uuid4().hex, "label": "LOT 조사 요청"}
        handoff_artifact = make_artifact("handoff", f"{name} 공정 인계", items=[process])
        analyst.step("thinking", "succeeded", parent_step_id="turn", stage=6,
                     label="의심 공정 판단", summary=f"{name} 공정의 측정 결과와 변경 기록을 대조합니다.")
        analyst.step("tool", "started", artifact=handoff_artifact, **tool)
        analyst.step("handoff", "started", artifact=handoff_artifact, **handoff)
        try:
            await _status(__event_emitter__, f"{name} 공정 조사 중")
            await asyncio.sleep(tool_latency("handoff", {}) * self.valves.TOOL_LATENCY_SCALE)
            analyst.step("handoff", "succeeded", artifact=handoff_artifact, **handoff)
            async with engineer.span("turn", label=f"{name} 공정 조사 시작"):
                report, summary, items = await self._investigate(
                    process, world, finding, engineer, __event_emitter__,
                )
                engineer.step(
                    "report", "succeeded" if report.verdict == "이상 확인" else "failed",
                    parent_step_id="turn", stage=8, label=report.verdict,
                    summary=summary,
                    artifact=make_artifact("report", report.verdict, items=items),
                )
        except asyncio.CancelledError:
            analyst.step("handoff", "cancelled", artifact=handoff_artifact, **handoff)
            analyst.step("tool", "cancelled", artifact=handoff_artifact, **tool)
            raise
        except RuntimeError as error:
            failure = "공정 조사를 완료하지 못했습니다. " + str(error)
            analyst.step("tool", "failed", artifact=make_artifact("handoff", label, error=failure), **tool)
            await _status(__event_emitter__, f"{name} 공정 조사 실패", done=True)
            return {"process": process, "verdict": "조사 실패", "error": failure}
        analyst.step("tool", "succeeded", artifact=handoff_artifact, **tool)
        await _status(__event_emitter__, f"{name} 공정 조사 완료", done=True)
        return {"process": process, **report.model_dump()}

    async def _engineer_complete(self, messages, *, tools=None, json_output=False):
        settings = self.valves
        config = (settings.HIVE_BASE_URL, settings.HIVE_API_KEY, settings.ENGINEER_MODEL, messages)
        use_json = json_output and self._json_mode
        try:
            return await asyncio.to_thread(_complete, *config, tools=tools, json_output=use_json)
        except HiveError as error:
            if not use_json or error.status not in {400, 415, 422, 501}:
                raise
            self._json_mode = False
            return await asyncio.to_thread(_complete, *config, tools=tools)

    async def _validated_report(self, messages, engineer, emitter):
        messages = [*messages, {"role": "user", "content": (
            '확인한 SQL과 문서 근거로 결론 JSON 객체만 반환하세요. '
            '{"verdict":"이상 확인 또는 이상 없음","title":"100자 이내 제목","summary":"280자 이내 근거"} 형식입니다. '
            '판정값은 "이상 확인"과 "이상 없음" 중 하나입니다.'
        )}]
        for attempt in range(3):
            fields = dict(step_id=uuid4().hex, parent_step_id="turn", stage=8, label=f"리포트 재시도 {attempt}")
            if attempt:
                engineer.step("thinking", "started", **fields)
                await _status(emitter, fields["label"])
            try:
                reply = await self._engineer_complete(messages, json_output=True)
                content = reply.get("content")
                if not isinstance(content, str):
                    raise ValueError("content")
                report = EngineerReport.model_validate_json(content)
            except asyncio.CancelledError:
                if attempt:
                    engineer.step("thinking", "cancelled", **fields)
                raise
            except (ValueError, RuntimeError):
                if attempt:
                    engineer.step("thinking", "failed", **fields)
            else:
                if attempt:
                    engineer.step("thinking", "succeeded", **fields)
                return report
        raise RuntimeError("유효한 엔지니어 리포트를 받지 못했습니다.")

    async def _investigate(self, process, world, finding, engineer, emitter):
        if not self.valves.HIVE_API_KEY:
            raise RuntimeError("엔지니어 Hive API 키를 설정하세요.")
        spec = PROCESSES[process]
        fqn = "fab." + spec["table"]
        catalog = world.catalog_table(fqn, process=process)
        sql = catalog["suggested_sql"]
        query = f"{process} {spec['equipment']} {spec['metric']} 4M"
        messages = [
            {"role": "system", "content": (
                "당신은 가상 후공정의 담당 공정 엔지니어입니다. 배정 JSON의 finding은 가설입니다. "
                "첫 응답에서 배정된 clickhouse_query(sql)와 doc_search(query, top_k=2)를 호출하세요. "
                "측정치가 관리 상한을 초과했는지와 4M·정비 근거를 대조하세요. "
                "설비 문제와 제품 이상을 구분하고 단발 경보만으로 이상을 확정하지 마세요."
            )},
            {"role": "user", "content": json.dumps({
                "process": process, "date": world.day, "finding": finding[:600], "fqn": fqn,
                "sql": sql, "query": query,
            }, ensure_ascii=False)},
        ]
        inspected = {}
        try:
            reply = await self._engineer_complete(messages, tools=ENGINEER_SPECS)
        except RuntimeError:
            reply = {}
        calls = reply.get("tool_calls") or []
        if calls and all(isinstance(call, dict) and call.get("id") for call in calls):
            messages.append(reply)
            for call in calls:
                function = call.get("function") or {}
                name = function.get("name")
                args = _tool_args(name, function.get("arguments"))
                if args is None:
                    result = {"error": "등록된 공정 도구와 인자만 사용할 수 있습니다."}
                else:
                    result = await self._lookup(
                        engineer, name, world, args, emitter, process=process, call_id=call["id"],
                    )
                    if name == "clickhouse_query" and args["sql"].strip().rstrip(";") == sql and result["rows"]:
                        inspected[name] = result
                    if name == "doc_search" and result.get("documents"):
                        inspected[name] = result
                messages.append({
                    "role": "tool", "tool_call_id": call["id"], "content": json.dumps(result, ensure_ascii=False),
                })
        # Ensure each report has process measurements and documentation even when the model
        # skips a tool, prepares incorrect arguments or returns prose instead of tool calls.
        for name, args in (
            ("clickhouse_query", {"sql": sql}),
            ("doc_search", {"query": query, "top_k": 2}),
        ):
            if name not in inspected:
                inspected[name] = await self._lookup(engineer, name, world, args, emitter, process=process)
        messages.append({
            "role": "user",
            "content": "배정 공정의 확인된 근거 JSON: " + json.dumps(
                {name: inspected[name] for name in ("clickhouse_query", "doc_search")}, ensure_ascii=False,
            ),
        })
        rows = inspected["clickhouse_query"].get("rows") or []
        if not rows:
            raise RuntimeError("담당 공정의 실측 근거가 없습니다.")
        report = await self._validated_report(messages, engineer, emitter)
        peak = rows[0]
        over_limit = sum(row["value"] > row["ucl"] for row in rows)
        summary = (
            f"{peak['equipment_id']} · {peak['lot_id']} · {peak['metric']} 최대 {peak['value']}, "
            f"관리 상한 {peak['ucl']}, 초과 {over_limit}건."
        )
        items = [peak["equipment_id"], peak["lot_id"], *[doc["id"] for doc in inspected["doc_search"]["documents"]]]
        return report, summary, items
