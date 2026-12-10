#!/usr/bin/env sh
set +x
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
exec node "$root/apps/bridge/bin/agent-office.mjs" serve "$@"
