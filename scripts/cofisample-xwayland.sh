#!/usr/bin/env bash
#
# The Linux entry point: run cofisample against a Wayland desktop's XWayland
# display (Mutter — GNOME).
#
# Everything else in this repo is display-agnostic because it drives a HEADLESS
# Chromium. This exists for the case that is not: filming an application that is
# already on screen in a logged-in graphical session, where Chromium has to
# attach to the real display rather than start its own. On macOS there is
# nothing to do — the window server is always there. On Wayland there are two
# things, and both of them move.
#
#   THE DISPLAY   Mutter runs XWayland on a display number it picks, so :0 is a
#                 guess. `pgrep -a Xwayland` is asked first and :0 is only the
#                 fallback.
#   THE COOKIE    Mutter writes its X authority to
#                 /run/user/$UID/.mutter-Xwaylandauth.XXXXXX and ROTATES THE
#                 NAME EVERY SESSION, so it cannot be hardcoded and a stale
#                 XAUTHORITY in the environment is worse than none. The newest
#                 matching file wins.
#
# Both are read live for the same reason the rest of the codebase reads things
# live: a value that was right at login is wrong after a logout, and the failure
# is a connection refused forty seconds into a recording.
#
# Overrides, all optional:
#   COFISAMPLE_PROFILE   profile to run          (default: localhost)
#   COFISAMPLE_URL       app to film             (default: http://127.0.0.1:4180)
#   COFISAMPLE_DISPLAY   skip the Xwayland probe (e.g. :1)
#   XAUTHORITY           skip the cookie search
#
# Needs `xset` (apt install x11-xserver-utils). If X refuses the connection the
# error names the fix — `xhost +SI:localuser:$(id -un)`, run on the desktop
# terminal, not over ssh.
#
# ── KNOWN BROKEN: the last line ────────────────────────────────────────────
#
# The exec below passes the PROFILE where the wrapper expects a COMMAND:
#
#   exec cofisample "$PROFILE" --url "$URL"
#
# `scripts/cofisample` falls through to `hc_cli "$cmd" "$@"`, which runs
# `node cli.mjs "$cmd" --profile <dir> "$@"` — so with the default profile this
# becomes `node cli.mjs localhost …` and cofisample answers:
#
#   cofisample: unknown command "localhost". One of: doctor, capture, degap, …
#
# Everything above the exec — the display probe, the cookie search, the xset
# check, the readiness curl — is correct and is the part worth having. Only the
# hand-off is wrong. The fix is to take the command from the caller and pass the
# profile as a flag, e.g.
#
#   exec "${CMD[@]}" "${1:-build}" --profile "$PROFILE" --url "$URL" "${@:2}"
#
# It is left as-is rather than guessed at: `"$@"` suggests the caller was meant
# to supply something, and whoever wrote it knows what. Verified on macOS by
# running the invocation the script builds, not by reading it.
#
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
  die "cofisample not on PATH (run from herocap/scripts or export PATH)"
fi

echo "display     $DISPLAY"
echo "xauthority  $XAUTHORITY"
echo "profile     $PROFILE"
echo "url         $URL"
echo "cmd         ${CMD[*]} $PROFILE --url $URL"
echo

exec "${CMD[@]}" "$PROFILE" --url "$URL" "$@"
