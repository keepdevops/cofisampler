/**
 * LLM server fields in the web UI.
 *
 * Two text boxes, not env vars: a URL cofisample can POST chat/completions to,
 * and the model that server lists. Blank is the offline writer. Filling only
 * one of them is a misconfiguration that should name the fix before a tour
 * starts, not two minutes in.
 *
 * `.js` rather than `.mjs`: the web server maps .js to text/javascript.
 */

export const LLM_URL_KEY = 'cofisample.llmUrl';
export const LLM_MODEL_KEY = 'cofisample.llmModel';

function trim(v) {
  return String(v ?? '').trim();
}

function bothOrNeither(url, model) {
  const u = trim(url);
  const m = trim(model);
  if (!u && !m) return { url: '', model: '' };
  if (!u || !m) {
    throw new Error('LLM needs both a server URL and a model name');
  }
  return { url: u, model: m };
}

/** Args `/api/run` will pass through OPTIONS into argv. */
export function llmSpawnArgs({ url, model } = {}) {
  const both = bothOrNeither(url, model);
  if (!both.url) return {};
  return { 'llm-url': both.url, 'llm-model': both.model, llm: 'compatible' };
}

/** Body keys `/api/connect` already uses (camelCase, matching llmExplore). */
export function llmConnectBody({ url, model } = {}) {
  const both = bothOrNeither(url, model);
  if (!both.url) return {};
  return { llmUrl: both.url, llmModel: both.model, llm: 'compatible' };
}

export function loadLlm(storage) {
  if (!storage) return { url: '', model: '' };
  return {
    url: storage.getItem(LLM_URL_KEY) || '',
    model: storage.getItem(LLM_MODEL_KEY) || '',
  };
}

export function saveLlm({ url, model } = {}, storage) {
  if (!storage) return;
  const u = trim(url);
  const m = trim(model);
  if (u) storage.setItem(LLM_URL_KEY, u); else storage.removeItem(LLM_URL_KEY);
  if (m) storage.setItem(LLM_MODEL_KEY, m); else storage.removeItem(LLM_MODEL_KEY);
}

/**
 * Load stored values into every URL/model pair, and keep them mirrored.
 * The connect dialog and Advanced share the same last server.
 */
export function bindLlmFields(urlEls, modelEls, storage) {
  const urls = (urlEls || []).filter(Boolean);
  const models = (modelEls || []).filter(Boolean);
  const stored = loadLlm(storage);
  for (const el of urls) el.value = stored.url;
  for (const el of models) el.value = stored.model;
  // A remembered server should be visible, not sitting closed under a summary
  // that still says "optional".
  if (stored.url) {
    for (const el of [...urls, ...models]) {
      const box = el.closest?.('details');
      if (box) box.open = true;
    }
  }
  const mirror = (group, source) => {
    for (const el of group) if (el !== source) el.value = source.value;
  };
  for (const el of urls) {
    el.addEventListener('input', () => {
      mirror(urls, el);
      saveLlm({ url: el.value, model: models[0]?.value }, storage);
    });
  }
  for (const el of models) {
    el.addEventListener('input', () => {
      mirror(models, el);
      saveLlm({ url: urls[0]?.value, model: el.value }, storage);
    });
  }
}

export function shortModel(id) {
  const base = String(id).split(/[/\\]/).pop() || String(id);
  return base.replace(/\.gguf$/i, '');
}

/**
 * Empty picker copy. matrix-safe answering in :9000–:9090 is a hit for "is the
 * swarm up?", not a writer — treating it as "no LLM" hid the llama-server.
 */
export function llmEmptyHint(missed) {
  const ms = (missed || []).find((m) => /matrix-safe/i.test(m.error || ''));
  if (ms) {
    return `matrix-safe is on :${ms.port} — that is agents, not a writer. `
      + 'Start llama-server on :9000–:9090 and pick the chat model GET /v1/models lists.';
  }
  return 'No LLM server answered on :8080 or :9000–:9090. Type llama.cpp as '
    + 'http://127.0.0.1:8080/v1 and the GGUF id GET /v1/models lists. '
    + 'A matrix-safe /api/agents port in that range is the swarm control plane, not /v1/chat/completions.';
}

/** Buttons the panel can render from /api/llm's `servers`. Preferred model first. */
export function llmPicks(servers) {
  const out = [];
  for (const s of servers || []) {
    const models = [...(s.models || [])];
    if (s.preferred) {
      models.sort((a, b) => Number(b.id === s.preferred) - Number(a.id === s.preferred));
    }
    for (const m of models) {
      out.push({
        url: s.url,
        model: m.id,
        label: `${shortModel(m.id)} · :${s.port}`,
        preferred: Boolean(s.preferred && m.id === s.preferred),
      });
    }
  }
  return out;
}

/**
 * Render discovered servers as buttons that fill the URL/model fields.
 * An empty list is a sentence, not a blank row that looks like a loading state.
 */
export function fillLlmPicks(host, picks, { urlEls, modelEls, storage, missed } = {}) {
  if (!host) return;
  host.replaceChildren();
  if (!picks.length) {
    const p = document.createElement('p');
    p.className = 'muted small';
    p.textContent = llmEmptyHint(missed);
    host.append(p);
    return;
  }
  const urls = (urlEls || []).filter(Boolean);
  const models = (modelEls || []).filter(Boolean);
  const mark = () => {
    const u = urls[0]?.value;
    const m = models[0]?.value;
    for (const b of host.querySelectorAll('button[data-url]')) {
      b.classList.toggle('on', b.dataset.url === u && b.dataset.model === m);
    }
  };
  for (const pick of picks) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost';
    b.textContent = pick.label;
    b.title = `${pick.url}  ${pick.model}`;
    b.dataset.url = pick.url;
    b.dataset.model = pick.model;
    b.onclick = () => {
      for (const el of urls) el.value = pick.url;
      for (const el of models) el.value = pick.model;
      saveLlm(pick, storage);
      mark();
    };
    host.append(b);
  }
  for (const el of [...urls, ...models]) el.addEventListener('input', mark);
  mark();
}
