// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scaffoldProfile } from './scaffold.mjs';
import { loadProfile } from './profile.mjs';
import { narrationSource } from './profile-edit.mjs';

// `tour --force` rewrote profile.mjs from the stock template, and the
// narration block a person had written — a `style` brief for the writer —
// was gone. Three re-tours of the Cofiswarm profile, three times the brief had
// to be pasted back. The beats are the tour's to replace; how the video SOUNDS
// is not.

const probe = {
  url: 'http://localhost:3000', ready: '#root', title: 'App',
  copy: { title: 'App', nav: ['A', 'B', 'C'] },
  buttons: [{ selector: 'button.launch', text: 'Launch run', tag: 'button' }],
};

const OLD = `export default {
  name: 'localhost',
  beats: './beats.json',
  ready: '#root',
  narration: {
    enabled: true,
    provider: 'local',
    voice: 'af_bella',
    // Mine. Keep it.
    style: 'A developer showing a teammate what their swarm can do: '
      + 'dry, confident and specific.',
  },
};
`;

function existing(source = OLD) {
  const dir = mkdtempSync(join(tmpdir(), 'scaffold-keep-'));
  writeFileSync(join(dir, 'profile.mjs'), source);
  writeFileSync(join(dir, 'beats.json'), JSON.stringify({ video: { url: 'http://localhost:3000' }, beats: [{ id: 'x', action: 'hold' }] }));
  return dir;
}

// ── refusals ────────────────────────────────────────────────────────────────

test('a forced re-scaffold keeps the narration block it replaced — style, voice and comments', async () => {
  const dir = existing();
  const lines = [];
  try {
    scaffoldProfile({ dir, name: 'localhost', probe, force: true, log: (l) => lines.push(l) });
    const src = readFileSync(join(dir, 'profile.mjs'), 'utf8');
    assert.match(src, /\/\/ Mine\. Keep it\./);
    const p = await loadProfile(dir);
    assert.equal(p.narration.style, 'A developer showing a teammate what their swarm can do: dry, confident and specific.');
    assert.equal(p.narration.voice, 'af_bella');
    assert.ok(lines.some((l) => /kept the narration block/.test(l)), lines.join('\n'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a narration block that cannot be read intact is not guessed at — the stock one is written, and said', async () => {
  // Unterminated: carrying half a block forward would write a file that does
  // not parse. narrationBlock refuses to guess where it ends; so does this.
  const dir = existing(OLD.replace("      + 'dry, confident and specific.',\n  },\n", "      + 'dry,"));
  const lines = [];
  try {
    scaffoldProfile({ dir, name: 'localhost', probe, force: true, log: (l) => lines.push(l) });
    const p = await loadProfile(dir);
    assert.equal(p.narration.provider, 'local');
    assert.equal(p.narration.style, undefined);
    assert.ok(lines.some((l) => /could not read the narration block/.test(l)), lines.join('\n'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('narrationSource returns the block as written, or null when there is none to read', () => {
  assert.match(narrationSource(OLD), /^\{[\s\S]*style:[\s\S]*\}$/);
  assert.equal(narrationSource("export default { narration: false };"), null);
  assert.equal(narrationSource("export default { name: 'x' };"), null);
});

// ── what must keep working ─────────────────────────────────────────────────

test('a caller that chooses the narration now wins over the old block', async () => {
  // Connect's voice picker is a fresh decision, made this minute.
  const dir = existing();
  try {
    scaffoldProfile({ dir, name: 'localhost', probe, force: true, narration: { provider: 'say', voice: 'Alex' } });
    const p = await loadProfile(dir);
    assert.equal(p.narration.provider, 'say');
    assert.equal(p.narration.voice, 'Alex');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a first scaffold writes the stock narration block', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scaffold-keep-'));
  try {
    scaffoldProfile({ dir, name: 'fresh', probe });
    const p = await loadProfile(dir);
    assert.equal(p.narration.provider, 'local');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
