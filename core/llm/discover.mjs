/**
 * Find OpenAI-compatible servers already running on this machine.
 *
 * cofisample does not start them. It asks /v1/models on the ports local engines
 * actually bind, and the panel offers whatever answered. A closed port is a
 * named miss, not a silent skip — an empty picker with no reason looks like
 * discovery never ran.
 *
 * Scan is :9000–:9090 by default — the band local llama-server / matrix-safe
 * writers bind. A port that serves `/api/agents` is matrix-safe's control
 * plane: visible, not a writer. chat/completions is the llama-server in the
 * same range.
 *
 * Not probed: app ports (4180, 5173, 5180…). Those are pages to film, and a
 * Vite index.html is not a chat/completions server.
 *
 * The default band is a guess, not everyone's layout — a swarm of matrix
 * llama-server instances (e.g. CofiSwarm) commonly sits on 8080–8199 instead.
 * COFISAMPLE_LLM_PORTS overrides it: comma-separated ports and/or `lo-hi`
 * ranges, e.g. "8080-8199,11434". Malformed input throws naming the fix
 * rather than silently falling back to the default band, which would look
 * like a scan that ran and found nothing.
 */

export const LLM_PORTS = Array.from({ length: 91 }, (_, i) => 9000 + i);

export function parsePortSpec(spec) {
  const ports = [];
  for (const part of String(spec).split(',').map((s) => s.trim()).filter(Boolean)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      if (lo > hi) {
        throw new Error(`COFISAMPLE_LLM_PORTS: "${part}" has a start after its end`);
      }
      for (let p = lo; p <= hi; p++) ports.push(p);
      continue;
    }
    if (/^\d+$/.test(part)) {
      ports.push(Number(part));
      continue;
    }
    throw new Error(`COFISAMPLE_LLM_PORTS: "${part}" is not a port or a lo-hi range`);
  }
  if (!ports.length) {
    throw new Error('COFISAMPLE_LLM_PORTS is set but names no ports');
  }
  return ports;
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
  const ports = opts.ports || (process.env.COFISAMPLE_LLM_PORTS
    ? parsePortSpec(process.env.COFISAMPLE_LLM_PORTS)
    : LLM_PORTS);
  const timeoutMs = opts.timeoutMs ?? 400;
  const rows = await Promise.all(ports.map((p) => probe(p, timeoutMs)));
  return {
    servers: rows.filter((r) => r.models),
    missed: rows.filter((r) => !r.models),
  };
}
