#!/usr/bin/env bash
# Copyright 2026 Coficube LLC
# SPDX-License-Identifier: Apache-2.0
# Eight tours against the fixtures, each in an EMPTY home so nothing learned on
# one run leaks into the next. Output: <outdir>/<tour>.{log,beats.json,analysis.md}.
# Two runs of unchanged code are byte-identical; diff two outdirs to prove a
# refactor changed nothing.  Usage: compare-tours.sh <outdir>
set -u
SKILL="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$SKILL/../../.." && pwd)"
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"; WORK="$OUT/.work"; rm -rf "$WORK"; mkdir -p "$WORK"
PORT=5184; F="http://localhost:$PORT"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$SKILL/fixtures" >/dev/null 2>&1 &
SERVER=$!; trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 50); do curl -s -o /dev/null "$F/tabs.html" && break; sleep 0.1; done
cd "$ROOT"
CHROME="$(node -e "import('./compute/pipeline/browser.mjs').then(m=>process.stdout.write(m.resolveExecutable().path))")"
export PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/Caches/ms-playwright"
run() { local name=$1; shift
  mkdir -p "$WORK/home/$name"
  HOME="$WORK/home/$name" HERO_CHROME="$CHROME" node cli.mjs tour --dir "$WORK/$name" \
    --name "cmp-$name" --writer heuristic --force "$@" > "$OUT/$name.log" 2>&1
  echo "exit $?" >> "$OUT/$name.log"
  sed -i '' "s#$WORK#<work>#g" "$OUT/$name.log"
  cp "$WORK/$name/beats.json" "$OUT/$name.beats.json" 2>/dev/null
  cp "$WORK/$name/dist/analysis.md" "$OUT/$name.analysis.md" 2>/dev/null
}
run tabs       --url $F/tabs.html --target 40 --no-press
run thirdparty --url $F/thirdparty.html --target 40 --third-party
run controls   --url $F/controls.html --target 40
run help       --url $F/help.html --read-help --no-press --max-screens 4
run deep       --url $F/deep/index.html --no-press --max-screens 20
run alpha      --url $F/alpha/index.html --no-press --max-screens 20
run origin     --url $F/origin/index.html --no-press --max-screens 20
run path       --url $F/deep/setup.html --path "Next step" --no-press
rm -rf "$WORK"
ls "$OUT" | wc -l
