"""Deterministic, synthetic back-end packaging world. This file is inlined into the Open WebUI Tool."""

import json
import re
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from random import Random

KST = timezone(timedelta(hours=9))
TOOL_KINDS = {
    "glossary_lookup": "glossary", "catalog_search": "catalog", "catalog_table": "catalog",
    "clickhouse_query": "sql", "doc_search": "rag", "product_structure": "structure",
    "handoff_to_engineer": "handoff",
}
PROCESSES = {
    "die_attach": dict(name="DIE ATTACH", table="die_attach_inspect", equipment="DA-06", metric="DAF_DELAM_PCT",
                       baseline=0.2, ucl=0.7, parameter="cure_temp_c", before=175, after=159),
    "wire_bond": dict(name="WIRE BOND", table="wire_bond_inspect", equipment="WB-03", metric="BOND_LIFT_PCT",
                      baseline=0.3, ucl=0.8, parameter="bond_force_gf", before=38, after=33),
    "mold": dict(name="MOLD", table="mold_inspect", equipment="MD-02", metric="MOLD_VOID_PCT",
                 baseline=0.4, ucl=1.0, parameter="transfer_pressure_mpa", before=7.5, after=6.4),
    "final_test": dict(name="FINAL TEST", table="test_bin_summary", equipment="FT-04", metric="RETEST_BIN_PCT",
                       baseline=0.8, ucl=2.0, parameter="contact_resistance_mohm", before=45, after=98),
}
SCENARIOS = {
    "bond_lift": dict(process="wire_bond", decoy="mold", term="본드 리프트", failure_mode="BOND_LIFT",
                      suspect="캐필러리 교체", cause="캐필러리 교체 직후 본딩 하중 저하와 본드 리프트 증가",
                      verdict="이상 확인", component="wire"),
    "mold_void": dict(process="mold", decoy=None, term="보이드", failure_mode="MOLD_VOID_PCT",
                      suspect="이송 압력 변경", cause="이송 압력 하향 후 EMC 보이드율 상승",
                      verdict="이상 확인", component="emc"),
    "test_socket": dict(process="final_test", decoy="wire_bond", term="접촉 불량", failure_mode="CONTACT_FAIL",
                        suspect="테스트 소켓 마모", cause="소켓 마모로 재검 빈 급증. 정상 소켓 재검에서 제품 양품",
                        verdict="이상 확인", component="test_socket"),
    "daf_delam": dict(process="die_attach", decoy=None, term="DAF 박리", failure_mode="DAF_DELAM",
                      suspect="경화 온도 변경", cause="DAF 경화 온도 저하 후 다이 접착면 박리 증가",
                      verdict="이상 확인", component="daf"),
    "stale_data": dict(process=None, decoy="wire_bond", term="OOC", failure_mode="OOC",
                       suspect="FDC 원천 적재 지연", cause="FDC 원천 54시간 지연으로 이전 경보가 오늘 집계에 잔류",
                       verdict="데이터 이상", component=None),
}
_MART_QUERY = (
    "SELECT process, equipment_id, lot_id, failure_mode, term, metric, value, ucl, fdc_count, ooc_count "
    "FROM fab.anomaly_mart WHERE day = '{day}' AND (fdc_count > 0 OR ooc_count > 0) "
    "ORDER BY ooc_count DESC, fdc_count DESC LIMIT 6"
)

# Term, canonical code, related columns, definition, search aliases.
_GLOSSARY = (
    ("본드 리프트", "BOND_LIFT", "failure_mode,bond_lift_pct", "와이어 본드가 패드에서 들뜨는 불량", "bond lift,본딩 들뜸"),
    ("보이드", "MOLD_VOID_PCT", "mold_void_pct,transfer_pressure_mpa", "EMC 내부 기공의 면적 비율", "void,기공,몰드 공극"),
    ("OOC", "OOC", "ooc_count,value,ucl", "SPC 측정값이 관리한계를 벗어난 상태", "관리 이탈,관리 상한,이상감지,관리한계"),
    ("빈(bin)", "TEST_BIN", "bin,bin_count", "전기검사 결과를 분류한 번호", "빈,bin,빈 급증"),
    ("DAF 박리", "DAF_DELAM", "failure_mode,daf_delam_pct", "다이 접착 필름과 기판 사이가 분리되는 불량", "daf delamination,다이 박리"),
    ("캐필러리", "CAPILLARY", "equipment_id,change_item,bond_force_gf", "와이어를 안내하고 압력을 가하는 본딩 공구", "capillary,캐필러리 교체"),
    ("EMC", "EMC", "mold_void_pct,transfer_pressure_mpa", "칩을 보호하는 에폭시 몰딩 컴파운드", "molding compound,봉지재"),
    ("접촉 불량", "CONTACT_FAIL", "failure_mode,contact_resistance_mohm,bin", "테스트 소켓 접점 마모 등으로 전기가 끊기는 현상", "소켓 마모,test socket,테스트 소켓"),
    ("접촉 저항", "CONTACT_R", "contact_resistance_mohm", "테스트 핀과 제품 단자의 접촉 저항(mΩ)", "contact resistance"),
    ("재검률", "RETEST_PCT", "retest_bin_pct,bin_count", "전기검사에서 재검 빈으로 분류된 비율", "retest,재검 빈"),
    ("다이 접착", "DIE_ATTACH", "process,daf_delam_pct", "다이를 기판에 붙이는 조립 공정", "die attach"),
    ("와이어 본딩", "WIRE_BOND", "process,bond_force_gf", "다이와 기판의 패드를 와이어로 연결하는 공정", "wire bond"),
    ("몰딩", "MOLD", "process,transfer_pressure_mpa", "EMC로 조립품을 밀봉하는 공정", "mold,몰드"),
    ("최종 검사", "FINAL_TEST", "process,bin", "출하 전 전기적 특성과 기능을 검사하는 공정", "final test,FT"),
    ("이송 압력", "TRANSFER_PRESSURE", "transfer_pressure_mpa,before,after", "EMC를 금형으로 주입하는 압력(MPa)", "transfer pressure,전달 압력"),
    ("경화 온도", "CURE_TEMP", "cure_temp_c,before,after", "접착 필름을 경화시키는 열처리 온도(℃)", "cure temperature"),
    ("본딩 하중", "BOND_FORCE", "bond_force_gf,before,after", "본딩 공구의 패드 가압력(gf)", "bond force"),
    ("다이", "DIE", "component,owner_process", "웨이퍼에서 분리한 개별 반도체 칩", "die,칩"),
    ("서브스트레이트", "SUBSTRATE", "component,owner_process", "다이와 솔더볼 사이의 배선 기판", "substrate,기판"),
    ("다이 접착 필름", "DAF", "component,daf_delam_pct", "다이와 기판을 접착하는 필름", "die attach film"),
    ("금선", "AU_WIRE", "component,bond_lift_pct", "다이와 기판을 연결하는 금 와이어", "au wire,Au선"),
    ("동선", "CU_WIRE", "component,bond_lift_pct", "다이와 기판을 연결하는 구리 와이어", "cu wire,Cu선"),
    ("솔더볼", "SOLDER_BALL", "component,owner_process", "기판 밑면의 외부 연결용 납땜 범프", "solder ball"),
    ("패키지", "FBGA", "package,component", "미세 피치 볼 그리드 배열 패키지 유형", "FBGA,package"),
    ("로트", "LOT", "lot_id,day", "같은 조건에서 함께 추적하는 생산 묶음", "lot,LOT 번호"),
    ("설비", "EQUIPMENT", "equipment_id", "공정의 물리적 장비 식별자", "equipment,장비"),
    ("레시피", "RECIPE", "parameter,before,after", "설비에 적용되는 공정 조건 집합", "recipe,조건 변경"),
    ("4M 변경", "CHANGE_4M", "change_item,parameter,at", "인력·설비·재료·방법 변경 이력", "4M,change record"),
    ("이상 경보", "FDC_ALARM", "alarm_code,fdc_count,signal", "설비 센서 신호 기반 이상 감지 경보", "FDC,경보"),
    ("관리도", "SPC", "metric,value,ucl", "공정 지표와 관리한계를 함께 보는 통계 차트", "SPC,control chart"),
    ("적재 지연", "STALE_DATA", "day,source_day,loaded_at", "상위 테이블의 신규 적재가 지연된 상태", "stale data,데이터 이상,신선도,freshness"),
    ("계보", "LINEAGE", "source_day,loaded_at", "테이블 간의 원천과 파생 관계", "lineage,리니지"),
    ("보류", "HOLD", "disposition", "조사 완료까지 로트의 처분을 보류함", "hold,격리"),
    ("양품", "PASS", "disposition,product_ok", "최종 판정이 정상인 제품 또는 로트", "pass,정상"),
    ("샘플링", "SAMPLE", "sample,at,value", "일부 시점 또는 제품에서 대표값을 채취함", "sample,샘플"),
    ("작업 이력", "MES", "process,equipment_id,lot_id,disposition", "생산 로트의 공정 및 장비 이력", "mes,이력"),
)

_BASE = {"day": "Date", "process": "LowCardinality(String)", "equipment_id": "String", "lot_id": "String"}
_MEASURE = {"at": "DateTime", "sample": "UInt32", "metric": "String", "value": "Float64", "ucl": "Float64"}
_MART = {"source_day": "Date", "failure_mode": "String", "term": "String", "metric": "String",
         "value": "Float64", "ucl": "Float64", "fdc_count": "UInt32", "ooc_count": "UInt32"}
# Tables declare their columns once for both the catalog and executable synthetic data.
_TABLES = {
    "anomaly_mart": ("이상감지 일별 집계", "lot별 FDC 경보, SPC OOC 및 공정별 분석 시작점",
                     _MART, ("fdc_alarm_daily", "spc_measure", "mes_lot_hist"), "fab-data", 12_000),
    "fdc_trace_raw": ("FDC 원천 트레이스", "설비 센서 원천과 최종 적재 시각",
                      {"at": "DateTime", "signal": "Float64", "loaded_at": "DateTime"}, (), "equipment-data", 310_000),
    "fdc_alarm_daily": ("FDC 일별 경보", "원천 트레이스에서 정규화된 FDC 경보",
                        {"source_day": "Date", "fdc_count": "UInt32", "alarm_code": "String"},
                        ("fdc_trace_raw",), "equipment-data", 45_000),
    "spc_measure": ("SPC 공정 관리도", "설비·로트별 실측값과 관리 상한",
                    _MEASURE, (), "process-quality", 21_000),
    "mes_lot_hist": ("MES 로트 이력", "생산 공정·장비·처분·검사 이력",
                     {"at": "DateTime", "units": "UInt32", "disposition": "String"}, (), "mes-ops", 18_000),
    "eqp_event": ("설비 이벤트", "정비와 센서 경고 시각",
                  {"at": "DateTime", "detail": "String", "event_code": "String"}, (), "equipment-ops", 48_000),
    "recipe_change_log": ("레시피 변경 이력", "4M 조건의 변경 전후 값과 발생 시각",
                          {"at": "DateTime", "parameter": "String", "before": "Float64", "after": "Float64",
                           "change_item": "String"}, (), "process-ops", 3_000),
    "bom_package": ("FBGA 제품 구조", "구성품과 담당 공정",
                    {"package": "String", "component": "String", "owner_process": "String"}, (), "package-design", 1_000),
    "test_bin_summary": ("검사 빈 집계", "재검 빈과 정상 소켓 재검 결과",
                         _MEASURE | {"bin": "UInt32", "bin_count": "UInt32", "contact_resistance_mohm": "Float64",
                                     "retest_bin_pct": "Float64", "product_ok": "UInt32"},
                         ("spc_measure", "mes_lot_hist"), "test-eng", 32_000),
    "die_attach_inspect": ("다이 접착 검사", "열경화 온도와 DAF 박리율",
                           _MEASURE | {"daf_delam_pct": "Float64", "cure_temp_c": "Float64"},
                           ("spc_measure", "recipe_change_log"), "attach-eng", 38_000),
    "wire_bond_inspect": ("와이어 본드 검사", "캐필러리 보정 이후 본딩 하중과 본드 리프트율",
                          _MEASURE | {"bond_lift_pct": "Float64", "bond_force_gf": "Float64"},
                          ("spc_measure", "recipe_change_log"), "wire-eng", 42_000),
    "mold_inspect": ("몰드 검사", "이송 압력과 EMC 내부 보이드율",
                     _MEASURE | {"mold_void_pct": "Float64", "transfer_pressure_mpa": "Float64"},
                     ("spc_measure", "recipe_change_log"), "mold-eng", 36_000),
    "material_lot": ("자재 로트 추적", "DAF, 와이어, EMC 등 조립 자재 배치",
                     {"component": "String", "material_batch": "String"}, ("mes_lot_hist",), "material-ops", 4_000),
    "package_disposition": ("패키지 품질 판정", "설비 분석과 제품 양품 판정",
                            {"disposition": "String", "product_ok": "UInt32"},
                            ("mes_lot_hist", "test_bin_summary"), "process-quality", 9_000),
    "ingest_audit": ("원천 적재 감사", "소스 날짜, 적재 시각 및 상태",
                     {"source_day": "Date", "loaded_at": "DateTime", "table_fqn": "String", "state": "String"},
                     (), "fab-data", 2_000),
}
_SHARED_PROCESS_TABLES = {"spc_measure", "mes_lot_hist", "eqp_event", "recipe_change_log", "material_lot",
                          "package_disposition"}
_COMPONENTS = {
    "substrate": ("서브스트레이트", "die_attach", ()),
    "daf": ("DAF", "die_attach", ("DAF_DELAM",)),
    "die": ("다이", "die_attach", ("DIE_CRACK",)),
    "wire": ("Au/Cu 와이어", "wire_bond", ("BOND_LIFT", "BOND_LIFT_PCT", "WIRE_OPEN")),
    "emc": ("EMC", "mold", ("MOLD_VOID_PCT", "MOLD_VOID", "VOID")),
    "solder_ball": ("솔더볼", "final_test", ("BALL_OPEN",)),
    "test_socket": ("테스트 소켓", "final_test", ("CONTACT_FAIL", "RETEST_BIN_PCT")),
}
_PROCESS_SCENARIOS = {spec["process"]: spec for spec in SCENARIOS.values() if spec["process"]}
_FAILURE_COMPONENT = {mode: key for key, (_, _, modes) in _COMPONENTS.items() for mode in modes}
_STALE_LINEAGE = {"anomaly_mart", "fdc_alarm_daily", "fdc_trace_raw"}
_SQL_KEYWORDS = ("JOIN", "UNION", "INTERSECT", "EXCEPT", "WITH", "PRAGMA", "ATTACH")
_SQL_STRING = re.compile(r"'(?:''|[^'])*'")


def _tokens(value):
    return set(re.findall(r"[\w]+", value.lower().replace("_", " ")))


def _relevance(query, text):
    tokens = _tokens(query)
    lower = text.lower().replace("_", " ")
    phrase = " ".join(query.lower().replace("_", " ").split())
    return len(tokens & _tokens(lower)) + (3 if phrase and phrase in lower else 0)


def _schemas(name):
    return _BASE | _TABLES[name][2]


def _documents():
    docs = []
    references = (
        ("설비 매뉴얼", "설비 기동과 교정", "정비 후 기준 조건을 기록하고 기준 샘플 5개를 검사한다."),
        ("설비 매뉴얼", "점검 절차", "접촉부와 센서의 청결 및 영점 상태를 점검한다."),
        ("과거 사고 보고서", "동일 징후 재발 사례", "설비 변경 이후 지표와 LOT 시계열을 함께 비교했다."),
        ("과거 사고 보고서", "단발 센서 경보", "경보가 재현되지 않고 SPC가 정상인 경우 공정 이상을 해제했다."),
        ("SOP", "관리 상한 초과 대응", "제품 처분 전에 관리도, MES LOT, 설비 변경 시각을 대조한다."),
        ("SOP", "복구 후 검증", "정상 조건으로 복구하고 동일 로트를 재검하여 불량을 구분한다."),
        ("품질 기준서", "샘플 측정", "측정 단위와 설비별 관리 한계를 같은 날짜의 카탈로그에서 확인한다."),
    )
    for process, spec in PROCESSES.items():
        scenario = _PROCESS_SCENARIOS[process]
        series = [
            ("4M 변경 기록", scenario["suspect"], scenario["cause"] + " 사례의 변경 조건과 판정 절차를 기록했다."),
            ("과거 사고 보고서", scenario["term"] + " 추적", scenario["cause"] + " 사례에서 재검과 정비 이력을 대조했다."),
            *references,
        ]
        for index, (section, title, excerpt) in enumerate(series, 1):
            docs.append({"id": f"{spec['equipment']}-REF-{index:02}", "title": f"{spec['name']} · {title}",
                         "section": section, "process": process,
                         "excerpt": f"{spec['equipment']} {scenario['term']} 기준. {excerpt}"})
    for index, (section, title, excerpt) in enumerate((
        ("SOP", "FDC 적재 지연 대응", "스냅샷 원본 날짜와 적재 시각을 비교한다. 원천이 24시간 이상 지연된 집계는 공정 인계 근거에서 제외한다."),
        ("과거 사고 보고서", "이전 경보 잔류", "일별 머티리얼라이즈드 뷰가 재집계되었으나 FDC 원천이 갱신되지 않아 과거 경보가 남았다."),
        ("SOP", "카탈로그 신선도 확인", "계보를 anomaly_mart, fdc_alarm_daily, fdc_trace_raw 순서로 추적해 마지막 적재와 기대 주기를 확인한다."),
        ("운영 매뉴얼", "원천 재적재 후 검증", "적재 감사의 날짜가 복구된 후 동일 SQL로 SPC와 경보를 다시 대조한다."),
    ), 1):
        docs.append({"id": f"DATA-SOP-{index:02}", "title": title, "section": section, "process": "data",
                     "excerpt": excerpt})
    return docs


_DOCS = _documents()


class World:
    def __init__(self, day=None, scenario="auto"):
        self.today = datetime.now(KST).date() if day in (None, "today") else date.fromisoformat(str(day))
        self.day = self.today.isoformat()
        if scenario == "auto":
            scenario = tuple(SCENARIOS)[self.today.toordinal() % len(SCENARIOS)]
        self.scenario = SCENARIOS[scenario] | {"id": scenario, "query": _MART_QUERY.format(day=self.day)}
        self.reference = datetime.combine(self.today, datetime.min.time(), KST).replace(hour=18)
        self._datasets = self._make_rows()

    def glossary_lookup(self, term):
        ranked = []
        for label, code, columns, definition, aliases in _GLOSSARY:
            score = _relevance(term, f"{label} {code} {aliases} {definition}")
            if term.casefold().strip() in {label.casefold(), code.casefold(), *aliases.casefold().split(",")}:
                score += 10
            if score:
                ranked.append((score, {"term": label, "code": code, "columns": columns.split(","),
                                       "definition": definition}))
        ranked.sort(key=lambda item: item[0], reverse=True)
        return {"matches": [entry for _, entry in ranked[:4]]}

    def _allowed(self, table, process):
        if process is None:
            return table in _TABLES
        return process in PROCESSES and (table in _SHARED_PROCESS_TABLES or table == PROCESSES[process]["table"])

    def catalog_search(self, query, process=None):
        results = []
        for table, (title, description, *_unused) in _TABLES.items():
            if not self._allowed(table, process):
                continue
            score = _relevance(query, f"{table} {title} {description}")
            if process and table == PROCESSES[process]["table"]:
                score += 8
            if query and not score:
                continue
            results.append((score, {"fqn": f"fab.{table}", "title": title, "description": description}))
        results.sort(key=lambda entry: entry[0], reverse=True)
        return {"tables": [entry for _, entry in results[:8]]}

    def _freshness(self, table):
        stale = self.scenario["id"] == "stale_data" and table in _STALE_LINEAGE
        hours = {"fdc_trace_raw": 54, "fdc_alarm_daily": 53, "anomaly_mart": 52}[table] if stale else 1
        return {"freshness_at": (self.reference - timedelta(hours=hours)).isoformat(timespec="minutes"),
                "freshness_hours": hours}

    def catalog_table(self, fqn, process=None):
        table = fqn.lower().strip().removeprefix("fab.")
        if not self._allowed(table, process):
            return {"error": "등록된 테이블을 찾을 수 없거나 담당 공정의 조회 범위를 벗어났습니다."}
        title, description, _columns, upstream, owner, _volume = _TABLES[table]
        if process:
            upstream = tuple(item for item in upstream if self._allowed(item, process))
        downstream = [name for name, spec in _TABLES.items() if table in spec[3] and self._allowed(name, process)]
        fqn = f"fab.{table}"
        where = f"day = '{self.day}'" + (f" AND process = '{process}'" if process else "")
        columns = _schemas(table)
        if "sample" in columns:
            suggested = f"SELECT * FROM {fqn} WHERE {where} ORDER BY value DESC LIMIT 6"
        else:
            suggested = f"SELECT * FROM {fqn} WHERE {where} LIMIT 6"
        result = {
            "fqn": fqn, "title": title, "description": description, "columns": columns,
            "owner": owner, "tags": ["synthetic", "FBGA", process or "fab"],
            "lineage": {"upstream": [f"fab.{name}" for name in upstream],
                        "downstream": [f"fab.{name}" for name in downstream]},
            "upstreams": [{"fqn": f"fab.{name}", **self._freshness(name)} for name in upstream],
            **self._freshness(table), "suggested_sql": suggested,
        }
        if table == "anomaly_mart":
            result["suggested_sql"] = self.scenario["query"]
            result["validation_sql"] = (
                f"SELECT process, metric, max(value) AS value, max(ucl) AS ucl FROM fab.spc_measure "
                f"WHERE day = '{self.day}' GROUP BY process, metric LIMIT 4"
            )
        return result

    def doc_search(self, query, top_k=5, process=None):
        candidates = []
        for doc in _DOCS:
            if process and doc["process"] != process:
                continue
            score = 2 * _relevance(query, doc["title"]) + _relevance(query, doc["excerpt"])
            if score:
                candidates.append(doc | {"score": round(score / (score + 3), 2)})
        candidates.sort(key=lambda doc: doc["score"], reverse=True)
        return {"documents": candidates[:max(1, min(6, int(top_k)))], "query_kind": "keyword"}

    def product_structure(self, failure_mode=None, component=None):
        if failure_mode and not component:
            mode = failure_mode.upper().replace("-", "_").replace(" ", "_")
            component = _FAILURE_COMPONENT.get(mode)
            if component is None:
                match = self.glossary_lookup(failure_mode)["matches"]
                if match:
                    component = _FAILURE_COMPONENT.get(match[0]["code"])
            if component is None:
                return {"error": "제품 구조에 등록된 고장 모드가 없습니다."}
        if component:
            value = component.lower().strip().replace(" ", "_")
            component = next((key for key, (name, _, _) in _COMPONENTS.items()
                              if value in {key, name.lower().replace(" ", "_")}), value)
            if component not in _COMPONENTS:
                return {"error": "FBGA 구성품 또는 검사 인터페이스를 찾을 수 없습니다."}
        def node(key):
            name, process, _modes = _COMPONENTS[key]
            return {"component": key, "name": name, "process": process}

        die = node("die") | {"children": [node("wire")]}
        substrate = node("substrate") | {"children": [node("daf") | {"children": [die]}, node("solder_ball")]}
        result = {"bom": {"name": "FBGA", "children": [substrate, node("emc")]},
                  "test_interface": node("test_socket")}
        return result | node(component) if component else result

    def _make_rows(self):
        rng = Random(f"{self.day}/{self.scenario['id']}")
        tables = {table: [] for table in _TABLES}
        source_delayed = self.scenario["id"] == "stale_data"
        source_day = (self.today - timedelta(days=2)).isoformat() if source_delayed else self.day
        loaded_at = self._freshness("fdc_trace_raw")["freshness_at"]

        def put(table, base, **fields):
            tables[table].append(base | fields)

        for index, (process, spec) in enumerate(PROCESSES.items(), 1):
            lot = f"FBGA-{self.day.replace('-', '')}-{index:02}"
            base = dict(day=self.day, process=process, equipment_id=spec["equipment"], lot_id=lot)
            active = process == self.scenario["process"]
            decoy = process == self.scenario["decoy"]
            stale = decoy and source_delayed
            process_scenario = _PROCESS_SCENARIOS[process]
            change = process_scenario["suspect"] if active else "정기 상태 확인"
            shift = self.reference.replace(hour=9) + timedelta(minutes=44 * (index - 1))

            def stamp(minutes):
                return (shift + timedelta(minutes=minutes)).isoformat(timespec="minutes")

            alarm_count = 8 if stale else 3 if active else int(decoy)
            put("fdc_alarm_daily", base, source_day=source_day, fdc_count=alarm_count,
                alarm_code="FDC_DRIFT" if active or stale else "SENSOR_TRANSIENT" if decoy else "NONE")
            source_lot = lot.replace(self.day.replace("-", ""), source_day.replace("-", ""))
            source = base | {"day": source_day, "lot_id": source_lot}
            for sample in range(92):
                put("fdc_trace_raw", source, at=stamp(sample / 2).replace(self.day, source_day),
                    signal=round(2.1 + rng.random() * (0.7 if active or stale else 0.15), 3),
                    loaded_at=loaded_at)
            put("eqp_event", base, at=stamp(15), detail=change if active else (
                "센서 자가점검 중 단발 경보, 1분 이내 복구" if decoy and not stale else "현재 설비 알람 없음"
            ), event_code="4M_CHANGE" if active else "CHECK")
            parameter_value = spec["after"] if active else spec["before"]
            put("recipe_change_log", base, at=stamp(15), parameter=spec["parameter"],
                before=spec["before"], after=parameter_value, change_item=change)
            product_ok = not active or process == "final_test"
            disposition = "PASS" if product_ok else "HOLD"
            put("mes_lot_hist", base, at=stamp(42), units=2400, disposition=disposition)
            put("package_disposition", base, disposition=disposition, product_ok=int(product_ok))
            component = process_scenario["component"]
            put("material_lot", base, component=component, material_batch=f"SYN-MAT-{index:02}")
            for bom_id, (_, owner, _) in _COMPONENTS.items():
                if owner == process and bom_id != "test_socket":
                    put("bom_package", base, package="FBGA", component=bom_id, owner_process=owner)
            values = []
            for sample in range(6):
                level = spec["ucl"] * 1.26 if active and sample >= 3 else spec["baseline"]
                value = round(level * rng.uniform(0.90, 1.10), 3)
                values.append(value)
                sample_base = base | dict(at=stamp(4 + 6 * sample), sample=sample + 1, metric=spec["metric"],
                                          value=value, ucl=spec["ucl"])
                tables["spc_measure"].append(sample_base)
                detail = {spec["metric"].lower(): value,
                          spec["parameter"]: parameter_value if sample >= 3 else spec["before"]}
                if process == "final_test":
                    detail.update(bin=17, bin_count=round(value * 24), product_ok=int(product_ok))
                tables[spec["table"]].append(sample_base | detail)
            ooc_count = sum(value > spec["ucl"] for value in values)
            # A stale FDC branch can carry a previous high-incident score while current SPC is normal.
            put("anomaly_mart", base, source_day=source_day, failure_mode=process_scenario["failure_mode"],
                term=process_scenario["term"], metric=spec["metric"],
                value=round(spec["ucl"] * 1.55, 3) if stale else max(values), ucl=spec["ucl"],
                fdc_count=alarm_count, ooc_count=5 if stale else ooc_count)
            put("ingest_audit", base, source_day=source_day, loaded_at=loaded_at,
                table_fqn="fab.fdc_trace_raw", state="LATE" if source_delayed else "OK")
        return tables

    def clickhouse_query(self, sql, process=None):
        def failure(error):
            return {"error": error, "rows": [], "row_count": 0, "rows_scanned": 0, "elapsed_ms": 38}

        statement = sql.strip().removesuffix(";").strip()
        # Quoted values are data. Inspect the grammar without considering their contents.
        grammar = _SQL_STRING.sub(lambda match: "?".ljust(len(match[0])), statement)
        table_match = re.search(r"\bFROM\s+(?:fab\.)?([a-z_][a-z_0-9]*)\b", grammar, re.I)
        if (len(statement) > 1800 or not re.match(r"SELECT\s", grammar, re.I) or not table_match
                or len(re.findall(r"\bSELECT\b", grammar, re.I)) != 1 or ";" in grammar
                or "--" in grammar or "/*" in grammar or '"' in grammar
                or re.search(r"\b(?:" + "|".join(_SQL_KEYWORDS) + r")\b", grammar, re.I)):
            return failure("SYNTAX_ERROR: 단일 테이블 SELECT, WHERE, GROUP BY, ORDER BY, LIMIT을 사용하세요.")
        table = table_match.group(1).lower()
        if not self._allowed(table, process):
            return failure("UNKNOWN_TABLE 또는 조회 범위 밖입니다. 카탈로그에서 담당 테이블을 확인하세요.")

        # This in-memory database only holds one synthetic table. The authorizer also
        # blocks access to SQLite system tables and arbitrary functions.
        with closing(sqlite3.connect(":memory:")) as conn:
            try:
                columns = _schemas(table)
                definitions = ", ".join(
                    f'"{column}" {"REAL" if kind == "Float64" else "INTEGER" if kind.startswith("UInt") else "TEXT"}'
                    for column, kind in columns.items()
                )
                conn.execute(f"CREATE TABLE {table} ({definitions})")
                conn.executemany(
                    f"INSERT INTO {table} VALUES ({','.join('?' for _ in columns)})",
                    ([row[column] for column in columns] for row in self._datasets[table]
                     if process is None or row["process"] == process),
                )
                sql_functions = {"avg", "count", "countif", "date", "lower", "max", "min", "round", "sum",
                                 "todate", "today", "upper"}
                conn.create_function("toDate", 1, lambda value: str(value)[:10])
                conn.create_function("today", 0, lambda: self.day)

                class CountIf:
                    def __init__(self):
                        self.count = 0

                    def step(self, condition):
                        self.count += int(bool(condition))

                    def finalize(self):
                        return self.count

                conn.create_aggregate("countIf", 1, CountIf)
                def authorize(action, first, second, _db, _origin):
                    allowed = action == sqlite3.SQLITE_SELECT or (
                        action == sqlite3.SQLITE_READ and first == table
                    ) or (action == sqlite3.SQLITE_FUNCTION and second in sql_functions)
                    return sqlite3.SQLITE_OK if allowed else sqlite3.SQLITE_DENY

                conn.set_authorizer(authorize)
                budget = iter(range(500))
                conn.set_progress_handler(lambda: int(next(budget, None) is None), 1000)
                conn.row_factory = sqlite3.Row
                start, end = table_match.span()
                sqlite_statement = statement[:start] + f"FROM {table}" + statement[end:]
                cursor = conn.execute(f"SELECT * FROM ({sqlite_statement}) LIMIT 20")
                rows = [dict(row) for row in cursor]
            except sqlite3.Error as error:
                if str(error).startswith("no such column:"):
                    return failure("UNKNOWN_IDENTIFIER: 컬럼을 찾을 수 없습니다. catalog_table의 columns를 다시 확인하세요.")
                return failure("QUERY_ERROR: 지원하는 SELECT 문법과 카탈로그의 조회 예시를 확인하세요.")
        volume = _TABLES[table][5]
        selective = bool(re.search(r"\b(?:day|lot_id)\s*=\s*(?:\?|today\(|toDate\()", grammar, re.I))
        scan = volume // (40 if selective else 1) // (4 if process else 1)
        result = {"rows": rows, "row_count": len(rows), "rows_scanned": scan,
                  "elapsed_ms": 55 + min(1800, scan // 280)}
        if scan >= 40_000:
            result["warning"] = "OVER_WIDE_SCAN: day 또는 lot_id 조건을 추가하세요."
        if not rows:
            result["notice"] = "EMPTY_RESULT: 조회 조건에 해당하는 행이 없습니다."
        return result


def make_artifact(kind, title, *, items=None, metrics=None, sql=None, error=None):
    def brief(value, limit):
        return " ".join(str(value).split())[:limit]

    artifact = {"kind": brief(kind, 64), "title": brief(title, 160)}
    if items:
        artifact["items"] = [brief(item, 120) for item in items[:6]]
    if metrics:
        artifact["metrics"] = metrics
    if sql:
        artifact["sql"] = brief(sql, 300)
    if error:
        artifact["error"] = brief(error, 160)
    while len(json.dumps(artifact, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > 2048:
        if artifact.get("items"):
            artifact["items"].pop()
        elif "sql" in artifact:
            artifact.pop("sql")
        else:
            artifact.pop("metrics")
    return artifact


def _sql_preview(sql):
    without_comments = re.sub(r"'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|--[^\n]*|/\*.*?(?:\*/|$)",
                              lambda match: "?" if match[0].startswith(("'", '"')) else " ", sql, flags=re.S)
    return re.sub(r"(?<![\w.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b", "?", without_comments)


def artifact_for(name, result, args):
    kind = TOOL_KINDS[name]
    error = result.get("error")
    if name == "glossary_lookup":
        return make_artifact(kind, "표준 용어", error=error,
                             items=[f"{entry['term']} → {entry['code']}" for entry in result.get("matches", [])])
    if name == "catalog_search":
        return make_artifact(kind, "데이터 카탈로그 검색", error=error,
                             items=[entry["fqn"] for entry in result.get("tables", [])])
    if name == "catalog_table":
        lineage = result.get("lineage", {})
        items = [f"← {table}" for table in lineage.get("upstream", [])] + [
            f"→ {table}" for table in lineage.get("downstream", [])]
        if result.get("owner"):
            items += [f"담당 {result['owner']}"]
        return make_artifact(kind, result.get("fqn", "테이블 상세"), items=items, error=error,
                             metrics={"freshness_hours": result["freshness_hours"]} if "freshness_hours" in result else None)
    if kind == "sql":
        note = result.get("warning") or result.get("notice")
        return make_artifact(kind, "ClickHouse 조회 오류" if error else "ClickHouse 조회", error=error,
                             items=[note] if note else None, sql=None if error else _sql_preview(args.get("sql", "")),
                             metrics={"rows": result.get("row_count", 0), "rows_scanned": result.get("rows_scanned", 0),
                                      "ms": result.get("elapsed_ms", 0)})
    if kind == "rag":
        documents = result.get("documents", [])
        return make_artifact(kind, "문서 검색 근거", error=error,
                             items=[f"{doc['title']} · {doc['section']}" for doc in documents],
                             metrics={"score": documents[0]["score"]} if documents else None)
    if kind == "structure":
        component = result.get("component")
        process = result.get("process")
        items = [f"{result['name']} [{component}]", f"담당 공정 {PROCESSES[process]['name']}"] if process else []
        return make_artifact(kind, "FBGA 제품 구조", items=items, error=error)
    process = result.get("process") or args.get("process")
    items = [PROCESSES[process]["name"]] if process in PROCESSES else []
    return make_artifact(kind, "공정 조사 인계", items=items, error=error)


def tool_latency(kind, result):
    """Time in seconds for the synthetic operation, before the caller's speed multiplier."""
    if kind == "sql":
        return 1.9 + min(3.5, result.get("elapsed_ms", 0) / 400)
    return {"glossary": 0.45, "catalog": 1.35, "rag": 1.8, "structure": 1.4, "handoff": 1.2}[kind]
