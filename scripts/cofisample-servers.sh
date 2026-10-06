# cofisample servers — bring the long-running ones up, and take them down again.
#
# Two of cofisample's commands do not finish: `web` (the browser UI) and `serve`
# (the preview player). Started in the foreground they hold a terminal; started
# with a bare `&` they are orphaned, and the only way back is to go hunting with
# `pkill -f node`, which is a blunt instrument in a directory full of node.
#
# So: start them detached with a pidfile, and stop them by that pidfile.
#
# Sourced by scripts/cofisample. Run directly it defines functions, calls none, and
# exits 0 — silence that reads as a broken cofisample, so refuse instead.
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  echo "cofisample-servers.sh is a library, not a command — scripts/cofisample sources it." >&2
  echo "Run:  ./scripts/cofisample up web   (or: stop, servers)" >&2
  exit 64
fi
#
# ── On not killing the wrong thing ──────────────────────────────────────────
#
# A pidfile alone is not enough. PIDs are reused, a stale file outlives a crash,
# and either one turns `cofisample stop` into "kill whatever is now PID 47957".
# Every kill here is therefore checked twice: the process must still exist AND
# its command line must still look like the cofisample server the pidfile claims.
# Anything else is reported and left alone.
#
# Servers started another way — a bare `node cli.mjs web` — have no pidfile, so
# they are found by their PORT instead, with the same command-line check before
# anything is signalled.

HC_RUN_DIR="${HC_RUN_DIR:-$HOME/.cofisample/run}"

# What each server is, in one place: the pidfile stem, its default port, and the
# pattern its command line must match before we are willing to signal it.
hc_srv_port() {
  case "$1" in
    web)   echo "${COFISAMPLE_WEB_PORT:-4180}" ;;
    serve) echo "${COFISAMPLE_SERVE_PORT:-4173}" ;;
    llama) echo "${COFISAMPLE_LLAMA_PORT:-9001}" ;;
  esac
}
hc_srv_pattern() {
  case "$1" in
    web)   echo "cli.mjs web" ;;
    serve) echo "player/serve.mjs" ;;
    # Read live, not hardcoded: if COFISAMPLE_LLAMA_BIN names a custom
    # binary, hc_is_ours must recognise THAT command line, not the default's.
    llama) echo "${COFISAMPLE_LLAMA_BIN:-llama-server}" ;;
  esac
}
hc_srv_label() {
  case "$1" in
    web)   echo "web UI" ;;
    serve) echo "preview player" ;;
    llama) echo "llama-server" ;;
  esac
}

hc_pidfile() { echo "$HC_RUN_DIR/$1.pid"; }

# Is this PID alive AND still the server we think it is?
#
# `ps -o command=` rather than pgrep: we are checking one known PID, not
# searching, and the answer has to be about THAT process.
hc_is_ours() {
  local pid="$1" pattern; pattern="$(hc_srv_pattern "$2")"
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  ps -o command= -p "$pid" 2>/dev/null | grep -q -- "$pattern"
}

# Every PID that looks like this server: the pidfile's, plus whoever holds the
# port. The port sweep is what catches a server someone started by hand.
hc_srv_pids() {
  local which="$1" port pid out=""
  port="$(hc_srv_port "$which")"

  pid="$(cat "$(hc_pidfile "$which")" 2>/dev/null || true)"
  hc_is_ours "$pid" "$which" && out="$pid"

  if command -v lsof >/dev/null 2>&1; then
    local p
    for p in $(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true); do
      hc_is_ours "$p" "$which" || continue
      case " $out " in *" $p "*) ;; *) out="$out $p" ;; esac
    done
  fi
  echo "$out" | tr -s ' ' | sed 's/^ //;s/ $//'
}

# ── Up ───────────────────────────────────────────────────────────────────────

# The folders searched for a model when COFISAMPLE_LLAMA_MODEL names none.
# COFISAMPLE_LLAMA_MODELS_DIR replaces this list — one folder, or several
# separated by ":" — so a machine that keeps its GGUFs elsewhere says so once
# (in a shell profile) instead of patching this file. The defaults are the
# shared conventions seen so far: /opt/matrix/models on the x86_64 GPU box,
# /Users/Shared/llama on macOS, then two personal ones.
hc_llama_model_dirs() {
  if [ -n "${COFISAMPLE_LLAMA_MODELS_DIR:-}" ]; then
    echo "$COFISAMPLE_LLAMA_MODELS_DIR" | tr ':' '\n'
  else
    printf '%s\n' /opt/matrix/models /Users/Shared/llama/models \
      "$HOME/test-llama/models" "$HOME/agent-smith/models"
  fi
}

# A model for `up llama`, or nothing — the caller then dies naming both
# variables. Searched by NAME through each folder and its subfolders (models
# sit under large/, medium/, small/…), so any quant of the right model counts.
#
# Qwen2.5-14B first: it is the one measured writing the script well. On the
# Cofiswarm take Llama-3.1-8B answered with the JSON schema's own shape instead
# of the lines, which the writer refuses; the 14B wrote all 16 beats, grounded.
hc_llama_model_default() {
  local pat dir hit
  for pat in 'Qwen2.5-14B-Instruct*.gguf' 'Meta-Llama-3.1-8B-Instruct*.gguf'; do
    while IFS= read -r dir; do
      [ -n "$dir" ] && [ -d "$dir" ] || continue
      # `|| true`: under pipefail a find that hits an unreadable folder must
      # not end the wrapper; sorted so the same file wins on every run.
      hit="$(find "$dir" -type f -name "$pat" 2>/dev/null | sort | awk 'NR == 1')" || true
      if [ -n "$hit" ]; then echo "$hit"; return; fi
    done <<EOF
$(hc_llama_model_dirs)
EOF
  done
}

hc_up() {
  local which="${1:-web}"; shift || true
  local port asked=""
  port="$(hc_srv_port "$which")"
  for a in "$@"; do case "$a" in --port=*) port="${a#--port=}"; asked=1 ;; esac; done

  local running; running="$(hc_srv_pids "$which")"
  if [ -n "$running" ]; then
    hc_info "▸ $(hc_srv_label "$which") already running (pid $running) — $(hc_srv_url "$which")"
    return 0
  fi

  mkdir -p "$HC_RUN_DIR"
  local log="$HC_RUN_DIR/$which.log"

  # nohup + setsid-less background: the server must outlive this shell, which is
  # the entire point of `up` as distinct from running the command directly.
  case "$which" in
    web)
      # --port is forwarded ONLY when asked for. core/listen.mjs treats a given
      # port as a decision and fails on a clash, but moves off a busy DEFAULT —
      # passing the default explicitly would throw that away and make a second
      # cofisample on the same machine an error instead of a second port.
      if [ -n "$asked" ]; then
        nohup node "$CLI" web --port "$port" >"$log" 2>&1 &
      else
        nohup node "$CLI" web >"$log" 2>&1 &
      fi
      ;;
    serve)
      # serve needs a dist to serve; resolve it the way every other command does.
      local dist="${PROFILE_DIR:?no profile resolved}/dist"
      if [ -n "$asked" ]; then
        nohup node "$CLI" serve --dist "$dist" --port "$port" >"$log" 2>&1 &
      else
        nohup node "$CLI" serve --dist "$dist" >"$log" 2>&1 &
      fi
      ;;
    llama)
      local bin; bin="${COFISAMPLE_LLAMA_BIN:-llama-server}"
      command -v "$bin" >/dev/null 2>&1 \
        || hc_die "llama-server binary not found: $bin (install llama.cpp, or set COFISAMPLE_LLAMA_BIN to its path)"
      local model="${COFISAMPLE_LLAMA_MODEL:-$(hc_llama_model_default)}"
      [ -n "$model" ] \
        || hc_die "no model found — set COFISAMPLE_LLAMA_MODEL to a .gguf file, or COFISAMPLE_LLAMA_MODELS_DIR to the folder(s) holding a Qwen2.5-14B or Llama-3.1-8B GGUF (searched: $(hc_llama_model_dirs | paste -sd: -))"
      [ -f "$model" ] || hc_die "no such model file: $model (COFISAMPLE_LLAMA_MODEL)"
      # No dynamic port reassignment, unlike web/serve: a llama-server that
      # can't bind the configured port should fail loudly, not silently move —
      # the whole point of a fixed, well-known door for --llm llama-server.
      # llama.cpp's default context is 128k; the KV cache for that on Metal
      # is ~16GB and the process is killed before it listens. Cap it — but not
      # at 4096: the script writer's request for a 16-beat take is ~8.4k tokens
      # and llama-server refuses it outright. 16k is ~3GB of KV for a 14B.
      local ctx="${COFISAMPLE_LLAMA_CTX:-16384}"
      nohup "$bin" -m "$model" --port "$port" --host 127.0.0.1 -c "$ctx" >"$log" 2>&1 &
      ;;
    *) hc_die "unknown server \"$which\" — one of: web, serve, llama" ;;
  esac
  local pid=$!
  echo "$pid" > "$(hc_pidfile "$which")"

  # Wait for it to actually answer rather than reporting a URL that 404s for the
  # next second — and notice a server that died on startup instead of claiming
  # success. The port may not be the one asked for: core/listen.mjs moves off a
  # busy default, so the log is the authority on where it landed.
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if ! kill -0 "$pid" 2>/dev/null; then
      hc_warn "✗ $(hc_srv_label "$which") exited immediately:"
      # The reason is at the TOP of the log; the bottom is stack frames. Prefer
      # cofisample's own message when there is one, and fall back to the first
      # few lines rather than the last.
      # Node prints the offending source line and a caret before the message,
      # then a stack after it. The useful part is the message and the couple of
      # lines under it, so start there rather than at either end of the file.
      if grep -qE '^(cofisample:|listen:|Error:)' "$log"; then
        grep -A3 -m1 -E '^(cofisample:|listen:|Error:)' "$log" \
          | sed -E 's/^Error: //' | sed 's/^/    /'
      else
        sed 's/^/    /' "$log" | head -6
      fi
      rm -f "$(hc_pidfile "$which")"
      return 1
    fi
    # llama-server's own startup banner can print an unrelated https:// link
    # (its CORS warning points at a docs URL) BEFORE its real "listening on"
    # line — the generic grep-the-log-for-a-URL check below picks that one,
    # confirmed live: `up llama` reported the CORS warning's github.com link
    # as the server's address while the server was actually fine. llama's
    # port is fixed and known ahead of time here (no move-off-busy-default,
    # unlike web/serve), so poll it directly instead of trusting the log.
    if [ "$which" = "llama" ] && command -v curl >/dev/null 2>&1; then
      curl -sf -m 1 "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break
    elif grep -qE 'https?://' "$log" 2>/dev/null; then
      break
    fi
    sleep 0.4
  done

  local url
  if [ "$which" = "llama" ]; then
    url="http://127.0.0.1:$port/v1"
  else
    url="$(grep -oE 'https?://[^ ]+' "$log" 2>/dev/null | head -1)"
  fi
  hc_info "▸ $(hc_srv_label "$which") up (pid $pid) — ${url:-http://localhost:$port}"
  hc_info "    log:  $log"
  hc_info "    stop: ./scripts/cofisample stop $which"
}

# ── Down ─────────────────────────────────────────────────────────────────────

hc_stop_one() {
  local which="$1"
  local pids; pids="$(hc_srv_pids "$which")"
  if [ -z "$pids" ]; then
    hc_info "  $(hc_srv_label "$which"): not running"
    rm -f "$(hc_pidfile "$which")"
    return 0
  fi

  local pid
  for pid in $pids; do
    # TERM first: these servers hold open sockets and a streaming SSE response,
    # and a KILL leaves the browser waiting on a connection nobody closed.
    kill -TERM "$pid" 2>/dev/null || true
  done

  local i left
  for i in 1 2 3 4 5 6 7 8 9 10; do
    left=""
    for pid in $pids; do hc_is_ours "$pid" "$which" && left="$left $pid"; done
    [ -z "$left" ] && break
    sleep 0.3
  done

  for pid in ${left:-}; do
    hc_warn "  $(hc_srv_label "$which"): pid $pid ignored TERM — sending KILL"
    kill -KILL "$pid" 2>/dev/null || true
  done

  rm -f "$(hc_pidfile "$which")"
  hc_info "  $(hc_srv_label "$which"): stopped ($(echo "$pids" | wc -w | tr -d ' ') process(es))"
}

hc_stop() {
  local what="${1:-all}"
  case "$what" in
    web|serve|llama) hc_stop_one "$what" ;;
    all)              hc_stop_one web; hc_stop_one serve; hc_stop_one llama ;;
    *)                hc_die "stop what? one of: web, serve, llama, all" ;;
  esac
}

# ── What is running ──────────────────────────────────────────────────────────

# Where a server actually landed, which is not necessarily where it was asked
# to. core/listen.mjs moves off a busy default, so the log is the authority and
# the configured port is only the fallback.
hc_srv_url() {
  local which="$1" url
  if [ "$which" = "llama" ]; then
    # Fixed, known port — no move-off-busy-default, and its log can contain
    # an unrelated https:// link (see hc_up's llama readiness check), so the
    # generic log-grep below is not trustworthy for this one.
    echo "http://127.0.0.1:$(hc_srv_port "$which")/v1"
    return
  fi
  url="$(grep -oE 'https?://[^ ]+' "$HC_RUN_DIR/$which.log" 2>/dev/null | head -1)"
  [ -n "$url" ] && { echo "$url"; return; }
  echo "http://localhost:$(hc_srv_port "$which")"
}

hc_servers_status() {
  local which pids
  for which in web serve llama; do
    pids="$(hc_srv_pids "$which")"
    if [ -n "$pids" ]; then
      printf '  %-16s running  pid %-16s %s\n' \
        "$(hc_srv_label "$which")" "$pids" "$(hc_srv_url "$which")"
    else
      printf '  %-16s stopped\n' "$(hc_srv_label "$which")"
    fi
  done
}
