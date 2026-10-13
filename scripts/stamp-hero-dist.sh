#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail

# Usage: stamp-hero-dist.sh [dist-dir]
DIST="${1:-$(cd "$(dirname "$0")/../profiles/jacsk/dist" && pwd)}"
cd "$DIST"

# already stamped this run? skip
shopt -s nullglob
if compgen -G 'hero-[0-9][0-9][0-9][0-9]*' >/dev/null; then
  # still stamp if a fresh unstamped hero.mp4 appeared
  :
fi

need=0
for f in hero.mp4 hero.webm; do
  [[ -f "$f" ]] && need=1
done
[[ "$need" -eq 1 ]] || exit 0

STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="../archive/${STAMP}"
mkdir -p "$ARCHIVE"

stamp_one() {
  local src="$1"
  [[ -f "$src" ]] || return 0
  local ext="${src##*.}"
  local base="${src%.*}"          # hero | poster
  local dest="${base}-${STAMP}.${ext}"
  cp -a -- "$src" "$dest"
  cp -a -- "$src" "$ARCHIVE/$dest"
}

for f in hero.mp4 hero.webm hero.srt hero.vtt poster.jpg; do
  stamp_one "$f"
done

# keep json next to the stamped set
for f in manifest.json chapters.json; do
  [[ -f "$f" ]] || continue
  cp -a -- "$f" "$ARCHIVE/$f"
  if grep -qE 'hero\.(mp4|webm|srt|vtt)|poster\.jpg' "$f" 2>/dev/null; then
    sed -i.bak \
      -e "s/hero\\.mp4/hero-${STAMP}.mp4/g" \
      -e "s/hero\\.webm/hero-${STAMP}.webm/g" \
      -e "s/hero\\.srt/hero-${STAMP}.srt/g" \
      -e "s/hero\\.vtt/hero-${STAMP}.vtt/g" \
      -e "s/poster\\.jpg/poster-${STAMP}.jpg/g" \
      "$ARCHIVE/$f"
    rm -f "$ARCHIVE/$f.bak"
  fi
done

# optional: leave live names as hero.* so the site keeps working
echo "stamped ${STAMP} → $DIST and $ARCHIVE"
