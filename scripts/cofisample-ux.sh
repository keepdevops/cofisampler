#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
#
# cofisample-ux.sh — the interactive wizard. Sourced by scripts/cofisample; run as
# `./scripts/cofisample ui`.
#
# Application-agnostic by construction: everything it knows about an app comes
# from the registry, a live probe, or the profile itself. There is no hardcoded
# knowledge of any particular application anywhere in this file.

# Run directly this file defines functions, calls none, and exits 0 — silence
# that reads as "the wizard is broken". Name the command that starts it.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  echo "cofisample-ux.sh is a library, not a command — scripts/cofisample sources it." >&2
  echo "Run:  ./scripts/cofisample ui" >&2
  exit 64
fi

# ── Small helpers ────────────────────────────────────────────────────────────
ux_rule() { echo -e "${BLUE}────────────────────────────────────────────────────────────${NC}"; }
ux_head() { clear 2>/dev/null || true; echo; echo -e "${BLUE}  cofisample${NC}  ${YELLOW}$*${NC}"; ux_rule; }

# Read a line with a prompt; returns empty on EOF rather than looping forever.
ux_ask() {
  local prompt="$1" default="${2:-}" reply
  if [ -n "$default" ]; then
    printf '  %s [%s]: ' "$prompt" "$default" >&2
  else
    printf '  %s: ' "$prompt" >&2
  fi
  IFS= read -r reply || return 1
  echo "${reply:-$default}"
}

# One line per app: name, url, and whether it has ever produced a video.
ux_list_apps() {
  node "$CLI" apps --json 2>/dev/null | node -e '
    let raw = "";
    process.stdin.on("data", (d) => { raw += d; });
    process.stdin.on("end", () => {
      let apps = [];
      try { apps = JSON.parse(raw); } catch { }
      if (!Array.isArray(apps) || apps.length === 0) { process.exit(3); }
      const { existsSync } = require("fs");
      const { join } = require("path");
      apps.forEach((a, i) => {
        const dist = join(a.dir, "dist", "hero.mp4");
        const state = !a.exists ? "profile missing"
          : existsSync(dist) ? "built" : "never captured";
        console.log([i + 1, a.name, a.url || "?", state, a.dir].join("\t"));
      });
    });
  '
}

# ── Connect a new application ────────────────────────────────────────────────
ux_connect() {
  ux_head "connect an application"
  echo "  cofisample will open the URL, look at the page, and scaffold a profile"
  echo "  from what it finds. Nothing is written to your app."
  echo
  local url name dir
  url="$(ux_ask 'URL of the running app' 'http://localhost:3000')" || return 0
  [ -n "$url" ] || return 0
  local suggested
  suggested="$(node -e 'try{process.stdout.write(new URL(process.argv[1]).hostname.replace(/[^a-z0-9]+/gi,"-"))}catch{process.stdout.write("my-app")}' "$url")"
  name="$(ux_ask 'short name' "$suggested")" || return 0
  dir="$(ux_ask 'profile directory' "$REPO_ROOT/profiles/$name")" || return 0

  echo
  echo "  An OpenAI-compatible server writes better captions. Leave blank to stay offline."
  echo "  llama.cpp: http://127.0.0.1:8085/v1   Ollama: http://127.0.0.1:11434/v1"
  echo "  start llama.cpp:  ./scripts/cofisample up llm"
  local llmurl llmmodel extra=()
  llmurl="$(ux_ask 'LLM server URL (blank = offline)' '')" || return 0
  if [ -n "$llmurl" ]; then
    llmmodel="$(ux_ask 'LLM model name or path' '')" || return 0
    if [ -z "$llmmodel" ]; then
      hc_warn "no model named — staying offline. Pass both a URL and a model, or neither."
    else
      extra+=(--writer auto --llm-url "$llmurl" --llm-model "$llmmodel")
    fi
  fi

  echo
  hc_info "▸ probing $url"
  if ! node "$CLI" init --url "$url" --name "$name" --dir "$dir" "${extra[@]}"; then
    echo
    hc_warn "could not connect. Is the app running at that URL?"
    ux_ask 'press enter' >/dev/null || true
    return 0
  fi

  echo
  hc_warn "  Note: a scaffolded click beat really does click your app, and this"
  hc_warn "  single-screen scaffold does NOT apply cofisample's refusal list — it"
  hc_warn "  picks the best-scoring button, which can be a destructive one."
  echo    "  Read $dir/beats.json before capturing. Every beat is editable."
  echo
  local go
  go="$(ux_ask 'build the video now? (y/N)' 'N')" || return 0
  case "$go" in
    y|Y|yes) PROFILE_DIR="$dir"; ux_voice_load; ux_run_build ;;
    *) ux_ask 'press enter' >/dev/null || true ;;
  esac
}

# ── Per-app menu ─────────────────────────────────────────────────────────────
ux_app_menu() {
  local name="$1"
  # Re-read every pass: the voice override lives in a file, so a build that just
  # ran, or an edit made in another terminal, shows here rather than surprising
  # the next narrate.
  ux_voice_load
  while true; do
    ux_head "$name"
    echo "  profile  $PROFILE_DIR"
    echo "  voice    $(ux_voice_line)"
    echo
    hc_status
    ux_startup
    echo
    echo "  [b] build (capture → degap → overlay → narrate → render)"
    echo "  [c] capture only        [g] degap        [o] overlay      [r] render"
    echo "  [n] narrate (speak the captions, write hero.srt + hero.vtt)"
    echo "  [v] voice (engine, voice, words per minute)"
    echo "  [d] doctor (validate)   [p] preview in a browser"
    echo "  [e] show beats          [x] clean work/"
    echo "  [m] back to apps        [q] quit"
    echo
    local k
    k="$(ux_ask 'choose' 'b')" || return 0
    case "$k" in
      b) ux_run_build ;;
      c) ux_run hc_capture ;;
      g) ux_run hc_degap ;;
      o) ux_run hc_overlay ;;
      n) ux_voice_args; ux_run hc_narrate ${UX_VOICE_ARGS[@]+"${UX_VOICE_ARGS[@]}"} ;;
      r) ux_run hc_render ;;
      d) ux_run hc_doctor ;;
      v) ux_voice ;;
      p) ux_preview ;;
      e) ux_show_beats ;;
      x) hc_clean; ux_ask 'press enter' >/dev/null || true ;;
      m) return 0 ;;
      q) exit 0 ;;
      *) ;;
    esac
  done
}

# The app's own startup steps, straight from the profile. cofisample cannot start
# someone else's application, so it shows what the profile declares instead.
# Delegated to the CLI: an inline node script here needs backticks, which bash
# would treat as command substitution inside $( ).
ux_startup() {
  local steps
  steps="$(node "$CLI" startup --profile "$PROFILE_DIR" 2>/dev/null)"
  [ -n "$steps" ] || return 0
  echo
  hc_warn "  before capturing, bring the app up:"
  printf '%s\n' "$steps" | while IFS= read -r st; do
    [ -n "$st" ] && echo "    · $st"
  done
}

# Run a stage and always pause, so an error is readable instead of flashing past.
ux_run() {
  echo
  "$@" || hc_warn "  (that stage reported a problem — see above)"
  echo
  ux_ask 'press enter' >/dev/null || true
}

ux_run_build() {
  echo
  hc_warn "  This records the live app. It can take minutes if the app is slow."
  # The chosen voice reaches build too, not just narrate — build runs narrate
  # inside itself, and a menu that changed the voice only for the [n] stage
  # would leave [b] shipping the profile's voice with no sign it had.
  ux_voice_args
  hc_build ${UX_VOICE_ARGS[@]+"${UX_VOICE_ARGS[@]}"} \
    || hc_warn "  (build reported a problem — see above)"
  echo
  ux_ask 'press enter' >/dev/null || true
}

ux_show_beats() {
  ux_head "beats"
  node -e '
    const { readFileSync } = require("fs");
    const { join, resolve } = require("path");
    const dir = process.argv[1];
    const src = readFileSync(join(dir, "profile.mjs"), "utf8");
    const m = /beats:\s*[\x27"]([^\x27"]+)[\x27"]/.exec(src);
    const spec = JSON.parse(readFileSync(resolve(dir, m ? m[1] : "./beats.json"), "utf8"));
    console.log("  url: " + spec.video.url + "\n");
    for (const b of spec.beats) {
      console.log("  " + String(b.id).padEnd(12) + String(b.action).padEnd(10)
        + String(b.selector || "").padEnd(24) + (b.caption || ""));
    }
  ' "$PROFILE_DIR" 2>/dev/null || hc_warn "  could not read the beats"
  echo
  echo "  edit: $PROFILE_DIR/beats.json  (captions and timings live there)"
  echo
  ux_ask 'press enter' >/dev/null || true
}

ux_preview() {
  local dist="$PROFILE_DIR/dist"
  if [ ! -f "$dist/hero.mp4" ]; then
    hc_warn "  nothing rendered yet — build first"
    ux_ask 'press enter' >/dev/null || true
    return 0
  fi
  echo
  # The port is NOT announced here: 4173 is only a preference, and the server
  # moves off it when something else already holds it. Printing a URL that is
  # wrong is worse than printing none — the server prints the real one.
  hc_info "▸ starting the preview server  (ctrl-c to stop)"
  hc_serve || true
  echo
  ux_ask 'press enter' >/dev/null || true
}

# ── Top level ────────────────────────────────────────────────────────────────
hc_ui() {
  while true; do
    ux_head "applications"
    local rows
    rows="$(ux_list_apps)"
    if [ -z "$rows" ]; then
      echo "  no applications connected yet."
      echo
      echo "  [n] connect an application"
      echo "  [q] quit"
      echo
      local k0
      k0="$(ux_ask 'choose' 'n')" || return 0
      case "$k0" in
        n) ux_connect ;;
        q) return 0 ;;
        *) ;;
      esac
      continue
    fi

    printf '%s\n' "$rows" | while IFS=$'\t' read -r n nm url state _dir; do
      printf "   ${GREEN}[%s]${NC} %-18s %-34s ${YELLOW}%s${NC}\n" "$n" "$nm" "$url" "$state"
    done
    echo
    echo "   [n] connect a new application     [q] quit"
    echo
    local pick
    pick="$(ux_ask 'choose an app by number' '1')" || return 0
    case "$pick" in
      q|Q) return 0 ;;
      n|N) ux_connect; continue ;;
    esac
    # Numeric selection → resolve to a directory.
    local line
    line="$(printf '%s\n' "$rows" | awk -F'\t' -v want="$pick" '$1 == want')"
    if [ -z "$line" ]; then continue; fi
    local nm dir
    nm="$(printf '%s' "$line" | cut -f2)"
    dir="$(printf '%s' "$line" | cut -f5)"
    if [ ! -f "$dir/profile.mjs" ]; then
      hc_warn "  $dir no longer has a profile.mjs (cofisample apps --prune to drop it)"
      ux_ask 'press enter' >/dev/null || true
      continue
    fi
    PROFILE_DIR="$dir"
    export PROFILE_DIR
    ux_app_menu "$nm"
  done
}
