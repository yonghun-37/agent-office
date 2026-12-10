"""Run a single local collector serving the built web app."""

import argparse
import os

import uvicorn

from .settings import setting


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=setting("PORT", "8790"))
    args = parser.parse_args()
    for name in (
        "CORS_ORIGINS", "RING_SIZE", "AGENT_OFFICE_OPENCODE_URL", "AGENT_OFFICE_OPENCODE_AGENT",
        "AGENT_OFFICE_OPENCODE_AUTH", "AGENT_OFFICE_ASK_TOKEN", "AGENT_OFFICE_ASK_CONCURRENCY",
        "AGENT_OFFICE_ADMIN_TOKEN", "AGENT_OFFICE_UI_EDIT", "AGENT_OFFICE_UI_APPLY", "AGENT_OFFICE_WORKSPACE_ROOTS", "AGENT_OFFICE_ACTIVITY_MAP", "AGENT_OFFICE_OFFICE_CONFIG",
        "AGENT_OFFICE_ASK_TIMEOUT", "AGENT_OFFICE_ASK_KEEP_SESSIONS",
    ):
        value = setting(name)
        if value:
            os.environ[name] = value
    uvicorn.run("collector.app:app", host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
