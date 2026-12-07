#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root/poc"
if [[ ! -f web/dist/index.html ]]; then
    echo 'Build the web first with npm --prefix poc/web run build.' >&2
    exit 1
fi
exec .venv/bin/python -m collector "$@"
