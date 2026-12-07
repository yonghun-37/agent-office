#!/usr/bin/env bash
# Run from any directory. The product and its Git snapshot are read-only inputs.
set -euo pipefail
scripts=$(cd -- "$(dirname -- "$0")" && pwd)
authored=$(dirname "$scripts")
repo=$(cd "$authored/../../.." && pwd)
work="$authored/.work-v2"
blender=${BLENDER:-"$repo/poc/.tools/blender/blender-4.5.9-linux-x64/blender"}
python=${PYTHON:-python3}
export TMPDIR="$work/temp" BLENDER_USER_RESOURCES="$work/blender-user" PYTHONDONTWRITEBYTECODE=1
mkdir -p "$TMPDIR" "$BLENDER_USER_RESOURCES"
studio() {
    "$blender" -b -t "${BLENDER_THREADS:-4}" --python-exit-code 1 -P "$scripts/$1" -- "${@:2}"
}
studio export_members_v2.py "$work/raw"
studio export_motion_v2.py --out "$work/raw"
studio props_v2.py "$work/raw/props"
node "$scripts/pack_v2.mjs"
node "$scripts/check_v2.mjs"
for kind in office suit swatches; do
    studio lineup_v2.py --kind "$kind" --out "$work/lineup"
done
"$python" "$scripts/lineup_sheet_v2.py" "$work/lineup"
node "$scripts/preview-v2.mjs"
"$python" "$scripts/preview-sheets-v2.py"
