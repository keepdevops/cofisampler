#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
# Start cofisample against the box's XWayland display (Mutter).
set -euo pipefail

PROFILE="${COFISAMPLE_PROFILE:-localhost}"
URL="${COFISAMPLE_URL:-http://127.0.0.1:4180}"
DISPLAY_NUM="${COFISAMPLE_DISPLAY:-}"
UID_NUM="$(id -u)"
RUNTIME="/run/user/${UID_NUM}"

die() { echo "error: $*" >&2; exit 1; }

# Prefer the Xwayland display Mutter is actually running.
if [[ -z "$DISPLAY_NUM" ]]; then
  if pgrep -a Xwayland >/dev/null 2>&1; then
    DISPLAY_NUM="$(
      pgrep -a Xwayland \
        | sed -n 's/.*Xwayland \(:[0-9][0-9]*\).*/\1/p' \
        | head -n1
    )"
  fi
fi
DISPLAY_NUM="${DISPLAY_NUM:-:0}"
export DISPLAY="$DISPLAY_NUM"

# Mutter rotates this filename every session.
AUTH=""
if [[ -n "${XAUTHORITY:-}" && -f "${XAUTHORITY}" ]]; then
  AUTH="$XAUTHORITY"
else
  AUTH="$(ls -1t "${RUNTIME}"/.mutter-Xwaylandauth.* 2>/dev/null | head -n1 || true)"
fi
[[ -n "$AUTH" && -f "$AUTH" ]] || die "no Mutter XWayland auth in ${RUNTIME} (is the graphical session logged in?)"
export XAUTHORITY="$AUTH"

command -v xset >/dev/null || die "xset not found (apt install x11-xserver-utils)"
if ! xset q >/dev/null 2>&1; then
  die "cannot use ${DISPLAY} with ${XAUTHORITY}. On the desktop terminal run: xhost +SI:localuser:$(id -un)"
fi

if ! curl -sfI --max-time 3 "$URL" >/dev/null; then
  die "app not answering at ${URL}"
fi

if command -v cofisample >/dev/null 2>&1; then
  CMD=(cofisample)
elif [[ -x "$(dirname "$0")/cofisample" ]]; then
  CMD=("$(dirname "$0")/cofisample")
elif [[ -x "$PWD/cofisample" ]]; then
  CMD=("$PWD/cofisample")
else
  die "cofisample not on PATH (run from the repo's scripts/ or export PATH)"
fi

echo "display     $DISPLAY"
echo "xauthority  $XAUTHORITY"
echo "profile     $PROFILE"
echo "url         $URL"
echo "cmd         ${CMD[*]} $PROFILE --url $URL"
echo

exec "${CMD[@]}" "$PROFILE" --url "$URL" "$@"
