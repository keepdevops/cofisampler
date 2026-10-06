#!/usr/bin/env bash
#
# Stage 3 of the hero-video pipeline: composite and encode.
#
#   cofisample render [--work work] [--dist dist] [--offset 0] [--loop]
#
# Consumes  work/base.webm + work/inputs.txt + work/filters.txt  (from
# capture.mjs and overlay.mjs) and produces:
#
#   dist/hero.mp4      H.264 / yuv420p, faststart — the broad-compatibility cut
#   dist/hero.webm     VP9                        — smaller, modern browsers
#   dist/hero.av1.webm AV1 (when libsvtav1 exists) — smallest; measured 40% under
#                      VP9 at HIGHER SSIM (0.9977 vs 0.9949) on UI content
#   dist/poster.jpg    first well-lit frame       — <video poster>
#   dist/chapters.json copied through for the player
#
# Serve AV1 first and let older browsers fall through:
#   <source src="hero.av1.webm" type="video/webm; codecs=av01.0.05M.08">
#   <source src="hero.webm"     type="video/webm">
#   <source src="hero.mp4"      type="video/mp4">
#
# --offset shifts every caption by N seconds, for the rare case where the
# recorder's wall clock and the encoded video's PTS disagree (see README).
# --loop trims the trailing outro so the file loops cleanly as a silent hero.
# --no-av1 skips the AV1 pass; --av1-crf N tunes it (default 40).
#
# This stage needs no knowledge of the presenter layer. A webcam clip composited
# into a corner arrives as one more line in inputs.txt and one more node in
# filters.txt, both appended AFTER the caption PNGs — which is exactly why the
# audio index below, counted rather than assumed, still lands on the right input.
#
# Audio is opt-in and off unless it exists. When work/narration.m4a is present
# (written by `cofisample narrate`) it is muxed in: AAC in the MP4, Opus in the
# WebM cuts, because WebM admits no other audio codec. --audio PATH points at a
# different track; --no-audio renders the silent cut regardless. The burned-in
# captions never change either way — they are what carries a muted autoplay.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
# Default to the CURRENT directory, which is the profile — not to cofisample itself.
# The cofisample CLI always passes --work/--dist explicitly.
WORK="$PWD/work"
DIST="$PWD/dist"
OFFSET=0
LOOP=0
AV1=1
AV1_CRF=40
AV1_PRESET=6
AUDIO=""
NO_AUDIO=0
MP4_ONLY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --work)   WORK="$(cd "$2" && pwd)"; shift 2 ;;
    --dist)   DIST="$2"; shift 2 ;;
    --offset) OFFSET="$2"; shift 2 ;;
    --loop)   LOOP=1; shift ;;
    --audio)  AUDIO="$2"; shift 2 ;;
    --no-audio) NO_AUDIO=1; shift ;;
    --no-av1) AV1=0; shift ;;
    # Only the mp4. `revoice` renders this way by default: the mp4 is what you
    # watch to judge a voice, and WebM + AV1 are for publishing, which is
    # `build`. Skipping them is most of what makes a re-voice seconds.
    --mp4-only) MP4_ONLY=1; AV1=0; shift ;;
    --av1-crf) AV1_CRF="$2"; shift 2 ;;
    --av1-preset) AV1_PRESET="$2"; shift 2 ;;
    # The header block IS the help text. Printed as "every comment line from 2
    # until the first line that is not one" rather than a fixed range, because a
    # hardcoded end line silently truncates the moment the header grows — which
    # is how the --offset/--loop/--no-av1 docs went unprinted.
    -h|--help) sed -n '2,/^[^#]/{/^#/p;}' "$0"; exit 0 ;;
    *) echo "render.sh: unknown argument '$1'" >&2; exit 64 ;;
  esac
done

die() { echo "render.sh: $*" >&2; exit 1; }

# ── Preconditions: fail loudly, name the fix ─────────────────────────────────
command -v ffmpeg  >/dev/null || die "ffmpeg not found (brew install ffmpeg)"
command -v ffprobe >/dev/null || die "ffprobe not found (ships with ffmpeg)"

# degap.mjs writes a cut version and re-times timeline.json to match it, so when
# it exists it is the ONLY base whose PTS agrees with the caption times.
#
# But a leftover base.degapped.mp4 from an EARLIER run pairs silently with a
# newer timeline, and every caption lands on the wrong frame. That is not a
# hypothetical: it has happened. So the cut is used only when timeline.json says
# it was degapped, and only when the two durations actually agree.
BASE="$WORK/base.webm"
TIMELINE="$WORK/timeline.json"
CUT="$WORK/base.degapped.mp4"

if [[ -f "$CUT" ]]; then
  [[ -f "$TIMELINE" ]] || die "found $CUT but no $TIMELINE — run: cofisample capture"
  IS_DEGAPPED="$(node -e 'const t=require(process.argv[1]);process.stdout.write(t.degapped===true?"1":"0")' "$TIMELINE")"
  if [[ "$IS_DEGAPPED" != "1" ]]; then
    die "$CUT exists but $TIMELINE is not marked degapped — it is left over from an
    earlier run and its frames do not match these captions. Either run
    'cofisample degap' for this take, or delete the stale cut:
        rm $CUT"
  fi
  TL_DUR="$(node -e 'const t=require(process.argv[1]);process.stdout.write(String(t.duration??""))' "$TIMELINE")"
  CUT_DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$CUT")"
  if [[ -n "$TL_DUR" ]]; then
    DRIFT="$(awk -v a="$TL_DUR" -v b="$CUT_DUR" 'BEGIN{d=a-b; if(d<0)d=-d; printf "%.3f", d}')"
    if awk -v d="$DRIFT" 'BEGIN{exit !(d > 1.5)}'; then
      die "$CUT is ${CUT_DUR}s but $TIMELINE expects ${TL_DUR}s (drift ${DRIFT}s).
    These are from different runs; captions would be desynced. Re-run:
        cofisample degap && cofisample overlay"
    fi
  fi
  BASE="$CUT"
  echo "▸ using the degapped cut (dead air removed, ${CUT_DUR}s)"
fi

INPUTS="$WORK/inputs.txt"
FILTERS="$WORK/filters.txt"

[[ -f "$BASE"    ]] || die "missing $BASE — run: cofisample capture"
[[ -f "$INPUTS"  ]] || die "missing $INPUTS — run: cofisample overlay"
[[ -f "$FILTERS" ]] || die "missing $FILTERS — run: cofisample overlay"

# Listed once, then searched. Piping ffmpeg straight into grep -q fails under
# pipefail: grep exits at its first match, ffmpeg dies of SIGPIPE writing the
# rest, and the pipeline reports "no libx264" for an ffmpeg that has it.
ENCODERS="$(ffmpeg -hide_banner -encoders 2>/dev/null || true)"
has_encoder() { grep -q " $1 " <<<"$ENCODERS"; }

for enc in libx264 libvpx-vp9; do
  has_encoder "$enc" \
    || die "this ffmpeg has no $enc encoder"
done

# AV1 is optional: its absence must not fail a render that is otherwise fine.
if [[ "$AV1" == "1" ]] && ! has_encoder libsvtav1; then
  echo "▸ no libsvtav1 in this ffmpeg — skipping the AV1 pass (install an ffmpeg built with SVT-AV1)"
  AV1=0
fi

mkdir -p "$DIST"

# After a stamped run, dist/hero.mp4 and friends are symlinks to that run's
# files. Writing through one overwrote the earlier run's stamped file in place,
# so hero-<earlier>.mp4 ended up holding this run's video. Drop the links for
# what this script writes — links only, never a real file — and write fresh.
# The subtitles are narrate's and are handled there (core/stamp.mjs).
for f in hero.mp4 hero.webm hero.av1.webm poster.jpg; do
  if [[ -L "$DIST/$f" ]]; then rm -f "$DIST/$f"; fi
done

# ── Read the overlay inputs (one ffmpeg argument per line) ───────────────────
IN_ARGS=()
while IFS= read -r line; do
  [[ -n "$line" ]] && IN_ARGS+=("$line")
done < "$INPUTS"
[[ ${#IN_ARGS[@]} -gt 0 ]] || die "$INPUTS is empty — overlay.mjs rendered no layers"

# A non-zero --offset rewrites every absolute time in the filter script. They
# come in two spellings: st=N on the fades, and between(t,A,B) on the enable
# windows and on the presenter's position expression.
#
# The between() half used to be left alone, which shifted the fades off the
# windows that gated them — a caption could fade in outside its own enable range
# and never appear. Both are rewritten now, so --offset moves a layer whole.
FILTER_USED="$FILTERS"
if [[ "$OFFSET" != "0" ]]; then
  FILTER_USED="$WORK/filters.offset.txt"
  awk -v off="$OFFSET" '
    function shift(v) { r = v + off; if (r < 0) r = 0; return sprintf("%.3f", r) }
    {
      line = $0
      out = ""
      # One left-to-right pass, appending as it goes: rewriting in place and
      # re-matching from the start would re-shift a value that already moved.
      # ":st=" and not bare "st=", because "shortest=0" ends in one. Matching it
      # rewrote shortest=0 to shortest=0.500, which ffmpeg reads as a truthy
      # value — --offset was quietly changing how every layer terminates.
      while (match(line, /:st=[0-9]+\.?[0-9]*|between\(t,[0-9]+\.?[0-9]*,[0-9]+\.?[0-9]*\)/)) {
        tok = substr(line, RSTART, RLENGTH)
        if (substr(tok, 1, 4) == ":st=") {
          rep = ":st=" shift(substr(tok, 5))
        } else {
          # between(t,A,B) — strip the wrapper, shift both bounds.
          inner = substr(tok, 11, length(tok) - 11)
          split(inner, ab, ",")
          rep = "between(t," shift(ab[1]) "," shift(ab[2]) ")"
        }
        out = out substr(line, 1, RSTART - 1) rep
        line = substr(line, RSTART + RLENGTH)
      }
      print out line
    }' "$FILTERS" > "$FILTER_USED"
  echo "▸ captions shifted by ${OFFSET}s → $FILTER_USED"
fi

# ffmpeg 7.1 replaced -filter_complex_script with the generic "read this option
# from a file" form, -/filter_complex, and warns on the old spelling. It is a
# generic prefix rather than a real option, so it never shows up in `-h full` —
# gate on the version instead. Unparseable version strings (git builds) take the
# old flag, which still works everywhere and only warns.
FFV="$(ffmpeg -hide_banner -version 2>/dev/null | head -1 |
       sed -nE 's/^ffmpeg version n?([0-9]+)\.([0-9]+).*/\1 \2/p')"
FILTER_FLAG=(-filter_complex_script)
if [[ -n "$FFV" ]]; then
  read -r FF_MAJ FF_MIN <<< "$FFV"
  if (( FF_MAJ > 7 || (FF_MAJ == 7 && FF_MIN >= 1) )); then
    FILTER_FLAG=(-/filter_complex)
  fi
fi

DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$BASE")"
echo "▸ base: $BASE (${DUR}s), ${#IN_ARGS[@]} overlay args"

# ── Narration, if any ────────────────────────────────────────────────────────
# Same hazard as the degapped cut above: a narration.m4a left over from an
# earlier take pairs silently with a newer timeline and every line lands on the
# wrong beat. narrate.mjs stamps the base duration it built against, so that
# pairing is checkable rather than a thing you notice on playback.
if [[ "$NO_AUDIO" == "1" ]]; then
  AUDIO=""
  echo "▸ --no-audio: rendering the silent cut"
elif [[ -z "$AUDIO" && -f "$WORK/narration.m4a" ]]; then
  AUDIO="$WORK/narration.m4a"
fi

if [[ -n "$AUDIO" ]]; then
  [[ -f "$AUDIO" ]] || die "no such audio track: $AUDIO
    Generate one with:  cofisample narrate"

  REPORT="$WORK/narration.json"
  if [[ -f "$REPORT" ]]; then
    A_DUR="$(node -e 'const r=require(process.argv[1]);process.stdout.write(String(r.duration??""))' "$REPORT")"
    if [[ -n "$A_DUR" ]]; then
      A_DRIFT="$(awk -v a="$A_DUR" -v b="$DUR" 'BEGIN{d=a-b; if(d<0)d=-d; printf "%.3f", d}')"
      if awk -v d="$A_DRIFT" 'BEGIN{exit !(d > 0.5)}'; then
        die "$AUDIO was built against a ${A_DUR}s base but this one is ${DUR}s
    (drift ${A_DRIFT}s). The narration would drift off its captions. Re-run:
        cofisample narrate
    Or render without it:  cofisample render --no-audio"
      fi
    fi
    OVER="$(node -e 'const r=require(process.argv[1]);process.stdout.write((r.overruns||[]).join(", "))' "$REPORT")"
    [[ -n "$OVER" ]] && echo "  ⚠ over-long narration on: $OVER (see cofisample narrate output)"
  fi

  # WebM admits only Opus or Vorbis, so the AAC track cannot be stream-copied
  # into the VP9/AV1 cuts the way the video effectively is — it is re-encoded.
  has_encoder libopus \
    || die "this ffmpeg has no libopus, needed for audio in the WebM cuts.
    Reinstall ffmpeg, or render silent:  cofisample render --no-audio"

  echo "▸ audio: $AUDIO"
fi

# Per-container audio arguments, spelled once. `-an` when rendering silent, so
# an audio-less profile gets byte-for-byte the historical behaviour.
#
# The audio input goes LAST, after every overlay PNG. filters.txt addresses the
# overlays by input index ([1:v], [2:v], …), so an audio input inserted ahead of
# them would renumber every layer and composite the wrong images.
MP4_IN=()
MP4_AUDIO=(-an)
WEBM_AUDIO=(-an)
if [[ -n "$AUDIO" ]]; then
  OVERLAY_INPUTS=0
  for a in "${IN_ARGS[@]}"; do [[ "$a" == "-i" ]] && OVERLAY_INPUTS=$((OVERLAY_INPUTS + 1)); done
  AUDIO_IDX=$((OVERLAY_INPUTS + 1))
  MP4_IN=(-i "$AUDIO")
  MP4_AUDIO=(-map "${AUDIO_IDX}:a" -c:a aac -b:a 128k)
  WEBM_AUDIO=(-c:a libopus -b:a 96k)
fi

# NB: `${TRIM[@]+"${TRIM[@]}"}` below, not `"${TRIM[@]}"` — under `set -u` on
# bash 3.2 (macOS's default) expanding an empty array is an unbound-variable error.
TRIM=()
if [[ "$LOOP" == "1" ]]; then
  # Drop the last 3s (the outro plate) so the visual loop is seamless.
  LOOP_END="$(awk -v d="$DUR" 'BEGIN{printf "%.3f", (d>4? d-3 : d)}')"
  TRIM=(-t "$LOOP_END")
  echo "▸ --loop: trimming to ${LOOP_END}s"
fi

# ── MP4 (H.264) ──────────────────────────────────────────────────────────────
# libx264 rather than h264_videotoolbox: slower, but deterministic output for a
# file that gets re-rendered and diffed. crf 20 is visually lossless for UI text.
echo "▸ encoding dist/hero.mp4"
ffmpeg -hide_banner -loglevel warning -stats -y \
  -i "$BASE" "${IN_ARGS[@]}" ${MP4_IN[@]+"${MP4_IN[@]}"} \
  "${FILTER_FLAG[@]}" "$FILTER_USED" \
  -map '[vout]' "${MP4_AUDIO[@]}" ${TRIM[@]+"${TRIM[@]}"} \
  -c:v libx264 -preset slow -crf 20 -profile:v high -level 4.1 \
  -pix_fmt yuv420p -movflags +faststart \
  "$DIST/hero.mp4"

# ── WebM (VP9) ───────────────────────────────────────────────────────────────
# Re-encode from the composited MP4, not from base+overlays again: identical
# pixels, one composite pass instead of two.
if [[ "$MP4_ONLY" == "1" ]]; then
  # dist/ is render's own output directory, not a scratch space someone else
  # owns, and a stale hero.webm/hero.av1.webm left behind after an mp4-only
  # render (e.g. `revoice`) is not merely lower-ranked in the manifest — it is
  # WRONG, because it no longer matches the audio in hero.mp4. Leaving it on
  # disk is how a re-voice quietly ships the old voice: manifest.mjs prefers
  # av1 > webm > mp4, so the stale file keeps outranking the one that was just
  # re-rendered, and nothing short of deleting it stops that.
  STALE=()
  [[ -f "$DIST/hero.webm" ]] && STALE+=("hero.webm")
  [[ -f "$DIST/hero.av1.webm" ]] && STALE+=("hero.av1.webm")
  if [[ ${#STALE[@]} -gt 0 ]]; then
    echo "▸ mp4 only — removing stale ${STALE[*]} so the manifest cannot prefer them over the new hero.mp4"
    rm -f "$DIST/hero.webm" "$DIST/hero.av1.webm"
  else
    echo "▸ mp4 only — skipping hero.webm and the AV1 pass"
  fi
else
  echo "▸ encoding dist/hero.webm"
  ffmpeg -hide_banner -loglevel warning -stats -y \
    -i "$DIST/hero.mp4" "${WEBM_AUDIO[@]}" \
    -c:v libvpx-vp9 -crf 32 -b:v 0 -row-mt 1 -deadline good -cpu-used 2 \
    -pix_fmt yuv420p \
    "$DIST/hero.webm"
fi

# ── AV1 (SVT-AV1) ────────────────────────────────────────────────────────────
# The smallest output, and not a quality trade: measured on this UI content, AV1
# at crf 40 came out 40% smaller than VP9 crf 32 with a HIGHER SSIM. Encoded
# from the composited MP4 for the same reason as VP9 above.
#
# preset 6 is the balance point — lower presets compress better but get slow
# fast. Failure here is reported but does NOT fail the render: hero.mp4 and
# hero.webm are already written and are the compatibility path.
if [[ "$AV1" == "1" ]]; then
  echo "▸ encoding dist/hero.av1.webm (crf $AV1_CRF, preset $AV1_PRESET)"
  if ffmpeg -hide_banner -loglevel warning -stats -y \
      -i "$DIST/hero.mp4" "${WEBM_AUDIO[@]}" \
      -c:v libsvtav1 -crf "$AV1_CRF" -preset "$AV1_PRESET" \
      -pix_fmt yuv420p \
      "$DIST/hero.av1.webm"; then
    :
  else
    echo "  ⚠ AV1 encode failed — hero.mp4 and hero.webm are unaffected"
    rm -f "$DIST/hero.av1.webm"
  fi
fi

# ── Poster ───────────────────────────────────────────────────────────────────
# The middle of the first beat, which is the brand plate at full opacity. A
# fixed 1.6s assumed the plate was already up by then; on a capture whose first
# beat starts at 1.857s it caught the title a quarter faded in, half-transparent
# over the app. Shifted by --offset, because the plate is. 1.6s is the fallback
# for a timeline that cannot say.
POSTER_AT="$(node -e '
  const t = require(process.argv[1]);
  const b = (t.beats || [])[0];
  const at = b && (Number(b.start) + Number(b.end)) / 2 + Number(process.argv[2]);
  if (!Number.isFinite(at) || at < 0) process.exit(1);
  process.stdout.write(at.toFixed(3));
' "$TIMELINE" "$OFFSET" 2>/dev/null || echo 1.6)"
echo "▸ poster dist/poster.jpg (at ${POSTER_AT}s)"
ffmpeg -hide_banner -loglevel error -y \
  -ss "$POSTER_AT" -i "$DIST/hero.mp4" -frames:v 1 -q:v 2 "$DIST/poster.jpg"

[[ -f "$WORK/chapters.json" ]] && cp "$WORK/chapters.json" "$DIST/chapters.json"

echo
echo "✓ rendered:"
for f in hero.mp4 hero.webm hero.av1.webm poster.jpg chapters.json hero.vtt hero.srt; do
  [[ -f "$DIST/$f" ]] && printf '   %-16s %s\n' "$f" "$(du -h "$DIST/$f" | cut -f1)"
done
echo
echo "  to watch: cofisample serve"
