"""
title: Agent Office local kit hook trace
id: agent_office_kit_trace
version: 1.0
"""
import json
from urllib.request import Request, urlopen

NAMES = {"glossary_lookup", "kit_catalog_search", "agent_office_kit_mcp_clickhouse_query"}


def names(rows):
    return sorted({name.split("/")[-1] for name in rows if name and name.split("/")[-1] in NAMES})


def sources(rows):
    return [dict(name=row["source"]["name"].split("/")[-1],
                 parameters=bool((row.get("metadata") or [{}])[0].get("parameters")),
                 document=bool(row.get("document")), marked=row.get("tool_result") is True)
            for row in rows if names([(row.get("source") or {}).get("name")])]


class Filter:
    async def inlet(self, body, __metadata__):
        __metadata__["kit_trace"] = {"inlet": {"tools_resolved": bool(__metadata__.get("tools"))},
                                     "request": [], "stream": {"chunks": 0, "names": [], "arguments": False,
                                                               "tool_results": False, "sources": False}}
        return body

    async def request(self, body, __metadata__):
        report = __metadata__.get("kit_trace")
        if report is not None:
            messages = body.get("messages", [])
            calls = [c for m in messages for c in m.get("tool_calls", [])]
            report["request"].append({
                "calls": names(c.get("function", {}).get("name") for c in calls),
                "arguments": any(c.get("function", {}).get("arguments") for c in calls),
                "tool_messages": sum(m.get("role") == "tool" for m in messages),
                "sources": sources(__metadata__.get("sources") or []),
            })
        return body

    async def stream(self, event, __metadata__):
        report = __metadata__.get("kit_trace")
        if report is not None:
            s = report["stream"]
            s["chunks"] += 1
            s["sources"] |= bool(event.get("sources"))
            for choice in event.get("choices", []):
                delta = choice.get("delta") or {}
                calls = delta.get("tool_calls", [])
                s["names"] = names(s["names"] + [c.get("function", {}).get("name") for c in calls])
                s["arguments"] |= any(c.get("function", {}).get("arguments") for c in calls)
                s["tool_results"] |= delta.get("role") == "tool"
        return event

    async def outlet(self, body, __metadata__):
        report = __metadata__.get("kit_trace")
        chat = __metadata__.get("chat_id", "")
        if report is None or not chat.startswith("agent_office_kit_"):
            return body
        last = body["messages"][-1]
        output = last.get("output", [])
        report["outlet"] = {
            "calls": [{"name": x["name"], "arguments": bool(x.get("arguments")),
                       "status": x.get("status"), "timing": all(k in x for k in ("started_at", "ended_at", "duration"))}
                      for x in output if x.get("type") == "function_call" and x.get("name") in NAMES],
            "outputs": sum(x.get("type") == "function_call_output" for x in output),
            "sources": sources(last.get("sources") or []),
            "meta_sources": sources(__metadata__.get("sources") or []),
        }
        req = Request("http://127.0.0.1:8931/trace/" + chat, json.dumps(report).encode(),
                      {"Content-Type": "application/json"})
        with urlopen(req, timeout=2):
            pass
        return body
