#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ask_home="${ASK_DEMO_HOME:-$HOME/.local/share/agent-office/ask-v2}"
log_dir="$HOME/.local/state/agent-office"
if [[ -n ${ASK_DEMO_HOME:-} ]]; then
    log_dir="$ask_home/logs"
fi
python="$repo_root/poc/.venv/bin/python"
opencode="$repo_root/poc/.tools/opencode-v2/node_modules/.bin/opencode"
opencode_port="${ASK_DEMO_OPENCODE_PORT:-8882}"
mcp_port="${ASK_DEMO_MCP_PORT:-8883}"

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

case "${1:-start}" in
    start|stop) [[ $# -le 1 ]] || fail "Usage: $0 [start|stop]" ;;
    *) fail "Usage: $0 [start|stop]" ;;
esac
if [[ ${1:-start} == stop && ! -d $ask_home ]]; then
    exit 0
fi
mkdir -p -- "$ask_home"
if [[ -n ${ASK_DEMO_HOME:-} ]]; then
    log_dir="$(cd -- "$ask_home" && pwd)/logs"
fi
ask_home="$(cd -- "$ask_home" && pwd)"
exec 9>"$ask_home/launcher.lock"
flock 9

# Record Linux process start time as well as PID so a stale record cannot stop a reused PID.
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
    local pid started
    [[ -f $1 ]] && read -r pid started < "$1" || return 1
    [[ -n $started && $(process_start "$pid" 2>/dev/null) == "$started" ]] || return 1
    printf '%s\n' "$pid"
}

stop_service() {
    local record="$ask_home/$1.pid" pid
    if pid=$(running_pid "$record"); then
        kill -TERM "$pid" 2>/dev/null || true
        for ((attempt = 0; attempt < 100; attempt++)); do
            running_pid "$record" >/dev/null || break
            sleep 0.1
        done
        if running_pid "$record" >/dev/null; then
            printf '%s did not stop (PID %s).\n' "$1" "$pid" >&2
            return 1
        fi
    fi
    rm -f -- "$record"
}

if [[ ${1:-start} == stop ]]; then
    status=0
    stop_service opencode || status=1
    stop_service mcp || status=1
    exit "$status"
fi

[[ -n ${HIVE_KEY_FILE:-} && -f $HIVE_KEY_FILE && -r $HIVE_KEY_FILE && -s $HIVE_KEY_FILE ]] ||
    fail 'Set HIVE_KEY_FILE to a readable, nonempty Hive key file.'
[[ -x $python && -x $opencode ]] || fail 'Install the PoC virtualenv and opencode binary first.'

print_collector_env() {
    printf 'export AGENT_OFFICE_OPENCODE_URL=%q\n' "$(<"$ask_home/opencode.url")"
    printf 'export AGENT_OFFICE_OPENCODE_AUTH="opencode:$(<%q)"\n' "$ask_home/opencode.password"
    printf 'export AGENT_OFFICE_ASK_TOKEN="$(<%q)"\n' "$ask_home/ask.token"
}

check_plugins() {
    "$python" - "$ask_home" <<'PY'
from pathlib import Path
import sys
import time

import httpx

state = Path(sys.argv[1])
auth = ("opencode", (state / "opencode.password").read_text().strip())
url = (state / "opencode.url").read_text().strip() + "/api/plugin"
with httpx.Client(auth=auth, trust_env=False, timeout=10) as client:
    for _ in range(60):
        response = client.get(url)
        if response.status_code == 503:
            time.sleep(0.5)
            continue
        response.raise_for_status()
        plugins = response.json()["data"]
        active = {p.get("id") for p in plugins if p["state"]["status"] == "active"}
        missing = {"office-ask-guard", "agent-office"} - active
        if not missing:
            break
        time.sleep(0.5)
    else:
        sys.exit("OpenCode did not activate the two demo plugins.")
PY
}

if running_pid "$ask_home/mcp.pid" >/dev/null && running_pid "$ask_home/opencode.pid" >/dev/null; then
    # Keep the existing configuration and credentials on repeated starts.
    check_plugins
    print_collector_env
    exit 0
fi
stop_service opencode
stop_service mcp
mkdir -p -- "$log_dir"

"$python" - "$repo_root" "$ask_home" "$HIVE_KEY_FILE" "$opencode_port" "$mcp_port" <<'PY'
import json
from pathlib import Path
import secrets
import shutil
import socket
import sys

repo, state, key_path = map(Path, sys.argv[1:4])
open_port, mcp_port = sys.argv[4:]
if not all(port.isascii() and port.isdigit() and str(int(port)) == port
           and 1 <= int(port) <= 65535 for port in (open_port, mcp_port)) or open_port == mcp_port:
    sys.exit("Provide two distinct, valid demo ports.")
for port in (open_port, mcp_port):
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", int(port)))
        except OSError:
            sys.exit(f"Demo port {port} is unavailable.")

for name in ("opencode.password", "ask.token"):
    path = state / name
    try:
        with path.open("x") as secret_file:
            secret_file.write(secrets.token_urlsafe(32) + "\n")
    except FileExistsError:
        if not path.is_file() or path.stat().st_size < 32:
            sys.exit(f"Invalid credential file: {path}")
    path.chmod(0o600)

config = json.loads((repo / "opencode/demo/opencode.template.json").read_text())
config["providers"]["hive"]["settings"]["apiKey"] = "{file:" + str(key_path.resolve()) + "}"
for server in config["mcp"]["servers"].values():
    server["url"] = server["url"].replace("__MCP_PORT__", mcp_port)

config_dir = state / "config/opencode"
plugins = config_dir / "plugins"
plugins.mkdir(parents=True, exist_ok=True)
for name in ("office-ask-guard.ts", "agent-office.ts"):
    shutil.copyfile(repo / "opencode" / name, plugins / name)

# Keep the production agents' default denial and add the demo's three extra read-only tools.
agents = config_dir / "agents"
agents.mkdir(parents=True, exist_ok=True)
demo_rules = "".join(
    f'  - {{ action: "{tool}", resource: "*", effect: allow }}\n'
    for tool in ("plant_catalog_catalog_search", "plant_catalog_catalog_table", "plant_docs_doc_search")
)
for name in ("office-analyst.md", "office-researcher.md"):
    source = (repo / "opencode/agents" / name).read_text()
    front, body = source[4:].split("\n---\n", 1)
    if not source.startswith("---\n") or '  - { action: "*", resource: "*", effect: deny }' not in front:
        sys.exit(f"Expected default-deny permissions in {name}")
    (agents / name).write_text("---\n" + front + "\n" + demo_rules + "---\n" + body)
temp_config = config_dir / "opencode.json.tmp"
temp_config.write_text(json.dumps(config, indent=2) + "\n")
temp_config.replace(config_dir / "opencode.json")
(state / "opencode.url").write_text(f"http://127.0.0.1:{open_port}\n")
PY

record_pid() {
    local started
    started=$(process_start "$2" 2>/dev/null) || return 1
    printf '%s %s\n' "$2" "$started" > "$ask_home/$1.pid"
}

ready() {
    local service=$1 status=$2
    shift 2
    for ((attempt = 0; attempt < 100; attempt++)); do
        running_pid "$ask_home/$service.pid" >/dev/null || return 1
        if [[ $(curl --noproxy '*' -s --max-time 1 -o /dev/null -w '%{http_code}' "$@") == "$status" ]]; then
            return 0
        fi
        sleep 0.1
    done
    return 1
}

cleanup_failed_start() {
    stop_service opencode || true
    stop_service mcp || true
}
trap cleanup_failed_start EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd -- "$repo_root"
nohup "$python" -m uvicorn opencode.demo.mcp_demo:app --host 127.0.0.1 --port "$mcp_port" \
    </dev/null >>"$log_dir/ask-demo-mcp.log" 2>&1 9>&- &
record_pid mcp "$!" &&
    ready mcp 200 -H 'Content-Type: application/json' \
        -d '{"jsonrpc":"2.0","id":1,"method":"ping"}' "http://127.0.0.1:$mcp_port/catalog/mcp" ||
    fail "MCP demo failed to start. See $log_dir/ask-demo-mcp.log."

(
    cd -- "$repo_root/opencode/demo/project"
    export XDG_CONFIG_HOME="$ask_home/config" XDG_DATA_HOME="$ask_home/data"
    export XDG_STATE_HOME="$ask_home/state" XDG_CACHE_HOME="$ask_home/cache"
    unset OPENCODE_CONFIG OPENCODE_CONFIG_CONTENT
    export OPENCODE_CONFIG_DIR="$ask_home/config/opencode"
    export OPENCODE_DISABLE_AUTOUPDATE=true OPENCODE_DISABLE_MODELS_FETCH=true
    export OPENCODE_PASSWORD="$(<"$ask_home/opencode.password")"
    export AGENT_OFFICE_COLLECTOR_URL="${ASK_DEMO_COLLECTOR_URL:-http://127.0.0.1:8790}"
    exec nohup "$opencode" serve --hostname 127.0.0.1 --port "$opencode_port" --log-level error
) </dev/null >>"$log_dir/ask-demo-opencode.log" 2>&1 9>&- &
record_pid opencode "$!" && ready opencode 401 "$(<"$ask_home/opencode.url")/api/info" ||
    fail "OpenCode demo failed to start. See $log_dir/ask-demo-opencode.log."
check_plugins

trap - EXIT INT TERM
print_collector_env
