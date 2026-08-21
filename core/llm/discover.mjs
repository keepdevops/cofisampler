/**
 * Find OpenAI-compatible servers already running on this machine.
 *
 * cofisample does not start them. It asks /v1/models on the ports local engines
 * actually bind, and the panel offers whatever answered. A closed port is a
 * named miss, not a silent skip — an empty picker with no reason looks like
 * discovery never ran.
 *
 * Scan is llama.cpp's default :8080/:8081, then :9000–:9090 (local llama-server
 * / matrix-safe writers). A port that serves `/api/agents` is matrix-safe's
 * control plane: visible, not a writer.
 *
 * Not probed: app ports (4180, 5173, 5180…). Those are pages to film, and a
 * Vite index.html is not a chat/completions server.
 */

/** llama.cpp `llama-server` default. Must be first so auto-fill hits the GGUF that is actually loaded. */
export const LLAMA_CPP_PORTS = [8080, 8081];

export const LLM_PORTS = Array.from({ length: 91 }, (_, i) => 9000 + i);

export function llmScanPorts() {
  return [...LLAMA_CPP_PORTS, ...LLM_PORTS];
}

export function parseModels(body) {
  if (Array.isArray(body?.data)) {
    return body.data.map((m) => ({ id: m.id || m.name })).filter((m) => m.id);
  }
  if (Array.isArray(body?.models)) {
    return body.models.map((m) => ({ id: m.id || m.name || m.model })).filter((m) => m.id);
  }
  return [];
}

export function isChatModel(id) {
  const s = String(id);
  if (/\bembed/i.test(s)) return false;
  // Projector / speech / draft weights are not a chat completion model even
  // though llama.cpp lists them next to the GGUF the server actually serves.
  if (/\b(mmproj|clip|vocoder|whisper|tts|draft|speculat)\b/i.test(s)) return false;
  return true;
}

function paramBillions(id) {
  const m = String(id).match(/(?:^|[-_./])(\d+(?:\.\d+)?)[bB](?=\b|[-_.])/);
  return m ? Number(m[1]) : 0;
}

function instructScore(id) {
  return /(instruct|chat|-it\b)/i.test(String(id)) ? 1 : 0;
}

function isTiny(id) {
  const n = paramBillions(id);
  if (n > 0 && n < 7) return true;
  return /\b(tiny|mini|nano|phi-?2)\b/i.test(String(id));
}

/**
 * One id for an interactive panel. Largest named parameter count wins; instruct
 * beats a same-size base; embeddings and projector files never win. Tiny
 * checkpoints are skipped when anything ≥7B is listed — llama.cpp often serves
 * both a 1B draft and the real model.
 */
export function pickStrongChatModel(ids) {
  const chat = [...new Set((ids || []).map(String).filter(isChatModel))];
  if (!chat.length) return null;
  const ranked = chat.filter((id) => !isTiny(id));
  const pool = ranked.length ? ranked : chat;
  pool.sort((a, b) => {
    const bySize = paramBillions(b) - paramBillions(a);
    if (bySize) return bySize;
    const byInstruct = instructScore(b) - instructScore(a);
    if (byInstruct) return byInstruct;
    return a.localeCompare(b);
  });
  return pool[0];
}

function miss(port, error) {
  return { port, error: String(error) };
}

async function matrixSafeHint(origin, signal) {
  try {
    const res = await fetch(`${origin}/api/agents`, { signal });
    if (!res.ok) return null;
    const body = await res.json();
    if (!Array.isArray(body?.agents)) return null;
    return 'matrix-safe control plane — OpenAI chat is on the llama-server it spawned, not this port';
  } catch {
    return null;
  }
}

async function probe(port, timeoutMs) {
  const origin = `http://127.0.0.1:${port}`;
  const url = `${origin}/v1`;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/models`, { signal: ac.signal });
    if (res.ok) {
      const models = parseModels(await res.json()).filter((m) => isChatModel(m.id));
      if (!models.length) return miss(port, 'no chat models');
      return {
        port,
        url,
        models,
        preferred: pickStrongChatModel(models.map((m) => m.id)),
      };
    }
    const hint = await matrixSafeHint(origin, ac.signal);
    return miss(port, hint || `HTTP ${res.status}`);
  } catch (err) {
    const why = err.name === 'AbortError' ? 'no answer' : err.message;
    return miss(port, why);
  } finally {
    clearTimeout(t);
  }
}

/**
 * @param opts {{ ports?: number[], timeoutMs?: number }}
 * @returns {{ servers: object[], missed: object[] }}
 */
export async function discoverLlms(opts = {}) {
  const ports = opts.ports || llmScanPorts();
  const timeoutMs = opts.timeoutMs ?? 400;
  const rows = await Promise.all(ports.map((p) => probe(p, timeoutMs)));
  return {
    servers: rows.filter((r) => r.models),
    missed: rows.filter((r) => !r.models),
  };
}
