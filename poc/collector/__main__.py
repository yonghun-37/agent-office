"""Run a single local collector serving the built web app."""

import argparse
import os

import uvicorn

from .settings import setting


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("port", type=int, nargs="?", default=setting("PORT", "8790"))
    args = parser.parse_args()
    for name in ("CORS_ORIGINS", "RING_SIZE"):
        value = setting(name)
        if value:
            os.environ[name] = value
    uvicorn.run("collector.app:app", host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
