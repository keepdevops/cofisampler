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
    llm)   echo "${COFISAMPLE_LLAMA_PORT:-8085}" ;;
  esac
}
hc_srv_pattern() {
  case "$1" in
    web)   echo "cli.mjs web" ;;
    serve) echo "player/serve.mjs" ;;
    llm)   echo "llama-server" ;;
  esac
}
hc_srv_label() {
  case "$1" in
    web)   echo "web UI" ;;
    serve) echo "preview player" ;;
    llm)   echo "llama.cpp" ;;
  esac
}

hc_pidfile() { echo "$HC_RUN_DIR/$1.pid"; }

# llama-server binary and the GGUF Advanced chat should talk to.
# Override with COFISAMPLE_LLAMA_BIN / COFISAMPLE_LLAMA_MODEL. Do not use :9000
# — that band is matrix-safe agents, not a chat writer.
hc_llama_bin() {
  if [ -n "${COFISAMPLE_LLAMA_BIN:-}" ]; then
    [ -x "$COFISAMPLE_LLAMA_BIN" ] || hc_die "COFISAMPLE_LLAMA_BIN is not executable: $COFISAMPLE_LLAMA_BIN"
    echo "$COFISAMPLE_LLAMA_BIN"
    return
  fi
  if command -v llama-server >/dev/null 2>&1; then
    command -v llama-server
    return
  fi
  local c
  for c in \
    /Users/Shared/llama/llama.cpp-master/build/bin/llama-server \
    "$HOME/llama.cpp/build/bin/llama-server"
  do
    if [ -x "$c" ]; then echo "$c"; return; fi
  done
  hc_die "llama-server not found. Install llama.cpp, or set COFISAMPLE_LLAMA_BIN."
}

hc_llama_model() {
  if [ -n "${COFISAMPLE_LLAMA_MODEL:-}" ]; then
    [ -f "$COFISAMPLE_LLAMA_MODEL" ] || hc_die "COFISAMPLE_LLAMA_MODEL does not exist: $COFISAMPLE_LLAMA_MODEL"
    echo "$COFISAMPLE_LLAMA_MODEL"
    return
  fi
  local c
  for c in \
    /Users/Shared/llama/models/medium/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf \
    "$HOME/test-llama/models/Meta-Llama-3.1-8B-Instruct-Q8_0.gguf" \
    "$HOME/test-llama/models/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf" \
    "$HOME/agent-smith/models/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf"
  do
    if [ -f "$c" ]; then echo "$c"; return; fi
  done
  hc_die "no GGUF found. Set COFISAMPLE_LLAMA_MODEL to the instruct model llama-server should load."
}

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

hc_up() {
  local which="${1:-web}"; shift || true
  case "$which" in llama) which=llm ;; esac
  local port asked=""
  port="$(hc_srv_port "$which")"
  [ -n "$port" ] || hc_die "unknown server \"$which\" — one of: web, serve, llm"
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
    llm)
      local bin model
      bin="$(hc_llama_bin)"
      model="$(hc_llama_model)"
      hc_info "▸ llama.cpp  $bin"
      hc_info "    model    $model"
      # -ngl 99: Metal on Apple Silicon. --host 127.0.0.1: this is a local writer,
      # not something to expose. Default port is 8085 — that is where this
      # machine already serves Llama-3.1-8B-Instruct. :8080 is llama.cpp's
      # empty default and :9000 is matrix-safe.
      # -c 8192: Llama 3.1 defaults to 131k ctx and the KV cache OOMs/kills the
      # process after HTTP already bound — `up` then reports success and :8080 is
      # dead. llama.cpp binds the port before the GGUF is loaded, so readiness
      # is /health 200, not /v1/models.
      nohup "$bin" --host 127.0.0.1 --port "$port" -m "$model" -ngl 99 -c 8192 --parallel 1 \
        >"$log" 2>&1 &
      ;;
    *) hc_die "unknown server \"$which\" — one of: web, serve, llm" ;;
  esac
  local pid=$!
  echo "$pid" > "$(hc_pidfile "$which")"

  # Wait for it to actually answer rather than reporting a URL that 404s for the
  # next second — and notice a server that died on startup instead of claiming
  # success. The port may not be the one asked for: core/listen.mjs moves off a
  # busy default, so the log is the authority on where it landed.
  local i max=10
  [ "$which" = llm ] && max=90
  for i in $(seq 1 "$max"); do
    if ! kill -0 "$pid" 2>/dev/null; then
      hc_warn "✗ $(hc_srv_label "$which") exited immediately:"
      # The reason is at the TOP of the log; the bottom is stack frames. Prefer
      # cofisample's own message when there is one, and fall back to the first
      # few lines rather than the last.
      # Node prints the offending source line and a caret before the message,
      # then a stack after it. The useful part is the message and the couple of
      # lines under it, so start there rather than at either end of the file.
      if grep -qE 'failed to load model|unknown model architecture|^(cofisample:|listen:|Error:)' "$log"; then
        grep -A2 -m1 -E 'failed to load model|unknown model architecture|^(cofisample:|listen:|Error:)' "$log" \
          | sed -E 's/^Error: //' | sed 's/^/    /'
      else
        sed 's/^/    /' "$log" | tail -12
      fi
      rm -f "$(hc_pidfile "$which")"
      return 1
    fi
    if [ "$which" = llm ]; then
      # 200 only after the GGUF is in memory. 503 while loading is not ready.
      code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$port/health" 2>/dev/null || echo 000)"
      if [ "$code" = 200 ]; then break; fi
    elif grep -qE 'https?://' "$log" 2>/dev/null; then break; fi
    sleep 0.4
  done

  if [ "$which" = llm ]; then
    hc_info "▸ llama.cpp up (pid $pid) — http://127.0.0.1:$port/v1"
    hc_info "    Advanced URL    http://127.0.0.1:$port/v1"
    hc_info "    Advanced Model  $(basename "$(hc_llama_model)")"
    hc_info "    (llama.cpp's GET /v1/models id — paste that if the basename differs)"
    hc_info "    log:  $log"
    hc_info "    stop: ./scripts/cofisample stop llm"
    return 0
  fi

  local url; url="$(grep -oE 'https?://[^ ]+' "$log" 2>/dev/null | head -1)"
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
    web|serve|llm|llama)
      case "$what" in llama) what=llm ;; esac
      hc_stop_one "$what" ;;
    all)       hc_stop_one web; hc_stop_one serve; hc_stop_one llm ;;
    *)         hc_die "stop what? one of: web, serve, llm, all" ;;
  esac
}

# ── What is running ──────────────────────────────────────────────────────────

# Where a server actually landed, which is not necessarily where it was asked
# to. core/listen.mjs moves off a busy default, so the log is the authority and
# the configured port is only the fallback.
hc_srv_url() {
  local which="$1" url
  url="$(grep -oE 'https?://[^ ]+' "$HC_RUN_DIR/$which.log" 2>/dev/null | head -1)"
  [ -n "$url" ] && { echo "$url"; return; }
  echo "http://localhost:$(hc_srv_port "$which")"
}

hc_servers_status() {
  local which pids
  for which in web serve llm; do
    pids="$(hc_srv_pids "$which")"
    if [ -n "$pids" ]; then
      printf '  %-16s running  pid %-16s %s\n' \
        "$(hc_srv_label "$which")" "$pids" "$(hc_srv_url "$which")"
    else
      printf '  %-16s stopped\n' "$(hc_srv_label "$which")"
    fi
  done
}
