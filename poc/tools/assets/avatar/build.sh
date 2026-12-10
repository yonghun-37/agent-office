#!/usr/bin/env bash
# Build the deployable library and render the same Meshopt geometry for the editor and reviews.
set -euo pipefail
scripts=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$scripts/../../../.." && pwd)
common_git=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)
kit=${CHARACTER_KIT:-"$(dirname "$common_git")/.dev-archive/characters-authoring"}
screens=${AVATAR_SCREENSHOTS:-"$(dirname "$kit")/screenshots"}
blender=${BLENDER:-"$repo/poc/.tools/blender/blender-4.5.9-linux-x64/blender"}
public="$repo/poc/web/public/assets/characters"
work=$(mktemp -d "${TMPDIR:-/tmp}/bd-wardrobe.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$screens"
export BLENDER_USER_RESOURCES="$work/blender-config"
options=(-b --factory-startup -t "${BLENDER_THREADS:-6}" --python-exit-code 1)
"$blender" "${options[@]}" --python "$scripts/export.py" -- "$work/raw" --kit "$kit"
node "$scripts/pack.mjs" "$work/raw" "$work/review"
"$blender" "${options[@]}" --python "$scripts/sheets.py" -- "$work/review" "$public" "$screens" "$@"
node "$scripts/pack.mjs" --record
node "$scripts/pack.mjs" --check
