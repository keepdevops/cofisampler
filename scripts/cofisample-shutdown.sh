#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
# cofisample shutdown — take down everything this checkout left running.
#
# `cofisample stop` already stops the two servers it started, because it started
# them and wrote a pidfile. This script exists for what has no pidfile: a
# capture killed with ^C that left a headed Chromium on screen, a `render`
# interrupted mid-encode with an ffmpeg still burning CPU, a stage the web UI
# spawned whose parent died, the python fixture server the smoke driver starts.
#
# Sourced by scripts/cofisample. Run directly it defines functions, calls none, and
# exits 0 — which looks like "shutdown ran and found nothing", the most
# dangerous silence of the four. Refuse instead.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  echo "cofisample-shutdown.sh is a library, not a command — scripts/cofisample sources it." >&2
  echo "Run:  ./scripts/cofisample shutdown   (--dry-run to look first)" >&2
  exit 64
fi
# After one of those, `stop` reports "not running" and the machine disagrees.
#
# ── What it is willing to kill ───────────────────────────────────────────────
#
# The dangerous version of this script is `pkill -f node` — this directory is
# full of node, and so is everything else the user has open. So ownership must
# be PROVEN, never guessed, and there are exactly two proofs:
#
#   1. a pidfile, cross-checked against the process's own command line
#      (cofisample-servers.sh already does this; it is sourced, not re-implemented)
#   2. the command line contains this REPO_ROOT — a process cannot be running
#      `node /Users/x/cofisample/cli.mjs` and belong to another project
#
# A recording Chromium satisfies neither: Playwright launches it with a temp
# --user-data-dir and no repo path anywhere in its argv. It is therefore
# REPORTED and left alone unless `--browsers` is passed, and the fingerprint
# used then is the recorder's own argument set, not "chromium".
#
# Usage:
#   ./scripts/cofisample shutdown              # servers + anything owned by this repo
#   ./scripts/cofisample shutdown --browsers   # also orphaned recording browsers
#   ./scripts/cofisample shutdown --dry-run    # print what it would signal
#
# Requires REPO_ROOT + the hc_* helpers; sourced by scripts/cofisample.

HC_SHUTDOWN_DRY=0
HC_SHUTDOWN_BROWSERS=0
# Filled in by hc_sd_repo_pids; declared here so `set -u` cannot trip over them.
HC_SD_SELF=$$
HC_SD_ANCESTORS=""

# ── Killing one process, carefully ───────────────────────────────────────────

# TERM, wait, then KILL. Never the other way round: an ffmpeg killed with -9
# leaves a truncated mp4 in dist/ that `status` cannot tell from a finished one,
# and the web UI's SSE stream leaves the browser waiting on a dead connection.
hc_sd_kill() {
  local pid="$1" what="$2" i

  if [ "$HC_SHUTDOWN_DRY" = 1 ]; then
    printf '  would stop  %-7s %s\n' "$pid" "$what"
    return 0
  fi

  kill -TERM "$pid" 2>/dev/null || true
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    kill -0 "$pid" 2>/dev/null || { printf '  stopped     %-7s %s\n' "$pid" "$what"; return 0; }
    sleep 0.25
  done

  hc_warn "  pid $pid ignored TERM — sending KILL ($what)"
  kill -KILL "$pid" 2>/dev/null || true
  sleep 0.3
  if kill -0 "$pid" 2>/dev/null; then
    hc_warn "  pid $pid SURVIVED KILL — likely uninterruptible; inspect: ps -p $pid"
    return 1
  fi
  printf '  killed      %-7s %s\n' "$pid" "$what"
}

# ── Finding processes this checkout owns ─────────────────────────────────────

# Is this PID us — the shutdown itself, something that spawned it, or something
# it spawned?
#
# Both directions matter, and the second one is not obvious. Invoked by its
# absolute path, `bash /Users/me/cofisample/scripts/cofisample shutdown` has REPO_ROOT
# in its own argv, and so does every subshell bash forks for the `$(...)` calls
# below — those are DESCENDANTS, not ancestors, so filtering the parent chain
# alone still put the script's own subshells on the kill list. Walking each
# candidate's chain instead catches both: a hit on $$ anywhere above it means it
# is inside this shutdown, and a candidate that IS an ancestor is found because
# the walk starts at itself.
hc_sd_is_own() {
  local pid="$1" hops=0

  # An ancestor is only ever ours as ITSELF. Matching one during the walk below
  # would swallow its other children too, and a capture started from the same
  # terminal as this shutdown is exactly such a sibling — that mistake made the
  # script report "none" with two cofisample processes still running.
  case " $HC_SD_ANCESTORS " in *" $pid "*) return 0 ;; esac

  while [ -n "$pid" ] && [ "$pid" != 0 ] && [ "$pid" != 1 ] && [ "$hops" -lt 40 ]; do
    [ "$pid" = "$HC_SD_SELF" ] && return 0
    # Climbed out of this shutdown's subtree into a shared parent: whatever we
    # started from, the candidate is beside us, not inside us.
    case " $HC_SD_ANCESTORS " in *" $pid "*) return 1 ;; esac
    pid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')"
    hops=$((hops + 1))
  done
  return 1
}

# Every PID whose command line mentions REPO_ROOT, minus this shutdown's own
# process tree. Ownership is the repo path: a process cannot be running
# `node <REPO_ROOT>/cli.mjs` and belong to somebody else's project.
hc_sd_repo_pids() {
  HC_SD_SELF=$$
  HC_SD_ANCESTORS=""
  local pid="$HC_SD_SELF" ppid line cmd
  while [ -n "$pid" ] && [ "$pid" != 0 ] && [ "$pid" != 1 ]; do
    HC_SD_ANCESTORS="$HC_SD_ANCESTORS $pid"
    ppid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')"
    [ "$ppid" = "$pid" ] && break
    pid="$ppid"
  done

  # -ww: without it ps truncates at terminal width and a repo path that sits
  # past column 80 stops matching, so a long-argv render is silently missed.
  ps -axww -o pid=,command= 2>/dev/null | while IFS= read -r line; do
    pid="${line%% *}"; cmd="${line#* }"
    case "$cmd" in *"$REPO_ROOT"*) ;; *) continue ;; esac
    # The `ps` in this pipeline, and any grep/sed the caller wrapped us in.
    case "$cmd" in ps\ -axww*) continue ;; esac
    hc_sd_is_own "$pid" && continue
    echo "$pid|$cmd"
  done
}

# A one-line description, so the output says "capture" rather than repeating a
# 400-character command line. Falls back to the bare binary.
hc_sd_describe() {
  local cmd="$1"
  case "$cmd" in
    *cli.mjs\ *)          echo "cofisample ${cmd#*cli.mjs }" | cut -c1-72 ;;
    *player/serve.mjs*)   echo "preview player" ;;
    *ffmpeg*)             echo "ffmpeg (encode/overlay)" ;;
    *ffprobe*)            echo "ffprobe" ;;
    *http.server*)        echo "fixture app server" ;;
    *driver.mjs*)         echo "run-cofisample driver" ;;
    *)                    echo "$cmd" | cut -c1-72 ;;
  esac
}

# ── Orphaned recording browsers ──────────────────────────────────────────────
#
# Fingerprint, not "chromium": these three flags together come from
# compute/pipeline/browser.mjs's launchRecorder and compute/present/present-take.mjs, and a browser the
# user opened themselves has none of them. Still gated behind --browsers,
# because a Playwright browser from an unrelated project could in principle be
# launched with the same window flags, and closing someone's browser is not
# recoverable by re-running anything.
hc_sd_browser_pids() {
  ps -axww -o pid=,command= 2>/dev/null \
    | grep -- '--autoplay-policy=no-user-gesture-required' \
    | grep -- '--force-device-scale-factor=1' \
    | grep -- 'user-data-dir' \
    | grep -v ' grep ' \
    | awk '{print $1}'
}

# ── Stale bookkeeping ────────────────────────────────────────────────────────

# A pidfile whose process is gone makes `servers` lie in the other direction —
# it is cross-checked, so it reports "stopped" correctly, but the file's
# presence means a later `up` has to prove it stale again. Cheap to clear here.
hc_sd_clean_pidfiles() {
  local which f pids
  for which in web serve; do
    f="$(hc_pidfile "$which")"
    [ -f "$f" ] || continue
    pids="$(hc_srv_pids "$which")"
    if [ -z "$pids" ]; then
      [ "$HC_SHUTDOWN_DRY" = 1 ] && { echo "  would remove stale pidfile $f"; continue; }
      rm -f "$f"
      echo "  removed stale pidfile $f"
    fi
  done
}

# ── The command ──────────────────────────────────────────────────────────────

hc_shutdown() {
  local a
  for a in "$@"; do
    case "$a" in
      --dry-run|-n)  HC_SHUTDOWN_DRY=1 ;;
      --browsers|-b) HC_SHUTDOWN_BROWSERS=1 ;;
      *) hc_die "shutdown: unknown option $a (use --dry-run, --browsers)" ;;
    esac
  done

  [ -n "${REPO_ROOT:-}" ] || hc_die "shutdown: REPO_ROOT unset — run via ./scripts/cofisample"

  local failed=0
  hc_info "▸ cofisample shutdown"
  [ "$HC_SHUTDOWN_DRY" = 1 ] && hc_warn "  dry run — nothing will be signalled"
  hc_info "  checkout: $REPO_ROOT"

  # 1. The servers with pidfiles, through the code that already knows how to
  #    verify them. In a dry run, only report — hc_stop_one signals immediately.
  hc_info ""
  hc_info "servers:"
  local which pids
  if [ "$HC_SHUTDOWN_DRY" = 1 ]; then
    for which in web serve; do
      pids="$(hc_srv_pids "$which")"
      if [ -n "$pids" ]; then
        for p in $pids; do hc_sd_kill "$p" "$(hc_srv_label "$which")"; done
      else
        echo "  $(hc_srv_label "$which"): not running"
      fi
    done
  else
    hc_stop all || failed=1
  fi

  # 2. Everything else this checkout owns. Re-listed after the servers came
  #    down, so their PIDs are already gone and not reported twice.
  hc_info ""
  hc_info "processes owned by this checkout:"
  # In a real run the servers are already gone by now, so this list cannot
  # contain them. A dry run signals nothing, so it can — and reporting the web
  # UI twice reads as two stray processes. Collect the server PIDs and skip them.
  local reported=" "
  if [ "$HC_SHUTDOWN_DRY" = 1 ]; then
    for which in web serve; do reported="$reported$(hc_srv_pids "$which") "; done
  fi

  local found=0 pid cmd
  while IFS='|' read -r pid cmd; do
    [ -n "$pid" ] || continue
    case "$reported" in *" $pid "*) continue ;; esac
    found=1
    hc_sd_kill "$pid" "$(hc_sd_describe "$cmd")" || failed=1
  done <<< "$(hc_sd_repo_pids)"
  [ "$found" = 1 ] || echo "  none"

  # 3. Recording browsers — reported unless asked for. The report has to name
  #    the flag, or the leftover window looks like something cofisample cannot fix.
  hc_info ""
  hc_info "recording browsers:"
  # `|| true`: the grep chain exits non-zero when there is no such browser, and
  # under `set -e` that ends the shutdown one step before the bookkeeping.
  local bpids; bpids="$(hc_sd_browser_pids || true)"
  if [ -z "$bpids" ]; then
    echo "  none"
  elif [ "$HC_SHUTDOWN_BROWSERS" = 1 ]; then
    for pid in $bpids; do
      hc_sd_kill "$pid" "recording chromium" || failed=1
    done
  else
    hc_warn "  $(echo "$bpids" | wc -w | tr -d ' ') left running (pid $(echo "$bpids" | tr '\n' ' '))"
    hc_warn "  these carry no repo path, so they are not provably cofisample's:"
    hc_warn "    ./scripts/cofisample shutdown --browsers   # close them too"
  fi

  # 4. Bookkeeping.
  hc_info ""
  hc_info "run dir ($HC_RUN_DIR):"
  hc_sd_clean_pidfiles
  echo "  logs kept: $HC_RUN_DIR/*.log"

  hc_info ""
  if [ "$failed" = 1 ]; then
    hc_warn "✗ shutdown incomplete — something above did not die; see the lines marked SURVIVED"
    return 1
  fi
  [ "$HC_SHUTDOWN_DRY" = 1 ] && { hc_ok "✔ dry run complete"; return 0; }
  hc_ok "✔ cofisample is down"
}
