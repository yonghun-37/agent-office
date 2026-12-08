"""Stateless Streamable HTTP MCP fixtures for the local Ask demo."""

import asyncio
from contextlib import closing
import json
import math
import os
from pathlib import Path
import random
import re
import sqlite3
from typing import Literal

from fastapi import FastAPI, Request, Response

app = FastAPI(title="Agent Office synthetic demo")
PROJECT = Path(__file__).resolve().parent / "project"
PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2025-11-25")

TABLES = {
    "fab.yield_summary": {
        "description": "합성 후공정 최종 검사 수율. Synthetic backend final test yield by day and line.",
        "schema": {
            "observed_date": "TEXT", "line": "TEXT", "process": "TEXT",
            "tested_units": "INTEGER", "pass_units": "INTEGER", "missing_units": "INTEGER",
        },
        "lineage": ["demo.final_test_events → fab.yield_summary"],
        "freshness_hours": 2,
        "rows": [
            ("2026-12-07", "DEMO-LINE-A", "최종 검사", 1000, 997, 0),
            ("2026-12-08", "DEMO-LINE-A", "최종 검사", 1000, 991, 0),
            ("2026-12-08", "DEMO-LINE-B", "최종 검사", 1000, 991, 0),
        ],
    },
    "fab.anomaly_mart": {
        "description": "합성 이상 코드와 건수. Synthetic yield and anomaly counts by day and line.",
        "schema": {
            "observed_date": "TEXT", "line": "TEXT", "anomaly_code": "TEXT", "event_count": "INTEGER",
        },
        "lineage": ["fab.yield_summary → fab.anomaly_mart"],
        "freshness_hours": 36,
        "rows": [
            ("2026-12-06", "DEMO-LINE-A", "DEMO-DATA-LAG", 1),
            ("2026-12-07", "DEMO-LINE-A", "DEMO-YIELD-LOW", 1),
        ],
    },
}


def matches(query, text):
    terms = set(re.findall(r"\w+", query.casefold()))
    return sum(term in text.casefold() for term in terms)


def catalog_search(query):
    tables = []
    for fqn, table in TABLES.items():
        if matches(query, f"{fqn} {table['description']}"):
            tables.append({"fqn": fqn, "description": table["description"],
                           "freshness_hours": table["freshness_hours"]})
    return {"tables": tables}


def catalog_table(fqn):
    table = TABLES.get(fqn.strip().casefold())
    if table is None:
        raise ValueError("Unknown synthetic table. Use catalog_search to discover table names.")
    return {"fqn": fqn, **{key: value for key, value in table.items() if key != "rows"}}


def clickhouse_query(sql):
    if not re.match(r"\s*SELECT\b", sql, re.IGNORECASE):
        raise ValueError("Only a single SELECT statement is supported.")
    with closing(sqlite3.connect(":memory:")) as db:
        db.execute("ATTACH DATABASE ':memory:' AS fab")
        for fqn, table in TABLES.items():
            columns = ", ".join(f"{name} {kind}" for name, kind in table["schema"].items())
            placeholders = ", ".join("?" for _ in table["schema"])
            db.execute(f"CREATE TABLE {fqn} ({columns})")
            db.executemany(f"INSERT INTO {fqn} VALUES ({placeholders})", table["rows"])

        db.execute("PRAGMA query_only = ON")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 100_000)
        db.set_progress_handler(lambda: 1, 100_000)
        db.row_factory = sqlite3.Row
        rows = db.execute(sql).fetchmany(11)
        return {"rows": [dict(row) for row in rows[:10]], "truncated": len(rows) > 10}


def doc_search(query, top_k):
    if not 1 <= top_k <= 10:
        raise ValueError("top_k must be between 1 and 10.")
    hits = []
    for name in ("anomaly-codes.md", "yield-guide.md"):
        body = (PROJECT / name).read_text(encoding="utf-8")
        score = matches(query, body)
        if score:
            hits.append((score, {"path": name, "text": body}))
    hits.sort(key=lambda hit: hit[0], reverse=True)
    return {"hits": [hit for _, hit in hits[:top_k]]}


def tool(handler, description, **properties):
    return {
        "name": handler.__name__,
        "description": description,
        "inputSchema": {
            "type": "object", "properties": {key: {"type": kind} for key, kind in properties.items()},
            "required": list(properties), "additionalProperties": False,
        },
    }, handler


TOOLS = {
    "catalog": (
        tool(catalog_search, "Search synthetic fab table names and descriptions.", query="string"),
        tool(catalog_table, "Read a synthetic table's schema, lineage and freshness in hours.", fqn="string"),
    ),
    "clickhouse": (
        tool(clickhouse_query, "Query synthetic fab data with a single SELECT using SQLite syntax. "
             "Use fab.yield_summary or fab.anomaly_mart. Returns up to ten rows.", sql="string"),
    ),
    "docs": (
        tool(doc_search, "Search synthetic Korean yield criteria and anomaly code guides. "
             "top_k must be between 1 and 10.", query="string", top_k="integer"),
    ),
}


def latency_seconds():
    value = os.environ.get("MCP_DEMO_LATENCY")
    if value is None:
        return random.uniform(2, 6)
    try:
        seconds = float(value)
        if math.isfinite(seconds) and seconds >= 0:
            return seconds
    except ValueError:
        pass
    raise ValueError("MCP_DEMO_LATENCY must be a finite, non-negative number of seconds.")


def rpc_error(request_id, code, message):
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}


@app.post("/{server}/mcp", include_in_schema=False)
async def mcp(server: Literal["catalog", "clickhouse", "docs"], request: Request):
    try:
        msg = await request.json()
    except (ValueError, UnicodeError):
        return rpc_error(None, -32700, "Parse error")
    if not isinstance(msg, dict):
        return rpc_error(None, -32600, "Invalid request")
    request_id = msg.get("id")
    method = msg.get("method")
    if msg.get("jsonrpc") != "2.0" or not isinstance(method, str):
        return rpc_error(request_id, -32600, "Invalid request")
    if "id" not in msg:
        return Response(status_code=202)

    params = msg.get("params", {})
    if not isinstance(params, dict):
        return rpc_error(request_id, -32602, "Invalid params")
    tools = TOOLS[server]
    if method == "initialize":
        version = params.get("protocolVersion")
        result = {
            "protocolVersion": version if version in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": f"agent_office_demo_{server}", "version": "1"},
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": [definition for definition, _ in tools]}
    elif method == "tools/call":
        for definition, handler in tools:
            if params.get("name") == definition["name"]:
                break
        else:
            return rpc_error(request_id, -32602, "Unknown tool")
        args = params.get("arguments", {})
        properties = definition["inputSchema"]["properties"]
        types = {"string": str, "integer": int}
        if (not isinstance(args, dict) or args.keys() != properties.keys()
                or any(type(args[key]) is not types[prop["type"]] for key, prop in properties.items())):
            return rpc_error(request_id, -32602, "Invalid tool arguments")
        try:
            await asyncio.sleep(latency_seconds())
            output = {"synthetic": True, **handler(**args)}
            result = {"isError": False, "content": [{"type": "text", "text": json.dumps(output, ensure_ascii=False)}]}
        except (ValueError, sqlite3.Error) as exc:
            result = {"isError": True, "content": [{"type": "text", "text": str(exc)}]}
    else:
        return rpc_error(request_id, -32601, "Method not found")
    return {"jsonrpc": "2.0", "id": request_id, "result": result}
