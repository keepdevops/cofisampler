import { test } from 'node:test';
import assert from 'node:assert/strict';
import { write } from './cloud.mjs';

/** A profile-supplied engine, which is how a test asks for no key and no network. */
function fakeEngine(answer = { lines: [] }) {
  const seen = [];
  return {
    engine: {
      name: 'fake',
      complete: async (o) => { seen.push(o); return answer; },
    },
    seen,
  };
}

const plan = [
  { id: '01-open', action: 'hold', chapter: 'Home' },
  { id: '10-home', action: 'hover', chapter: 'Home' },
  { id: '20-orch', action: 'hover', chapter: 'Orchestrator' },
  { id: '30-run', action: 'click', target: 'Launch', chapter: 'Orchestrator' },
  { id: '99-outro', action: 'hold', chapter: 'Orchestrator' },
];

const ask = async (opts) => {
  const { engine, seen } = fakeEngine({ lines: [{ id: '01-open', chapter: 'The Product', caption: 'Hi', narration: '', typeText: '' }] });
  const out = await write({ engine, plan, name: 'Cofi', ...opts });
  return { prompt: seen[0].prompt, system: seen[0].system, out };
};

test('the flow is named in the prompt, so the arc has a spine to follow', async () => {
  const { prompt } = await ask({ flow: ['Home', 'Orchestrator', 'Launch'] });
  assert.match(prompt, /FLOW .*: Home → Orchestrator → Launch/);
});

test('a one-screen tour has no flow to state', async () => {
  const { prompt } = await ask({ flow: ['Home'] });
  assert.equal(/FLOW/.test(prompt), false);
});

test('the arc is instructed: promise, demonstrate, payoff, recap', async () => {
  const { system } = await ask({});
  for (const word of [/opening/, /promise/, /payoff/, /recap/]) assert.match(system, word);
});

test('the hard rules survive the arc instructions', async () => {
  const { system } = await ask({});
  assert.match(system, /Only say things the EVIDENCE supports/);
  assert.match(system, /Never invent metrics/);
  assert.match(system, /hard ceiling/);
  assert.match(system, /revolutionize/);
});

test('chapters are asked for in two or three words', async () => {
  const { system } = await ask({});
  assert.match(system, /two or three words/);
});

test('a retry says these beats are a rewrite, not a new video', async () => {
  const { prompt } = await ask({ retry: true });
  assert.match(prompt, /REWRITE/);
  assert.match(prompt, /fewer words/);
});

test('a first pass carries no retry note', async () => {
  const { prompt } = await ask({});
  assert.equal(/REWRITE/.test(prompt), false);
});

test('an empty narration comes back as a deliberately silent beat', async () => {
  const { out } = await ask({});
  assert.equal(out.lines[0].narration, false);
  assert.equal(out.lines[0].chapter, 'The Product');
});
