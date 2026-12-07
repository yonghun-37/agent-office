#!/usr/bin/env bash
# Run from any directory. PYTHON must provide Pillow. Keep tool caches outside the product.
set -euo pipefail
scripts=$(cd -- "$(dirname -- "$0")" && pwd)
authored=$(dirname "$scripts")
repo=$(cd "$authored/../../.." && pwd)
blender=${BLENDER:-"$repo/poc/.tools/blender/blender-4.5.9-linux-x64/blender"}
python=${PYTHON:-python3}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
studio() {
    "$blender" -b --python-exit-code 1 -P "$scripts/studio.py" -- "$@"
}
for rev in 1 2 3; do
    studio lineup --rev "$rev" --out "$work/r$rev"
done
studio lineup --suit --out "$work/r3"
for member in leader query; do
    studio turn --member "$member" --out "$work/r3"
    studio turn --member "$member" --suit --out "$work/r3"
done
studio pose --out "$work/r3"
studio scene --out "$work/r3"
studio scene --zoom 2 --out "$work/r3"
studio export --out "$work/raw"
node "$scripts/pack.mjs" "$work/raw" "$authored/export"
"$python" "$scripts/sheets.py" "$work"
