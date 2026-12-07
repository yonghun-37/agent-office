You are a research agent. Use web search and official docs/GitHub source of open-webui. Do NOT write production code (small illustrative snippets ok).

Context: We are developing a custom model in Open WebUI (could be a Pipe Function, Filter, Tool, a Pipelines server, or an external OpenAI-compatible backend registered as a model). We want to visualize what the agent is doing in real time in a separate "virtual office" web UI (characters animating per step: thinking, retrieving docs/RAG, calling tools, writing answer, waiting, error).

Research and report (in Korean, markdown):
1. All the ways to capture agent step events from Open WebUI custom models in the current Open WebUI version (check latest releases, 2025-2026): __event_emitter__ / __event_call__ (status, citation, message, etc.), Filter inlet/outlet/stream hooks, Pipelines, Tools, native function calling, socket.io events in the Open WebUI frontend, webhooks, OpenTelemetry support if any, Langfuse integration.
2. How to forward those events to an external visualizer: e.g. emit to our own WebSocket/SSE server from inside the Pipe, or a sidecar collector, or Redis pub/sub. Pros/cons of each.
3. Can a visualization be embedded INSIDE Open WebUI (e.g. Artifacts / HTML rendering in chat, iframe via rich UI from tools, custom sidebar)? What are the limits?
4. A recommended event schema (JSON) for agent steps (session_id, user, step type, tool name, timestamps, status) that maps well onto Open WebUI's event emitter.
5. Recommended architecture with a simple diagram (ASCII), and pitfalls (multi-user, auth, latency, corporate on-prem/air-gapped environment).
Cite source URLs/doc pages and the Open WebUI version you verified against. Mark unverified items as "미검증".
