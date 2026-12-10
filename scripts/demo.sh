#!/usr/bin/env sh
set +x
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
if [ "${AGENT_OFFICE_ASK_DEMO:-}" = 1 ]; then
  exec "$root/scripts/run.sh" "$@"
fi
if [ "$#" -ne 0 ]; then
  echo 'The isolated demo takes its settings from the environment.' >&2
  exit 2
fi
PATH="$PATH:$root/node_modules/.bin"
export PATH
exec node "$root/scripts/viewer-demo.mjs"
