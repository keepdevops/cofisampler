#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail

DIST="${1:-$HOME/PUBLIC/cofisample/profiles/jacsk/dist}"
cd "$DIST"

[[ -f hero.mp4 || -f hero.webm ]] || exit 0

# If current hero.mp4 is already a symlink, resolve to the real file
real_src() {
  local f="$1"
  [[ -e "$f" ]] || return 1
  if [[ -L "$f" ]]; then readlink -f -- "$f"; else printf '%s\n' "$DIST/$f"; fi
}

# Don't restamp if the live file is already a stamped name we just linked
if [[ -L hero.mp4 ]]; then
  target="$(readlink -f hero.mp4 || true)"
  # only restamp when a *new* regular hero.mp4 was written over the link
  if [[ -n "$target" && -f hero.mp4 && ! -L hero.mp4 ]]; then
    :
  elif [[ -L hero.mp4 ]]; then
    # encoder didn't replace the symlink; nothing new
    [[ -f hero.mp4 && -L hero.mp4 && ! -f hero.mp4.bak ]] && exit 0
  fi
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
ARCH="../archive/${STAMP}"
mkdir -p "$ARCH"

stamp_pair() {
  local live="$1"   # hero.mp4
  [[ -e "$live" ]] || return 0
  local ext="${live##*.}"
  local base="${live%.*}"
  local stamped="${base}-${STAMP}.${ext}"

  if [[ -L "$live" ]]; then
    # encoder didn't drop a new file
    return 0
  fi

  cp -a -- "$live" "$stamped"
  cp -a -- "$stamped" "$ARCH/$stamped"
  ln -sfn -- "$stamped" "$live"
}

stamp_pair hero.mp4
stamp_pair hero.webm
stamp_pair hero.srt
stamp_pair hero.vtt
stamp_pair poster.jpg

for f in manifest.json chapters.json; do
  [[ -f "$f" ]] || continue
  cp -a -- "$f" "$ARCH/$f"
done

# keep manifest pointing at stable names (hero.mp4), not the stamp
printf '%s\n' "$STAMP" > .last-stamp
echo "cofisample play: $DIST/hero.mp4 -> hero-${STAMP}.mp4"
echo "archive: $ARCH"
