"""Loopback-only fixtures. Store hook structure, never request bodies, credentials, or tool results."""

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel

app = FastAPI(title="agent_office_kit_openapi")
reports = {}
calls = {}


def record(request, name):
    # Explicit per-connection templates. Check separately whether global forwarding is active.
    chat = request.headers.get("X-Kit-Chat", "")
    message = request.headers.get("X-Kit-Message", "")
    fail = chat.startswith("agent_office_kit_failure_")
    if chat.startswith("agent_office_kit_"):
        calls.setdefault(chat, []).append({
            "tool": name, "fixture_failure": fail, "custom_message": message,
            "standard_chat_matches": request.headers.get("X-OpenWebUI-Chat-Id") == chat,
            "standard_message_matches": request.headers.get("X-OpenWebUI-Message-Id") == message,
        })
    return fail


class Lookup(BaseModel):
    query: str


@app.post("/catalog", operation_id="kit_catalog_search")
def catalog(body: Lookup, request: Request):
    """Find the public synthetic yield catalog table."""
    if record(request, "kit_catalog_search"):
        return {"error": {"code": "SYNTHETIC_UNAVAILABLE"}}
    return {"table": "fab.anomaly_mart", "fixture": "openapi"}


# Minimal stateless Streamable HTTP MCP server with JSON responses (no optional GET stream).
@app.post("/mcp", include_in_schema=False)
async def mcp(request: Request):
    msg = await request.json()
    method = msg.get("method")
    if "id" not in msg:
        return Response(status_code=202)
    reply = {"jsonrpc": "2.0", "id": msg["id"]}
    if method == "initialize":
        result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                  "serverInfo": {"name": "agent_office_kit_mcp", "version": "1"}}
    elif method == "tools/list":
        result = {"tools": [{"name": "clickhouse_query", "description": "Read synthetic yield data.",
                             "inputSchema": {"type": "object", "properties": {"sql": {"type": "string"}},
                                             "required": ["sql"]}}]}
    elif method == "tools/call" and msg["params"]["name"] == "clickhouse_query":
        fail = record(request, "clickhouse_query")
        text = "Synthetic fixture unavailable" if fail else "Synthetic yield: 99.1 percent"
        result = {"content": [{"type": "text", "text": text}], "isError": fail}
    elif method == "ping":
        result = {}
    else:
        return reply | {"error": {"code": -32601, "message": "Method not found"}}
    return reply | {"result": result}


@app.post("/trace/{chat}", include_in_schema=False)
async def trace(chat: str, request: Request):
    reports[chat] = await request.json()
    return {"ok": True}


@app.get("/observations/{chat}", include_in_schema=False)
def observations(chat: str):
    return {"hooks": reports.get(chat), "calls": calls.get(chat, [])}
