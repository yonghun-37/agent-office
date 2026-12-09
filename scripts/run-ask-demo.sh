#!/usr/bin/env bash
set -euo pipefail
case "${1:-start}" in
    start) action=serve ;;
    stop) action=stop ;;
    *) printf '사용법: %s [start|stop]\n' "$0" >&2; exit 1 ;;
esac
[[ $# -le 1 ]] || { printf '사용법: %s [start|stop]\n' "$0" >&2; exit 1; }
export AGENT_OFFICE_ASK_DEMO=1
exec "$(dirname -- "${BASH_SOURCE[0]}")/run-opencode.sh" "$action"
