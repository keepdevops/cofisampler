#!/usr/bin/env bash
#
# cofisample-core.sh — function library for the cofisample entrypoint.
# Sourced by scripts/cofisample; not meant to be run directly.
#
# Every hc_* function assumes REPO_ROOT and SCRIPT_DIR are exported by the
# dispatcher, and that hc_resolve_profile has set PROFILE_DIR.

# Run directly this file defines functions, calls none, and exits 0 — silence
# that reads as "cofisample is broken". Say which command was meant instead.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  echo "cofisample-core.sh is a library, not a command — scripts/cofisample sources it." >&2
  echo "Run:  ./scripts/cofisample help" >&2
  exit 64
fi

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

CLI="$REPO_ROOT/cli.mjs"

hc_die() { echo -e "${RED}cofisample: $*${NC}" >&2; exit 1; }
hc_info() { echo -e "${BLUE}$*${NC}"; }
hc_ok()   { echo -e "${GREEN}$*${NC}"; }
hc_warn() { echo -e "${YELLOW}$*${NC}"; }

# ── Dependencies ─────────────────────────────────────────────────────────────
hc_require() {
  command -v node >/dev/null 2>&1 || hc_die "node not found (need >= 18)"
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  [ "$major" -ge 18 ] || hc_die "node $major is too old — cofisample needs >= 18"
  [ -f "$CLI" ] || hc_die "cannot find cli.mjs at $CLI"
}

# ffmpeg is only needed from degap onward, so it is checked separately rather
# than blocking `doctor` or `capture` on a missing encoder.
hc_require_ffmpeg() {
  command -v ffmpeg  >/dev/null 2>&1 || hc_die "ffmpeg not found (brew install ffmpeg)"
  command -v ffprobe >/dev/null 2>&1 || hc_die "ffprobe not found (ships with ffmpeg)"
}

# ── Profile resolution ───────────────────────────────────────────────────────
# Order: --profile flag  >  $COFISAMPLE_PROFILE  >  .cofisample-profile file  >  cwd.
# The point is that `cofisample build` works with no arguments once a default is
# remembered, the way agent-smith works off its config file.
hc_resolve_profile() {
  PROFILE_DIR=""
  local args=() want_profile=0
  for a in "$@"; do
    if [ "$want_profile" = 1 ]; then PROFILE_DIR="$a"; want_profile=0; continue; fi
    case "$a" in
      --profile) want_profile=1 ;;
      --profile=*) PROFILE_DIR="${a#--profile=}" ;;
      *) args+=("$a") ;;
    esac
  done
  # Remaining args are passed through to the CLI untouched.
  PASSTHRU=("${args[@]+"${args[@]}"}")

  if [ -z "$PROFILE_DIR" ] && [ -n "${COFISAMPLE_PROFILE:-}" ]; then
    PROFILE_DIR="$COFISAMPLE_PROFILE"
  fi
  if [ -z "$PROFILE_DIR" ] && [ -f "$REPO_ROOT/.cofisample-profile" ]; then
    PROFILE_DIR="$(tr -d '[:space:]' < "$REPO_ROOT/.cofisample-profile")"
  fi
  if [ -z "$PROFILE_DIR" ] && [ -f "$PWD/profile.mjs" ]; then
    PROFILE_DIR="$PWD"
  fi
  [ -n "$PROFILE_DIR" ] || hc_die "no profile. Pass --profile DIR, set COFISAMPLE_PROFILE,
  or remember one:  ./scripts/cofisample profile /path/to/profile
  no profile yet?   ./scripts/cofisample init --url http://localhost:5173
  just looking?     ./scripts/cofisample build --profile profiles/demo-app
                    (serve it first: python3 -m http.server 5170 --directory examples/demo-app)"

  # Expand to an absolute path so the CLI is immune to the caller's cwd. Keep the
  # original for the error message — assigning the failed substitution straight
  # into PROFILE_DIR would blank it and report "does not exist: ".
  local requested="$PROFILE_DIR" resolved
  resolved="$(cd "$requested" 2>/dev/null && pwd)" \
    || hc_die "profile directory does not exist: $requested"
  PROFILE_DIR="$resolved"
  [ -f "$PROFILE_DIR/profile.mjs" ] \
    || hc_die "$PROFILE_DIR has no profile.mjs — see $REPO_ROOT/README.md"
  export PROFILE_DIR
}

# Remember (or show) the default profile.
hc_profile() {
  if [ $# -eq 0 ]; then
    if [ -f "$REPO_ROOT/.cofisample-profile" ]; then
      hc_info "default profile: $(cat "$REPO_ROOT/.cofisample-profile")"
    else
      hc_warn "no default profile remembered"
      echo "  set one:  ./scripts/cofisample profile /path/to/profile"
    fi
    return
  fi
  local dir
  dir="$(cd "$1" 2>/dev/null && pwd)" || hc_die "no such directory: $1"
  [ -f "$dir/profile.mjs" ] || hc_die "$dir has no profile.mjs"
  echo "$dir" > "$REPO_ROOT/.cofisample-profile"
  hc_ok "default profile → $dir"
}

# ── Pipeline stages ──────────────────────────────────────────────────────────
# Set HC_CAFFEINATE=1 to hold the machine awake for the command's lifetime.
hc_cli() {
  local cmd="$1"; shift
  local wrap=()
  if [ -n "${HC_CAFFEINATE:-}" ] && command -v caffeinate >/dev/null 2>&1; then
    wrap=(caffeinate -imsu)
  fi
  # Run from the profile so relative --work/--dist and the player's dist all
  # resolve the way the CLI expects.
  # ${wrap[@]+...} because bash 3.2 + `set -u` treats an empty array as unbound.
  ( cd "$PROFILE_DIR" && ${wrap[@]+"${wrap[@]}"} node "$CLI" "$cmd" --profile "$PROFILE_DIR" "$@" )
}

hc_doctor()  { hc_cli doctor  "$@"; }

# A capture runs for minutes with an unfocused browser. If the machine sleeps or
# suspends network I/O the in-flight answer stream dies and the app renders
# "Failed to fetch" as its reply — a silently ruined take. caffeinate holds the
# system awake for exactly as long as the capture runs.
hc_capture() { HC_CAFFEINATE=1 hc_cli capture "$@"; }
hc_degap()   { hc_require_ffmpeg; hc_cli degap   "$@"; }
hc_overlay() { hc_cli overlay "$@"; }
hc_narrate() { hc_require_ffmpeg; hc_cli narrate "$@"; }
hc_render()  { hc_require_ffmpeg; hc_cli render  "$@"; }
hc_revoice() { hc_require_ffmpeg; hc_cli revoice "$@"; }

hc_build() {
  hc_require_ffmpeg
  hc_info "▸ cofisample build — profile: $PROFILE_DIR"
  # Same reason as hc_capture: build starts with a multi-minute recording.
  HC_CAFFEINATE=1 hc_cli build "$@"
}

hc_loop() { hc_require_ffmpeg; hc_cli render --loop "$@"; }

# The browser UI. Opens a tab once the port answers, rather than immediately —
# opening it first shows an error page while node is still starting.
hc_web() {
  local port=4180
  for a in "$@"; do case "$a" in --port=*) port="${a#--port=}" ;; esac; done
  if command -v open >/dev/null 2>&1; then
    ( for _ in 1 2 3 4 5 6 7 8 9 10; do
        if curl -s -o /dev/null --max-time 1 "http://localhost:$port/"; then
          open "http://localhost:$port/" >/dev/null 2>&1; break
        fi
        sleep 0.5
      done ) &
  fi
  node "$CLI" web "$@"
}

# Deliberately NOT hc_cli: serve takes no --profile, and the CLI now rejects
# flags a command cannot honour, so injecting one would be a hard error.
hc_serve() {
  ( cd "$PROFILE_DIR" && node "$CLI" serve --dist "$PROFILE_DIR/dist" "$@" )
}

# ── Status ───────────────────────────────────────────────────────────────────
hc_dur() {
  [ -f "$1" ] || { echo "—"; return; }
  command -v ffprobe >/dev/null 2>&1 || { echo "?"; return; }
  local d
  d="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$1" 2>/dev/null)"
  [ -n "$d" ] && printf '%.1fs' "$d" || echo "?"
}

hc_status() {
  local work="$PROFILE_DIR/work" dist="$PROFILE_DIR/dist" tl="$PROFILE_DIR/work/timeline.json"
  hc_info "=== cofisample status ==="
  echo "  profile   $PROFILE_DIR"

  if [ -f "$tl" ]; then
    node -e '
      const t = require(process.argv[1]);
      const gaps = t.gaps || [], f = t.failures || [];
      const dead = gaps.reduce((a, g) => a + (g.to - g.from), 0);
      console.log("  timeline  " + t.beats.length + " beats, " + t.duration + "s"
        + (t.degapped ? " (degapped)" : " (not degapped)"));
      console.log("  gaps      " + gaps.length + (gaps.length ? " totalling " + dead.toFixed(1) + "s" : ""));
      console.log("  failures  " + (f.length ? f.length + ": " + f.map(x => x.id).join(", ") : "none"));
    ' "$tl"
  else
    hc_warn "  timeline  none — run: ./scripts/cofisample capture"
  fi

  echo -e "${BLUE}  work/${NC}"
  printf '    %-22s %s\n' "base.webm"          "$(hc_dur "$work/base.webm")"
  printf '    %-22s %s\n' "base.degapped.mp4"  "$(hc_dur "$work/base.degapped.mp4")"
  printf '    %-22s %s\n' "narration.m4a"      "$(hc_dur "$work/narration.m4a")"
  echo -e "${BLUE}  dist/${NC}"
  printf '    %-22s %s\n' "hero.mp4"  "$(hc_dur "$dist/hero.mp4")"
  printf '    %-22s %s\n' "hero.webm" "$(hc_dur "$dist/hero.webm")"
  printf '    %-22s %s\n' "hero.srt"  "$([ -f "$dist/hero.srt" ] && echo present || echo -)"
  printf '    %-22s %s\n' "hero.vtt"  "$([ -f "$dist/hero.vtt" ] && echo present || echo -)"

  # Which voice spoke it is not visible in the files — every engine ends up as
  # an AAC track — so it comes from narrate's own report, along with any line
  # that could not be made to fit its beat.
  if [ -f "$work/narration.json" ]; then
    node -e '
      const r = require(process.argv[1]);
      const over = (r.overruns || []);
      // padEnd(22) + a space, matching the printf "%-22s %s" rows above it.
      const row = (k, v) => console.log("    " + k.padEnd(22) + " " + v);
      row("voice", r.provider + "/" + r.voice + " at " + r.rate + " wpm, "
        + (r.cues || []).length + " line(s)");
      if (over.length) row("⚠ over-long", over.join(", "));
    ' "$work/narration.json"
  fi

  # The failure mode render.sh guards against, surfaced before you hit it.
  if [ -f "$work/base.degapped.mp4" ] && [ -f "$tl" ]; then
    local degapped
    degapped="$(node -e 'process.stdout.write(require(process.argv[1]).degapped===true?"1":"0")' "$tl")"
    [ "$degapped" = "1" ] || hc_warn \
      "  ⚠ base.degapped.mp4 is stale (timeline is not degapped) — render will refuse"
  fi
}

# ── Clean ────────────────────────────────────────────────────────────────────
# Destructive, so it lists what it would remove and needs --yes to proceed.
hc_clean() {
  local yes=0 all=0
  for a in "$@"; do
    case "$a" in
      --yes|-y) yes=1 ;;
      --all)    all=1 ;;
      *) hc_die "clean: unknown option $a (use --yes, --all)" ;;
    esac
  done

  local targets="$PROFILE_DIR/work"
  [ "$all" = 1 ] && targets="$targets $PROFILE_DIR/dist"

  hc_info "would remove:"
  local found=0
  for t in $targets; do
    if [ -d "$t" ]; then
      echo "  $t  ($(du -sh "$t" 2>/dev/null | cut -f1))"
      found=1
    fi
  done
  [ "$found" = 1 ] || { hc_ok "nothing to clean"; return; }

  if [ "$yes" != 1 ]; then
    hc_warn "refusing without --yes (add --all to include dist/, the encoded output)"
    return 1
  fi
  for t in $targets; do [ -d "$t" ] && rm -rf "$t"; done
  hc_ok "cleaned"
}

# ── Help ─────────────────────────────────────────────────────────────────────
hc_help() {
  cat <<'EOF'
cofisample — record a real app UI and composite it into a captioned hero video.

Usage: ./scripts/cofisample <command> [--profile DIR] [options]

Pipeline:
  doctor              validate the profile + toolchain, record nothing
  capture             record the app       → work/base.webm, work/timeline.json
  degap               cut recorded dead air and re-time every beat
  overlay             render caption/ring layers
  narrate             speak the captions   → work/narration.m4a, hero.srt/.vtt
  render              composite + encode   → dist/hero.mp4, hero.webm, poster.jpg
  revoice             swap the narration voice and re-render — no re-capture
  build | all         all of them, in order

Change the cut without re-recording:
  fit --target LEN    make it shorter or longer: squeezes holds, then drops the
                      lightest beats — 45, 1:30, 2m
  script              re-read the app and rewrite every caption and narration
  voiceover           draft narration beat-by-beat with dialogue memory
  present             play the finished cut fullscreen and record you narrating

Connect an application (no profile needed):
  ui | ux | menu | wizard
                      interactive wizard: pick an app, or connect a new one
  web | gui           browser UI on :4180 — visual element picker, beat editor
  init --url URL      probe a running app and scaffold a working profile
  tour --url URL      walk the whole app and scaffold a video of it, at a
                      length you pick (--target 1:30)
  agent --url URL     tour it again and again (--laps 3), each lap starting
                      from what the last one learned
  guide               append a validated beat (proposal or heuristic); --build films it
  unlearn             wipe those lessons and the last video so the next walk
                      starts empty (then Walk overwrites beats at the length you pick)
  probe --url URL     report the handles cofisample can drive on that page
  apps                list connected applications

Other:
  login               open a browser, sign in by hand, save the session so
                      captures of an app behind auth are filmed logged-in
  serve | preview     preview server on :4173 (Range-aware, so seeking works)
  startup             print the profile's manual startup steps — what to bring
                      up before a capture films an empty page

  Long-running servers (these outlive the terminal you start them from):
  up [web|serve|llama] start one detached, and say where it landed
                      llama starts llama-server on :9001 (COFISAMPLE_LLAMA_PORT)
                      with the GGUF in COFISAMPLE_LLAMA_MODEL, else a Qwen2.5-14B /
                      Llama-3.1-8B found under COFISAMPLE_LLAMA_MODELS_DIR (folders,
                      ":"-separated; default /opt/matrix/models, /Users/Shared/llama)
  stop [web|serve|llama] stop it — all of them if you name none
  servers | ps        what is running
  shutdown            stop everything this checkout left running — servers plus
                      a killed capture's browser, a half-finished ffmpeg, a
                      fixture server (--dry-run to look, --browsers to include
                      orphaned recording windows)
  loop                render a seamless silent loop (trims the outro)
  status              what is in work/ and dist/, and whether it is consistent
  profile [DIR]       show or remember the default profile
  clean [--yes]       remove work/ (add --all to also remove dist/)
  help                this
  help <topic>        how-to: path, llm, beats, edit, unlearn, pipeline, press, guide, wait

Profile resolution:
  --profile DIR  >  $COFISAMPLE_PROFILE  >  .cofisample-profile  >  ./profile.mjs

Examples:
  ./scripts/cofisample up llama                         # llama.cpp on :9001
  ./scripts/cofisample up web
  ./scripts/cofisample init --url http://localhost:5173    # connect any app
  ./scripts/cofisample profile ~/myapp/hero-video          # remember one
  ./scripts/cofisample doctor
  ./scripts/cofisample build
  ./scripts/cofisample capture --only 06-edge,07-risk
  ./scripts/cofisample render --offset 0.4
  ./scripts/cofisample status
  ./scripts/cofisample help path                       # walk an exact route
EOF
}
