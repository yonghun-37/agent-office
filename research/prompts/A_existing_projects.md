You are a research agent. Use web search extensively. Do NOT write code.

Goal: We want to build a "virtual office" style visualization that shows an LLM agent (a custom model running inside Open WebUI) working in real time — e.g. a character walking to desks, reading docs, calling tools, thinking, etc.

Task: Survey EXISTING similar projects (open source preferred, 2023-2026). Examples of the genre to look for (verify each exists, do not invent): pixel-art agent offices for Claude Code / Codex / Cursor (e.g. "Pixel Agents" VS Code extension), AI Town (a16z), Generative Agents (Stanford "Smallville"), ChatDev visualizer, MetaGPT/AgentVerse visualizations, "Star Office UI", "agent office" / "claude office" / "AI office" repos, LangGraph/LangSmith-style agent trace visualizers with game-like UI, Gather.town-like agent rooms, isometric dashboards of agents, etc. Find more beyond these.

For each project report: name, URL, license, stars/activity (approx, with date checked), tech stack (Phaser / PixiJS / Three.js / React / Canvas, etc.), how it gets agent events (hooks, log tailing, websocket, OpenTelemetry...), what states/animations it shows, art style & asset source/license, and how reusable it is for our case (fork vs. reference only).

Output (in Korean, markdown):
1. Top 10-15 project table
2. Top 3 recommendations to fork or borrow from, with reasoning
3. Common architecture pattern (event source -> state mapping -> renderer)
4. List of agent states/animations commonly visualized
Mark anything you could not verify as "미검증". Include source URLs.
