#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
state="$repo_root/.agent-office"
demo="${AGENT_OFFICE_ASK_DEMO:-0}"
project="${AGENT_OFFICE_PROJECT_DIR:-$repo_root/opencode/demo/project}"
team="$state/team.json"
port="${AGENT_OFFICE_OPENCODE_PORT:-4096}"
action="${1:-serve}"

fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# -le 1 && $action =~ ^(serve|restart|stop|check)$ ]] || fail "사용법: $0 [serve|restart|stop|check]"
[[ $(realpath -m -- "$state") == "$state" ]] || fail '.agent-office 경로를 확인하세요.'
if [[ $demo == 1 ]]; then
    state=$(realpath -m -- "${ASK_DEMO_HOME:-$state/demo}")
    case "$state/" in "$repo_root/.agent-office/demo/"*) ;; *) fail 'ASK_DEMO_HOME은 .agent-office/demo 아래에 지정하세요.' ;; esac
    team="$state/team.json"
    [[ -f $team ]] || team="$repo_root/opencode/demo/team.demo.json"
    project="$repo_root/opencode/demo/project"
    port="${ASK_DEMO_OPENCODE_PORT:-8902}"
    mcp_port="${ASK_DEMO_MCP_PORT:-8903}"
fi
[[ $action != stop || -d $state ]] || exit 0
mkdir -p -- "$state"
exec 9>"$state/launcher.lock"
flock 9

# A record applies to the boot and PID namespace where the service was started.
pid_scope="$(</proc/sys/kernel/random/boot_id)/$(readlink /proc/self/ns/pid)"
process_start() {
    local stat
    local -a fields
    [[ $1 =~ ^[1-9][0-9]*$ ]] || return 1
    stat=$(<"/proc/$1/stat") || return 1
    read -ra fields <<< "${stat##*) }"
    [[ ${fields[0]:-Z} != Z && -n ${fields[19]:-} ]] || return 1
    printf '%s\n' "${fields[19]}"
}

running_pid() {
    local pid started scope
    [[ -f $state/$1.pid ]] && read -r pid started scope < "$state/$1.pid" || return 1
    [[ $scope == "$pid_scope" && -n $started && $(process_start "$pid" 2>/dev/null) == "$started" ]] || return 1
    printf '%s\n' "$pid"
}

record_pid() {
    local started
    started=$(process_start "$2") || return 1
    printf '%s %s %s\n' "$2" "$started" "$pid_scope" > "$state/$1.pid"
}

stop_service() {
    local pid
    if pid=$(running_pid "$1"); then
        kill -TERM "$pid" 2>/dev/null || true
        for ((i = 0; i < 100; i++)); do
            running_pid "$1" >/dev/null || break
            sleep 0.1
        done
        if running_pid "$1" >/dev/null; then
            printf '%s 종료 실패 (PID %s)\n' "$1" "$pid" >&2
            return 1
        fi
    fi
    rm -f -- "$state/$1.pid"
}

stop_services() {
    local status=0
    stop_service opencode && rm -f -- "$state/opencode.url" || status=1
    if [[ $demo == 1 ]]; then stop_service mcp || status=1; fi
    return "$status"
}

if [[ $action == stop ]]; then stop_services; exit; fi
if [[ $demo != 1 && ! -e $team ]]; then cp -- "$repo_root/opencode/team.example.json" "$team"; fi
if [[ $action == restart && $demo != 1 && -z ${AGENT_OFFICE_OPENCODE_PORT:-} && -f $state/opencode.url ]]; then
    read -r previous_url < "$state/opencode.url"
    [[ $previous_url =~ ^http://127[.]0[.]0[.]1:([0-9]{4,5})$ ]] || fail '기존 프로젝트 서버 주소를 확인하세요.'
    port=${BASH_REMATCH[1]}
fi
# OpenAI-compatible LLM settings come from the repo .env (OFFICE_* only); the process
# environment wins. The file is parsed, never sourced.
if [[ -f $repo_root/.env ]]; then
    while IFS= read -r line || [[ -n $line ]]; do
        [[ $line =~ ^[[:space:]]*(export[[:space:]]+)?(OFFICE_[A-Z0-9_]+)=(.*)$ ]] || continue
        name=${BASH_REMATCH[2]} value=${BASH_REMATCH[3]}
        value=${value%$'\r'}
        if [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]]; then value=${BASH_REMATCH[1]}; fi
        [[ -n ${!name+x} ]] || export "$name=$value"
    done < "$repo_root/.env"
fi
# The studio stores one unquoted, printable value per line. Never source this file.
if [[ -f $state/secrets.env ]]; then
    [[ ! -L $state/secrets.env && $(stat -c '%a' -- "$state/secrets.env") == 600 ]] ||
        fail 'secrets.env 파일과 600 권한을 확인하세요.'
    while IFS= read -r line || [[ -n $line ]]; do
        [[ $line =~ ^(OFFICE_STUDIO_(LLM|MCP)_[A-Z0-9_]+)=(.*)$ ]] || fail 'secrets.env 형식을 확인하세요.'
        export "${BASH_REMATCH[1]}=${BASH_REMATCH[3]}"
    done < "$state/secrets.env"
fi
export OFFICE_LLM_MODEL_FAST="${OFFICE_LLM_MODEL_FAST:-${OFFICE_LLM_MODEL:-}}"
unset NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE
build=(node "$repo_root/opencode/build-team-config.mjs" "$team" "$state/opencode")
if [[ $action == check ]]; then exec "${build[@]}" --check; fi

valid_port() { [[ $1 =~ ^[1-9][0-9]{3,4}$ ]] && (( $1 >= 1024 && $1 <= 65535 )); }
valid_port "$port" || fail 'OpenCode 포트는 1024–65535 중에서 지정하세요.'
collector_url="${AGENT_OFFICE_COLLECTOR_URL:-http://127.0.0.1:8790}"
if [[ $demo == 1 ]]; then
    valid_port "$mcp_port" && [[ $mcp_port != "$port" ]] || fail 'MCP에는 OpenCode와 다른 포트(1024–65535)를 지정하세요.'
    collector_url="${ASK_DEMO_COLLECTOR_URL:-$collector_url}"
    export AGENT_OFFICE_DEMO_CATALOG_URL="http://127.0.0.1:$mcp_port/catalog/mcp"
    export AGENT_OFFICE_DEMO_CLICKHOUSE_URL="http://127.0.0.1:$mcp_port/clickhouse/mcp"
    export AGENT_OFFICE_DEMO_DOCS_URL="http://127.0.0.1:$mcp_port/docs/mcp"
fi

# Only declare the upstream ready after authentication and activation of both local plugins.
check_plugins() {
    python3 -I - "$state/opencode.password" "$port" <<'PY'
import base64
import json
from pathlib import Path
import sys
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import build_opener, ProxyHandler, Request

credential = "opencode:" + Path(sys.argv[1]).read_text().strip()
request = Request(f"http://127.0.0.1:{sys.argv[2]}/api/plugin",
                  headers={"Authorization": "Basic " + base64.b64encode(credential.encode()).decode()})
client = build_opener(ProxyHandler({}))
deadline = monotonic() + 30
while monotonic() < deadline:
    try:
        with client.open(request, timeout=2) as response:
            plugins = json.load(response)["data"]
        active = {p["id"] for p in plugins if p["state"]["status"] == "active"}
        if {"office-ask-guard", "agent-office"} <= active:
            break
    except (URLError, TimeoutError):
        pass
    sleep(0.2)
else:
    sys.exit("OpenCode 인증 및 플러그인 활성화를 확인하지 못했습니다.")
PY
}

if [[ $action != restart ]] && running_pid opencode >/dev/null && { [[ $demo != 1 ]] || running_pid mcp >/dev/null; }; then
    [[ -s $state/opencode.url && $(<"$state/opencode.url") == "http://127.0.0.1:$port" ]] ||
        fail '기존 서버를 stop한 뒤 포트를 변경하세요.'
    check_plugins
    printf 'OpenCode 실행 중: http://127.0.0.1:%s\n' "$port"
    exit 0
fi

# OpenCode 2.3.2 always discovers this Linux system directory, including plugins.
if [[ -e /etc/opencode ]]; then
    printf '경고: /etc/opencode 시스템 설정이 있습니다. OpenCode 2.3.2는 이 설정도 읽습니다(수정하지는 않음).\n' >&2
fi
bundled="$repo_root/poc/.tools/opencode-v2/node_modules/.bin/opencode"
binary="${AGENT_OFFICE_OPENCODE_BIN:-}"
if [[ -z $binary ]]; then
    if [[ -x $bundled ]]; then binary="$bundled"; else binary=opencode; fi
fi
binary=$(command -v -- "$binary") && [[ -x $binary ]] || fail 'OpenCode 실행 파일을 찾을 수 없습니다.'
binary=$(realpath -- "$binary")
[[ -d $project ]] || fail 'AGENT_OFFICE_PROJECT_DIR 디렉터리를 확인하세요.'
if [[ $demo == 1 && ! -x $repo_root/poc/.venv/bin/python ]]; then fail 'poc/.venv를 먼저 설치하세요.'; fi
"${build[@]}"
stop_services

AGENT_OFFICE_COLLECTOR_URL="$collector_url" python3 -I - "$state" "$port" "${mcp_port:-}" <<'PY'
import ipaddress
import os
from pathlib import Path
import secrets
import socket
import sys
from urllib.parse import urlsplit

state = Path(sys.argv[1])
try:
    url = urlsplit(os.environ["AGENT_OFFICE_COLLECTOR_URL"])
    if url.scheme not in ("http", "https") or not url.hostname:
        raise ValueError
    try:
        local = ipaddress.ip_address(url.hostname).is_loopback
    except ValueError:
        local = url.hostname.rstrip(".").lower() == "localhost"
except ValueError:
    sys.exit("수집기 URL을 확인하세요.")
for port in filter(None, sys.argv[2:]):
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", int(port)))
        except OSError:
            sys.exit(f"포트 {port}를 사용할 수 없습니다.")
for name in ("opencode.password", "ask.token"):
    path = state / name
    try:
        with path.open("x") as stream:
            stream.write(secrets.token_urlsafe(32) + "\n")
    except FileExistsError:
        if path.is_symlink() or not path.is_file() or path.stat().st_size < 32:
            sys.exit(f"{name} 파일을 확인하세요.")
    path.chmod(0o600)
PY

mkdir -p -- "$state"/{home,logs,tmp,config,data,cache,state,runtime}
trap 'stop_services' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ $demo == 1 ]]; then
    (
        cd -- "$repo_root"
        exec nohup "$repo_root/poc/.venv/bin/python" -I -m uvicorn opencode.demo.mcp_demo:app --host 127.0.0.1 --port "$mcp_port"
    ) </dev/null >>"$state/logs/mcp.log" 2>&1 9>&- &
    record_pid mcp "$!"
    for ((i = 0; i < 100; i++)); do
        running_pid mcp >/dev/null || fail "MCP 시작 실패: $state/logs/mcp.log"
        if curl -qfsS --noproxy '*' --max-time 1 -H 'Content-Type: application/json' \
            -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' "$AGENT_OFFICE_DEMO_CATALOG_URL" >/dev/null 2>&1; then break; fi
        sleep 0.1
    done
    (( i < 100 )) || fail "MCP 준비 실패: $state/logs/mcp.log"
fi

(
    cd -- "$project"
    # Ignore inherited CLI overrides, package manager settings and startup hooks.
    for name in ${!OPENCODE_@} ${!NPM_CONFIG_@} ${!npm_config_@} ${!BUN_@} ${!XDG_@}; do unset "$name"; done
    unset BASH_ENV ENV NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE
    export HOME="$state/home" TMPDIR="$state/tmp" TMP="$state/tmp" TEMP="$state/tmp"
    export XDG_CONFIG_HOME="$state/config" XDG_DATA_HOME="$state/data" XDG_STATE_HOME="$state/state"
    export XDG_CACHE_HOME="$state/cache" XDG_RUNTIME_DIR="$state/runtime"
    export XDG_CONFIG_DIRS="$state/config" XDG_DATA_DIRS="$state/data"
    export npm_config_cache="$state/cache/npm" npm_config_prefix="$state/home/npm"
    export npm_config_userconfig="$state/config/npmrc" npm_config_globalconfig="$state/config/npmrc.global"
    export BUN_INSTALL="$state/home/bun" BUN_INSTALL_CACHE_DIR="$state/cache/bun" BUN_TMPDIR="$state/tmp"
    export BUN_RUNTIME_TRANSPILER_CACHE_PATH="$state/cache/transpiler"
    export OPENCODE_CONFIG_DIR="$state/opencode" OPENCODE_CONFIG_PROJECT_DISABLE=true
    export OPENCODE_DISABLE_CLAUDE_CODE=true OPENCODE_DISABLE_AUTOUPDATE=true OPENCODE_DISABLE_MODELS_FETCH=true
    export OPENCODE_PASSWORD="$(<"$state/opencode.password")" AGENT_OFFICE_COLLECTOR_URL="$collector_url"
    exec nohup "$binary" serve --hostname 127.0.0.1 --port "$port" --log-level error
) </dev/null >>"$state/logs/opencode.log" 2>&1 9>&- &
record_pid opencode "$!"
check_plugins || fail "OpenCode 시작 실패: $state/logs/opencode.log"
running_pid opencode >/dev/null || fail "OpenCode 프로세스 종료: $state/logs/opencode.log"
printf 'http://127.0.0.1:%s\n' "$port" > "$state/opencode.url"
chmod 600 "$state/opencode.url"
trap - EXIT INT TERM
printf 'OpenCode 준비 완료: http://127.0.0.1:%s\n' "$port"
