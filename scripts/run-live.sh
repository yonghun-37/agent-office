#!/usr/bin/env bash
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root/poc"
if [[ ! -f web/dist/index.html ]]; then
    echo 'Build the web first with npm --prefix poc/web run build.' >&2
    exit 1
fi
if [[ ${AGENT_OFFICE_ASK_DEMO:-} == 1 ]]; then
    ask_home="${ASK_DEMO_HOME:-$HOME/.local/share/agent-office/ask-v2}"
    if [[ -d $ask_home ]]; then
        set +x
        for file in opencode.url opencode.password ask.token; do
            if [[ ! -s $ask_home/$file ]]; then
                echo "Missing Ask demo file: $ask_home/$file" >&2
                exit 1
            fi
        done
        AGENT_OFFICE_OPENCODE_URL="$(<"$ask_home/opencode.url")"
        AGENT_OFFICE_OPENCODE_AUTH="opencode:$(<"$ask_home/opencode.password")"
        AGENT_OFFICE_ASK_TOKEN="$(<"$ask_home/ask.token")"
        export AGENT_OFFICE_OPENCODE_URL AGENT_OFFICE_OPENCODE_AUTH AGENT_OFFICE_ASK_TOKEN
    fi
fi
exec .venv/bin/python -m collector "$@"
