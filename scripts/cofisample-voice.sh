#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
#
# cofisample-voice.sh — the wizard's voice picker. Sourced by scripts/cofisample.
#
# Split out of cofisample-ux.sh to keep both files near ~300 LOC.
#
# It owns no list of voices or engines. Every name it offers comes from
# compute/tts/ at the moment it asks, because a copy here would be a second source
# of truth that goes stale the first time a provider gains a voice — and it
# would claim engines are available on a machine where they are not.
#
# The choice is remembered per profile in $PROFILE_DIR/.cofisample-voice, and is
# an OVERRIDE: leaving it unset means narrate uses the profile's own narration
# block, which stays the thing you commit.

if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  echo "cofisample-voice.sh is a library, not a command — scripts/cofisample sources it." >&2
  echo "Run:  ./scripts/cofisample ui" >&2
  exit 64
fi

UX_TTS_PROVIDER=""
UX_TTS_VOICE=""
UX_TTS_RATE=""

# A voice name reaches `spawn` as argv, never a shell, so this is not quoting
# hygiene — it is refusing a persisted file that has been edited into something
# that would arrive at the CLI as a flag. A leading `-` must never survive.
ux_voice_ok_name() { case "$1" in -*) return 1 ;; esac; [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9\ \(\)._+-]*$ ]]; }
ux_voice_ok_rate() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 60 ] && [ "$1" -le 400 ]; }

ux_voice_file() { echo "$PROFILE_DIR/.cofisample-voice"; }

# Read the override, or leave it empty. A file that fails validation is reported
# and ignored whole: half-applying it would ship a video in a voice nobody chose.
ux_voice_load() {
  UX_TTS_PROVIDER=""; UX_TTS_VOICE=""; UX_TTS_RATE=""
  local f p v r
  f="$(ux_voice_file)"
  [ -f "$f" ] || return 0
  p="$(sed -n 's/^provider=//p' "$f" | head -1)"
  v="$(sed -n 's/^voice=//p'    "$f" | head -1)"
  r="$(sed -n 's/^rate=//p'     "$f" | head -1)"
  if [ -n "$p" ] && ! ux_voice_ok_name "$p"; then p=""; fi
  if [ -n "$v" ] && ! ux_voice_ok_name "$v"; then v=""; fi
  if [ -n "$r" ] && ! ux_voice_ok_rate "$r"; then r=""; fi
  if [ -z "$p$v$r" ]; then
    hc_warn "  ignoring $f — it holds nothing usable (delete it to stop this)"
    return 0
  fi
  UX_TTS_PROVIDER="$p"; UX_TTS_VOICE="$v"; UX_TTS_RATE="$r"
}

ux_voice_save() {
  local f; f="$(ux_voice_file)"
  if [ -z "$UX_TTS_PROVIDER$UX_TTS_VOICE$UX_TTS_RATE" ]; then
    rm -f "$f"
    return 0
  fi
  {
    echo "# cofisample: the voice this wizard passes to narrate/build."
    echo "# Machine state, not part of the profile — delete it to use profile.mjs."
    [ -n "$UX_TTS_PROVIDER" ] && echo "provider=$UX_TTS_PROVIDER"
    [ -n "$UX_TTS_VOICE" ]    && echo "voice=$UX_TTS_VOICE"
    [ -n "$UX_TTS_RATE" ]     && echo "rate=$UX_TTS_RATE"
  } > "$f"
}

# Fills UX_VOICE_ARGS. An array, not a string: `say` voices have spaces in them
# ("Grandma (English (UK))"), and word-splitting one would pass a broken name.
ux_voice_args() {
  UX_VOICE_ARGS=()
  [ -n "$UX_TTS_PROVIDER" ] && UX_VOICE_ARGS+=(--provider "$UX_TTS_PROVIDER")
  [ -n "$UX_TTS_VOICE" ]    && UX_VOICE_ARGS+=(--voice "$UX_TTS_VOICE")
  [ -n "$UX_TTS_RATE" ]     && UX_VOICE_ARGS+=(--rate "$UX_TTS_RATE")
}

# One line for the app menu, so the voice a build is about to use is visible
# before the build, not afterwards in narration.json.
ux_voice_line() {
  if [ -z "$UX_TTS_PROVIDER$UX_TTS_VOICE$UX_TTS_RATE" ]; then
    echo "profile default"
  else
    echo "${UX_TTS_PROVIDER:-profile}/${UX_TTS_VOICE:-default}${UX_TTS_RATE:+ at $UX_TTS_RATE wpm}"
  fi
}

# TSV from compute/tts, asked fresh every time: availability is a question about
# this machine right now (a key exported since the wizard started counts).
#   n <provider> <yes|no> <default voice> <reason if no>
#   v <provider> <voice>
#   d <provider> <voice> <rate>          ← what the profile itself declares
ux_voice_report() {
  node -e '
    (async () => {
      const root = process.env.REPO_ROOT;
      const { loadProfile } = await import(root + "/data/profile.mjs");
      const { voiceReport } = await import(root + "/compute/tts/index.mjs");
      const profile = await loadProfile(process.argv[1]);
      const n = profile.narration || {};
      console.log(["d", n.provider || "auto", n.voice || "", n.rate || 170].join("\t"));
      for (const p of voiceReport(n)) {
        console.log(["n", p.name, p.available ? "yes" : "no", p.defaultVoice || "",
          (p.reason || "").split("\n")[0]].join("\t"));
        for (const v of p.voices) console.log(["v", p.name, v.id, v.gender, v.locale || ""].join("\t"));
      }
    })().catch((err) => { console.error(err.message); process.exit(1); });
  ' "$PROFILE_DIR"
}

# ── The picker ───────────────────────────────────────────────────────────────
ux_voice() {
  local rows
  rows="$(ux_voice_report)" || {
    hc_warn "  could not ask cofisample which voices exist (see above)"
    ux_ask 'press enter' >/dev/null || true
    return 0
  }

  ux_head "voice"
  local dflt
  dflt="$(printf '%s\n' "$rows" | awk -F'\t' '$1=="d"{print $2 "/" ($3==""?"default":$3) " at " $4 " wpm"}')"
  echo "  profile.mjs says   $dflt"
  echo "  this wizard uses   $(ux_voice_line)"
  echo
  echo "  engines:"
  local i=0 names=()
  while IFS=$'\t' read -r _ nm ok dv why; do
    i=$((i + 1)); names+=("$nm")
    if [ "$ok" = "yes" ]; then
      printf "   ${GREEN}[%s]${NC} %-8s ready, default %s\n" "$i" "$nm" "${dv:-—}"
    else
      printf "   ${YELLOW}[%s]${NC} %-8s %s\n" "$i" "$nm" "$why"
    fi
  done < <(printf '%s\n' "$rows" | awk -F'\t' '$1=="n"')
  echo
  echo "   [-] use the profile's own narration block again"
  echo

  local pick
  pick="$(ux_ask 'engine (enter keeps the current one)' '')" || return 0
  case "$pick" in
    '') ;;
    '-') UX_TTS_PROVIDER=""; UX_TTS_VOICE=""; UX_TTS_RATE=""; ux_voice_save
         hc_ok "  back to the profile's own voice"
         ux_ask 'press enter' >/dev/null || true; return 0 ;;
    *) ;;
  esac

  local chosen="$UX_TTS_PROVIDER"
  if [ -n "$pick" ]; then
    case "$pick" in
      ''|*[!0-9]*) hc_warn "  not a number — nothing changed"
                   ux_ask 'press enter' >/dev/null || true; return 0 ;;
    esac
    [ "$pick" -ge 1 ] && [ "$pick" -le "${#names[@]}" ] || {
      hc_warn "  no engine [$pick] — nothing changed"
      ux_ask 'press enter' >/dev/null || true; return 0; }
    chosen="${names[$((pick - 1))]}"
    # Refuse rather than pick something else: a run that quietly substituted the
    # free voice for the one you asked for ships the wrong video, and only the
    # ear catches it. Same reasoning as resolveProvider in compute/tts/index.mjs.
    local ok
    ok="$(printf '%s\n' "$rows" | awk -F'\t' -v w="$chosen" '$1=="n" && $2==w{print $3}')"
    if [ "$ok" != "yes" ]; then
      hc_warn "  $chosen is not usable here yet:"
      printf '%s\n' "$rows" | awk -F'\t' -v w="$chosen" '$1=="n" && $2==w{print "    " $5}'
      ux_ask 'press enter' >/dev/null || true
      return 0
    fi
    UX_TTS_PROVIDER="$chosen"
  fi
  [ -n "$chosen" ] || { hc_warn "  choose an engine first"; ux_ask 'press enter' >/dev/null || true; return 0; }

  ux_voice_pick_voice "$rows" "$chosen" || return 0

  local rate rate_now
  rate_now="$UX_TTS_RATE"
  if [ -z "$rate_now" ]; then
    rate_now="$(printf '%s\n' "$rows" | awk -F'\t' '$1=="d"{print $4}')"
  fi
  rate="$(ux_ask 'words per minute (60-400)' "$rate_now")" || return 0
  if [ -n "$rate" ]; then
    if ux_voice_ok_rate "$rate"; then
      UX_TTS_RATE="$rate"
    else
      hc_warn "  $rate is not a rate between 60 and 400 — nothing changed"
    fi
  fi

  ux_voice_save
  hc_ok "  narrate and build will use $(ux_voice_line)"
  echo "  (this profile only, and only from the wizard — $(ux_voice_file))"
  ux_ask 'press enter' >/dev/null || true
}

# The voice itself. A numbered roster when the engine could name one, a typed
# name when it could not — an engine driven by a command template genuinely
# does not know its own voices, and pretending it has none would be a lie.
#
# macOS ships 184 `say` voices, which is a wall of text rather than a choice, so
# a long roster is filtered before it is printed. The filter narrows what is
# SHOWN; a name typed in full is still accepted whether or not it was on screen.
ux_voice_pick_voice() {
  local rows="$1" engine="$2"
  local list dv count
  list="$(printf '%s\n' "$rows" | awk -F'\t' -v w="$engine" '$1=="v" && $2==w{print $3}')"
  dv="$(printf '%s\n' "$rows" | awk -F'\t' -v w="$engine" '$1=="n" && $2==w{print $4}')"
  echo
  if [ -z "$list" ]; then
    echo "  $engine cannot list its voices here — type one."
    local typed
    typed="$(ux_ask 'voice' "${UX_TTS_VOICE:-$dv}")" || return 1
    ux_voice_take "$typed"
    return $?
  fi

  count="$(printf '%s\n' "$list" | grep -c . || true)"
  if [ "$count" -gt 24 ]; then
    local needle
    needle="$(ux_ask "$count $engine voices — part of a name to narrow (blank = all)" '')" || return 1
    if [ -n "$needle" ]; then
      local narrowed
      narrowed="$(printf '%s\n' "$list" | grep -i -- "$needle" || true)"
      if [ -z "$narrowed" ]; then
        hc_warn "  nothing matches \"$needle\" — showing all $count"
      else
        list="$narrowed"
      fi
    fi
  fi

  echo "  $engine voices:"
  printf '%s\n' "$list" | awk '
    { name[NR] = $0; if (length($0) > w) w = length($0) }
    END {
      per = (w > 20) ? 2 : 3
      for (i = 1; i <= NR; i++) {
        printf "   %3d) %-*s", i, w + 2, name[i]
        if (i % per == 0) printf "\n"
      }
      if (NR % per) printf "\n"
    }'
  echo
  local vpick
  vpick="$(ux_ask 'voice — number or name' "${UX_TTS_VOICE:-$dv}")" || return 1
  case "$vpick" in
    ''|*[!0-9]*) ;;   # a name, checked by ux_voice_take
    *) vpick="$(printf '%s\n' "$list" | sed -n "${vpick}p")"
       [ -n "$vpick" ] || { hc_warn "  no voice by that number — nothing changed"; return 1; } ;;
  esac
  ux_voice_take "$vpick"
}

# Accept a typed or picked name, or refuse it. Nothing is normalised on the way
# through: a name cofisample cannot vouch for is rejected, not trimmed into one it
# can, because the quiet version of this ships a video in the wrong voice.
ux_voice_take() {
  local name="$1"
  [ -n "$name" ] || return 0
  ux_voice_ok_name "$name" || {
    hc_warn "  \"$name\" is not a voice name — nothing changed"
    return 1
  }
  UX_TTS_VOICE="$name"
  return 0
}
