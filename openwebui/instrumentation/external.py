"""Execution-site instrumentation for trusted Open WebUI HTTP tool connections."""

import inspect
import os

from starlette.datastructures import Headers

from .office import _office_wrap, office_step


def _request_metadata(headers):
    # Use only these two fields, even when the peer forwards additional user headers.
    def read(setting, default):
        value = headers.get(os.environ.get(setting, default))
        if not isinstance(value, str) or not value.strip() or "{{" in value:
            return None
        return value

    chat = read("FORWARD_SESSION_INFO_HEADER_CHAT_ID", "X-OpenWebUI-Chat-Id")
    message = read("FORWARD_SESSION_INFO_HEADER_MESSAGE_ID", "X-OpenWebUI-Message-Id")
    return {"chat_id": chat, "message_id": message} if chat and message else None


class OfficeOpenAPI:
    """ASGI middleware. Map (method, literal path) to public office_step keyword arguments."""

    def __init__(self, app, *, operations):
        self.app = app
        self.operations = operations

    async def __call__(self, scope, receive, send):
        operation = self.operations.get((scope.get("method"), scope.get("path")))
        if scope["type"] != "http" or operation is None:
            return await self.app(scope, receive, send)
        metadata = _request_metadata(Headers(scope=scope))
        if metadata is None:
            return await self.app(scope, receive, send)
        with office_step(metadata, **operation) as public:
            async def send_and_count(message):
                if message["type"] == "http.response.start" and message["status"] >= 400:
                    public["failed"] = True
                await send(message)

            return await self.app(scope, receive, send_and_count)


def office_mcp_tool(*, tool_kind=None, label=None, name=None, context_parameter="ctx"):
    """Wrap a Python MCP SDK FastMCP tool with an injected Context and HTTP transport."""
    def decorate(function):
        sig = inspect.signature(function)

        def span_for(args, kwargs):
            context = sig.bind_partial(*args, **kwargs).arguments.get(context_parameter)
            try:
                metadata = _request_metadata(context.request_context.request.headers)
            except (AttributeError, LookupError, ValueError, RuntimeError):
                metadata = None
            return office_step(metadata, name or function.__name__, tool_kind=tool_kind, label=label)

        return _office_wrap(function, span_for)
    return decorate
