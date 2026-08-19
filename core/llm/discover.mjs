/**
 * Find OpenAI-compatible servers already running on this machine.
 *
 * herocap does not start them. It asks /v1/models on the ports local engines
 * actually bind, and the panel offers whatever answered. A closed port is a
 * named miss, not a silent skip — an empty picker with no reason looks like
 * discovery never ran.
 *
 * 8765 is matrix-safe's control plane (`/api/agents`, `/api/generate`). It is
 * probed so a running instance is visible, but it is not offered as a writer:
 * chat/completions lives on the llama-server that matrix-safe spawned, not here.
 *
 * Not probed: app ports (4180, 5173, 5180…). Those are pages to film, and a
 * Vite index.html is not a chat/completions server.
 */

export const LLM_PORTS = [
  8092, 8084, 8085, 8086, 8087, 8083, 8080, 8081, 8082, 8088, 8089, 8091,
  11434, 1234, 8000, 4000, 8090, 8765,
];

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
  return !/\bembed/i.test(String(id));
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
      return { port, url, models };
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
  const ports = opts.ports || LLM_PORTS;
  const timeoutMs = opts.timeoutMs ?? 400;
  const rows = await Promise.all(ports.map((p) => probe(p, timeoutMs)));
  return {
    servers: rows.filter((r) => r.models),
    missed: rows.filter((r) => !r.models),
  };
}
