#!/usr/bin/env bash
set +x
set -euo pipefail
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd -- "$repo_root/poc"
if [[ ! -f web/dist/index.html ]]; then
    echo 'Build the web first with npm --prefix poc/web run build.' >&2
    exit 1
fi

state="$repo_root/.agent-office"
if [[ ${AGENT_OFFICE_ASK_DEMO:-} == 1 ]]; then
    state=$(realpath -m -- "${ASK_DEMO_HOME:-$state/demo}")
    case "$state/" in "$repo_root/.agent-office/demo/"*) ;; *) echo 'ASK_DEMO_HOME 경로를 확인하세요.' >&2; exit 1 ;; esac
fi
if [[ ${AGENT_OFFICE_ASK_DEMO:-} == 1 || ( -f $state/opencode.url && -z ${AGENT_OFFICE_OPENCODE_URL:-} ) ]]; then
    for file in opencode.url opencode.password ask.token opencode/roster.json; do
        [[ -s $state/$file ]] || { echo "질문 서버 파일이 없습니다: $state/$file" >&2; exit 1; }
    done
    AGENT_OFFICE_OPENCODE_URL="$(<"$state/opencode.url")"
    [[ $AGENT_OFFICE_OPENCODE_URL =~ ^http://127\.0\.0\.1:[0-9]{4,5}$ ]] || { echo '질문 서버 주소를 확인하세요.' >&2; exit 1; }
    AGENT_OFFICE_OPENCODE_AUTH="opencode:$(<"$state/opencode.password")"
    export AGENT_OFFICE_OPENCODE_URL AGENT_OFFICE_OPENCODE_AUTH
    # Asking is open to anyone on the page unless AGENT_OFFICE_ASK_USE_TOKEN=1.
    if [[ ${AGENT_OFFICE_ASK_USE_TOKEN:-} == 1 ]]; then
        AGENT_OFFICE_ASK_TOKEN="$(<"$state/ask.token")"
        export AGENT_OFFICE_ASK_TOKEN
    else
        unset AGENT_OFFICE_ASK_TOKEN
    fi
    export AGENT_OFFICE_TEAM_ROSTER="$state/opencode/roster.json"
fi
# The demo must not pick up production settings from the repo .env.
if [[ ${AGENT_OFFICE_ASK_DEMO:-} == 1 ]]; then
    export AGENT_OFFICE_DISABLE_DOTENV=1 AGENT_OFFICE_DATA_DIR="$state"
    export AGENT_OFFICE_PROJECT_DIR="$repo_root/opencode/demo/project"
fi
exec .venv/bin/python -m collector "$@"
