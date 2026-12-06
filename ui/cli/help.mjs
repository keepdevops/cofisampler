// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * How-to topics for cofisample itself — not the filmed app's Help page
 * (that is ui/cli/help-page.mjs).
 *
 * One list. `cofisample help <topic>` and GET /api/help both read it, so a feature
 * cannot exist in the UI and be missing from the CLI (or the other way around).
 */

export const TOPICS = [
  {
    id: 'path',
    title: 'Show a flow by naming the buttons',
    lines: [
      'You name the buttons, tabs and links in press order. cofisample clicks those labels and skips hunting.',
      '',
      'UI: Connect → More options → Or walk an exact route',
      '    Fix / Convert, Convert',
      '',
      'CLI:',
      '    cofisample tour --url URL --path "Fix / Convert, Convert" --path-only --target 1:00',
      '',
      'Filling the route field already films only that path (same as --path-only).',
      '',
      'A path only presses buttons, tabs and links. Dropdowns (Example, as, To) are',
      'selectOption beats in beats.json — they are not path steps.',
      '',
      'Labels match loosely (case, glyphs, partial text). "Convert" can also hit',
      '"Fix / Convert" or "Convert with AI". Prefer the label as it appears, or pin',
      'the click in beats.json with button:text-is("Convert").',
      '',
      'Destructive labels (log out, delete, pay) are still refused.',
    ],
  },
  {
    id: 'llm',
    title: 'Point at a local model',
    lines: [
      'cofisample talks to any OpenAI-shaped POST /v1/chat/completions. A compatible',
      'server is tried before cloud vendors, so a local URL never accidentally sends',
      'screens to Anthropic or OpenAI.',
      '',
      'UI: Advanced → LLM server, or Connect → Connect an LLM server.',
      'Picks are live chat doors: GET /v1/models with a chat id, llama.cpp',
      'GET /health (status ok), or GET /v1/chat/completions that is not a 404.',
      'Default ports: :8080, :8086–:8088, :9000–:9090. :8090 (embeddings) is skipped.',
      'A port answering /api/agents instead is a matrix-safe control plane,',
      'reported as a miss — it is not itself an OpenAI chat endpoint',
      '(see --llm matrix-safe below). Embeddings-only ids are skipped.',
      '',
      'COFISAMPLE_LLM_PORTS overrides the scanned band — comma-separated ports',
      'and/or lo-hi ranges, e.g. COFISAMPLE_LLM_PORTS=8080-8199,11434 for a',
      'matrix-style swarm of llama-server instances outside :9000–:9090.',
      '',
      'Both URL and model, or both blank. One without the other is refused.',
      '',
      'CLI: --llm-url http://127.0.0.1:9001/v1 --llm-model <the id GET /v1/models lists>',
      '',
      'Named connectors skip both flags for a known backend:',
      '  --llm ollama          Ollama at http://localhost:11434/v1 by default',
      '                        (COFISAMPLE_OLLAMA_URL overrides; COFISAMPLE_LLM_MODEL required)',
      '  --llm llama-server    a llama-server at http://127.0.0.1:9001/v1 by default',
      '                        (COFISAMPLE_LLAMA_URL overrides)',
      '  --llm matrix-safe     a matrix-safe control plane, default http://localhost:8765',
      '                        (COFISAMPLE_MATRIX_SAFE_URL overrides). --llm-model names',
      '                        which agent config to use, e.g. --llm-model developer.json',
      '                        (COFISAMPLE_MATRIX_SAFE_AGENT, or list them: GET /api/agents).',
      '                        Speaks /api/generate directly, not /v1/chat/completions —',
      '                        matrix-safe\'s own port is not in the 9000–9090 band and its',
      '                        spawned llama-server children usually aren\'t either.',
      '',
      'cofisample up llama launches a standalone llama-server:',
      '  COFISAMPLE_LLAMA_MODEL=/path/to.gguf cofisample up llama',
      '  (COFISAMPLE_LLAMA_BIN, COFISAMPLE_LLAMA_PORT, COFISAMPLE_LLAMA_CTX to override)',
      '',
      'agent --llm-path ranks node-graph candidates the probe already named. Code',
      'drops invented keys. Not --llm-explore (that finds screens).',
      'UI: Walk the app again → Rank path graphs with the model.',
      'With no --llm / --llm-url, --llm-path uses llama-server.',
      '',
      ':5173 and :5180 are apps you film, not model servers.',
    ],
  },
  {
    id: 'beats',
    title: 'Captions, narration, and dropdowns',
    lines: [
      'beats.json is what the video says and how long it lasts. Edit captions there,',
      'not in code.',
      '',
      'caption is burned into the picture (≤52 chars — most feeds autoplay muted).',
      'narration is spoken over the same beat. narration: false keeps it silent;',
      'absent, it falls back to the caption.',
      '',
      'A writer may only change caption, narration, chapter and a type beat\'s text —',
      'a bad generation cannot break a selector. Highlight, theme and caption position',
      'are director fields — edit them in beats.json or the beat panel, not via script.',
      '',
      'Dropdowns need selectOption. A click whose selector is a path',
      '(button:nth-child(3)) is a position, not an id — cofisample uses the beat\'s',
      'label to hit the right control.',
      '',
      'label is reused as click text unless the selector is an #id or aria-label.',
      'A History button that only says "History" will miss if the beat labels it',
      '"KV History". Put the visible words in text.',
    ],
  },
  {
    id: 'unlearn',
    title: 'Forget lessons, drop the last cut',
    lines: [
      'Walks remember selectors and screens in ~/.cofisample/learned/<name>.json.',
      'A bad lesson (clicking the tab named Convert instead of the Convert button)',
      'will be reused.',
      '',
      'UI: Advanced → Forget lessons',
      'CLI: cofisample unlearn --profile DIR',
      '',
      'That wipes the learned file (keeps .bak) and deletes work/ and dist/ so the',
      'old video is not previewed as the next cut. beats.json stays until the next',
      'walk, which overwrites it at the length you picked (Re-cut to chips) with new',
      'captions.',
      '',
      'Walk the app again does the same overwrite without wiping lessons.',
      'Connect → Overwrite also leaves learned JSON alone — unlearn is the command',
      'that forgets.',
    ],
  },
  {
    id: 'pipeline',
    title: 'Check setup, then Make video',
    lines: [
      'The happy path in the browser: Check setup, then Make video.',
      '',
      'Check setup is doctor — a bad selector or missing ffmpeg fails in a second,',
      'not 40s into a recording.',
      '',
      'Make video is capture → degap → overlay → narrate → render. Stages hand off',
      'through work/; a leftover file from another run is refused rather than composited.',
      '',
      'CLI: cofisample doctor --profile P',
      '     cofisample build --profile P',
      '',
      'Record the app (capture) writes work/base.webm. Make video needs that; a tour',
      'that only wrote beats.json has not filmed yet.',
    ],
  },
  {
    id: 'press',
    title: 'Tabs vs work buttons, and what is refused',
    lines: [
      'cofisample presses things — that is the product. Deploy, Run, Generate, Submit,',
      'Create and Convert are pressed by default. --no-press (or the connect checkbox)',
      'films navigation only.',
      '',
      'It will not press log out, delete/destroy/reset, or pay/checkout — those end',
      'the session, remove what later beats need, or spend money.',
      '',
      'A label with a slash or pipe (Fix / Convert, Code | Preview) is a place — a',
      'tab — not the work. The Convert button on that panel is the work. Path steps',
      'and click beats should name the control you actually want.',
      '',
      'Add extra refusals with --refuse "Reindex everything" rather than widening',
      'the built-in list. Shutdown is not refused — it does not match log out.',
    ],
  },
  {
    id: 'wait',
    title: 'Wait for the result, then film it',
    lines: [
      'awaitResult is how a Launch or Submit becomes a demo of the result, not a',
      'spinner. timeout is in seconds (120 for a swarm, 30 for a page).',
      '',
      'text waits until that string is visible. selector waits until MORE matches',
      'than when the beat started — a toast that replaces another is not "more".',
      'Streaming into the same bubble never grows the count; wait until the reply',
      'is committed (typing dots gone, a coordinator message after the user one).',
      '',
      'quiet is how long the page must stop changing. 2.5s of quiet before the',
      'agents start answering films the greeting and calls it done.',
      '',
      'Type with submit: true only after the gate that says the engine is up.',
      'connect drags graph handles. A click-to-connect canvas (Add Edge, then two',
      'nodes) needs a profile connect override — centre-click hits the handle.',
      '',
      'CLI: the beat lives in beats.json. Capture reports a finished reply, or a',
      'warning that it filmed what was there.',
    ],
  },
  {
    id: 'look',
    title: 'Video design the director can set',
    lines: [
      'Walk overwrites the cut. Directing does not: edit beats.json / the beat panel,',
      'then overlay + render (recapture only if the frame size or highlight selector',
      'changed). Do not post poster.jpg or frames to a vendor.',
      '',
      'LOOK — overlay palette is profile.mjs themeTokens (CSS :root). No tokens file',
      'uses cofisample\'s neutral dark. video.theme is the filmed page (dark/light),',
      'not the caption colours. video.title / tagline name the title plate.',
      '',
      'BOXING — video.width × height is the capture viewport (default 1600×900).',
      'Wrong size letterboxes or crops; changing it needs a recapture. highlight on',
      'a beat is the ring; capture measures the box after the action. applyScript',
      'and applyRepair must not invent a highlight or a theme.',
      '',
      'CAPTIONS — caption ≤52 chars (hard layout 72). position: top | bottom |',
      'center (full-frame plate) | left | right. narration or narration: false.',
      'pacing.captionFade is the overlay crossfade (default 0.35s); re-run overlay,',
      'no recapture. CLI render --offset shifts every card.',
      '',
      'LENGTH — beat hold, weight, pinned. CLI/UI: cofisample fit --target 1:30',
      '(Re-cut chips). pacing.settle and typeDelay change predicted length.',
      'presenter lives in profile.mjs (corner, size, shape); a beat may set',
      'presenter false or a corner. Voice is profile narration{}, not Walk.',
      '',
      'CLI: cofisample help look',
      '     cofisample fit --profile P --target 1:00 --dry-run',
      '     cofisample overlay --profile P   then   cofisample render --profile P',
    ],
  },
];

export function topicIds() {
  return TOPICS.map((t) => t.id);
}

export function lookupTopic(id) {
  const key = String(id || '').trim().toLowerCase();
  const t = TOPICS.find((x) => x.id === key);
  if (!t) {
    throw new Error(`unknown help topic "${id}". One of: ${topicIds().join(', ')}`);
  }
  return t;
}

export function formatTopic(topic) {
  const lines = [`cofisample help ${topic.id} — ${topic.title}`, ''];
  for (const line of topic.lines) lines.push(line ? `  ${line}` : '');
  return lines.join('\n');
}

export function topicsUsage(log) {
  log('  How to (cofisample help <topic>):');
  const width = Math.max(...TOPICS.map((t) => t.id.length));
  for (const t of TOPICS) log(`    ${t.id.padEnd(width)}  ${t.title}`);
}

export function helpPayload() {
  return { topics: TOPICS };
}
