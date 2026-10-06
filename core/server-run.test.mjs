/**
 * What the browser is allowed to turn into argv.
 *
 * This is a security boundary before it is a feature: the values here reach
 * `spawn`, so the test is as much about what is refused as about what is passed
 * through. It is also where the panel and the CLI are held to the same story —
 * a stage that accepts a flag it does nothing with is a UI promising a setting
 * it does not have.
 *
 *   node --test core/server-run.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, stageArgs, OPTIONS, dropReason, vetOption } from './server-run.mjs';

const PRESENT = STAGES.present.opts;
const CHECK = STAGES.check.opts;

// ── devices ─────────────────────────────────────────────────────────────────

test('a camera and mic become their flags, by index or by name', () => {
  assert.deepEqual(stageArgs(PRESENT, { camera: '1', mic: 'MacBook' }),
    ['--camera', '1', '--mic', 'MacBook']);
});

test('nothing chosen is no flags — cofisample picks its own defaults', () => {
  assert.deepEqual(stageArgs(PRESENT, {}), []);
  assert.deepEqual(stageArgs(PRESENT, { camera: '', mic: null }), []);
});

test('a value that could read as a flag is refused, never passed to spawn', () => {
  // "--camera --profile /etc" is the shape this exists to stop.
  assert.throws(() => stageArgs(PRESENT, { camera: '--profile' }), /device index or name/);
  assert.throws(() => stageArgs(PRESENT, { mic: '-rf' }), /device index or name/);
});

test('a non-string device is refused rather than coerced', () => {
  assert.throws(() => stageArgs(PRESENT, { camera: 1 }), /device index or name/);
  assert.throws(() => stageArgs(PRESENT, { camera: ['1'] }), /device index or name/);
});

// ── capture size ────────────────────────────────────────────────────────────

test('a capture size passes through in the form the CLI parses', () => {
  assert.deepEqual(stageArgs(PRESENT, { 'camera-size': '1920x1080' }),
    ['--camera-size', '1920x1080']);
});

test('a malformed capture size is refused, not silently dropped', () => {
  for (const v of ['1920', '1920*1080', 'huge', '99999x1080', '-1x-1']) {
    assert.throws(() => stageArgs(PRESENT, { 'camera-size': v }), /wants WxH/, `accepted "${v}"`);
  }
});

// ── countdown and retries ───────────────────────────────────────────────────

test('the countdown and the retry budget become numeric flags', () => {
  assert.deepEqual(stageArgs(PRESENT, { countdown: 5, takes: 2 }),
    ['--countdown', '5', '--takes', '2']);
});

test('a zero countdown reaches the CLI — it is a choice, not an empty field', () => {
  // The empty-value guard skips '' and null. A 0 that fell through it would be
  // read as "unset" and silently become the default 3.
  assert.deepEqual(stageArgs(PRESENT, { countdown: 0 }), ['--countdown', '0']);
});

test('a countdown outside the range is refused rather than clamped', () => {
  // Clamping would start a take under a setting nobody chose, and the value is
  // spent standing in front of a camera.
  assert.throws(() => stageArgs(PRESENT, { countdown: 300 }), /0–30/);
  assert.throws(() => stageArgs(PRESENT, { countdown: -1 }), /0–30/);
  assert.throws(() => stageArgs(PRESENT, { countdown: 2.5 }), /whole number/);
  assert.throws(() => stageArgs(PRESENT, { countdown: '5' }), /whole number/);
});

test('a retry budget outside the range is refused', () => {
  assert.throws(() => stageArgs(PRESENT, { takes: 0 }), /1–10/);
  assert.throws(() => stageArgs(PRESENT, { takes: 100 }), /1–10/);
});

// ── the boolean flags ───────────────────────────────────────────────────────

test('the boolean flags carry no value, and only appear when on', () => {
  assert.deepEqual(stageArgs(PRESENT, { 'no-prompter': true }), ['--no-prompter']);
  assert.deepEqual(stageArgs(PRESENT, { 'no-check': true }), ['--no-check']);
  assert.deepEqual(stageArgs(PRESENT, { 'no-check': false }), []);
});

test('a truthy string is not a boolean — "false" would have turned the check off', () => {
  assert.throws(() => stageArgs(PRESENT, { 'no-check': 'false' }), /true or false/);
  assert.throws(() => stageArgs(PRESENT, { 'no-check': 1 }), /true or false/);
});

// ── which stage takes what ──────────────────────────────────────────────────

test('the check takes the settings that change what it samples', () => {
  assert.deepEqual(stageArgs(CHECK, { camera: '0', 'camera-size': '1280x720' }),
    ['--camera', '0', '--camera-size', '1280x720']);
});

test('the check refuses take settings it would do nothing with', () => {
  // Accepting them would let the panel offer a countdown on a run that never
  // counts down.
  assert.throws(() => stageArgs(CHECK, { countdown: 5 }), /not an option for this stage/);
  assert.throws(() => stageArgs(CHECK, { takes: 2 }), /not an option for this stage/);
  assert.throws(() => stageArgs(CHECK, { 'no-check': true }), /not an option for this stage/);
});

test('a stage with no options at all refuses every one of them', () => {
  assert.deepEqual(stageArgs(STAGES.render.opts, {}), []);
  assert.throws(() => stageArgs(STAGES.render.opts, { camera: '0' }),
    /not an option for this stage/);
});

test('an option this server does not implement is refused, not ignored', () => {
  // Silence would let a UI ship a control that appears to work.
  assert.throws(() => stageArgs(PRESENT, { profile: '/etc' }), /not an option for this stage/);
  assert.throws(() => stageArgs(PRESENT, { out: '/tmp/x.mp4' }), /not an option for this stage/);
});

// ── the table itself ────────────────────────────────────────────────────────

test('every stage the browser can run is a cofisample command, not a shell string', () => {
  for (const [name, spec] of Object.entries(STAGES)) {
    assert.equal(Array.isArray(spec.argv), true, `${name} has no argv`);
    for (const a of spec.argv) {
      assert.equal(typeof a, 'string');
      assert.equal(/[;&|`$]/.test(a), false, `${name} argv contains shell metacharacters`);
    }
  }
});

test('every option a stage declares has a validator', () => {
  // This is the invariant that matters once most stages take options: an opt
  // listed with no entry in OPTIONS is one whose value reaches spawn unchecked.
  for (const [stage, spec] of Object.entries(STAGES)) {
    for (const opt of spec.opts || []) {
      assert.ok(OPTIONS[opt], `${stage} declares "${opt}" but nothing validates it`);
    }
  }
});

test('every validator refuses a value that could read as a flag', () => {
  // Not every option takes a string, so this only asserts the string ones —
  // but those are the ones that could carry "--profile /etc" into argv.
  const stringy = ['voice', 'presenter', 'asr-model', 'only', 'llm-url', 'llm-model', 'prefer-attempt'];
  for (const opt of stringy) {
    assert.throws(() => stageArgs([opt], { [opt]: '--profile' }),
      /wants|must be/, `${opt} accepted a flag-shaped value`);
  }
});

test('doctor takes nothing — there is nothing to configure about a check', () => {
  assert.equal(STAGES.doctor.opts, undefined);
  assert.throws(() => stageArgs(STAGES.doctor.opts, { rate: 180 }), /not an option/);
});

test('unlearn takes nothing — forgetting is the whole command', () => {
  assert.equal(STAGES.unlearn.opts, undefined);
  assert.throws(() => stageArgs(STAGES.unlearn.opts, { laps: 3 }), /not an option/);
});

test('build takes the union of the stages it runs', () => {
  // The same rule flags.mjs applies to the CLI: a setting offered for `narrate`
  // must survive being reached through `build`, or the panel silently drops it.
  // `dry-run` is the exception and deliberately so: it means "print the cut"
  // to degap and "synthesise nothing" to narrate, and cli.mjs scopes it to the
  // standalone commands rather than guessing which one a build meant.
  const perStage = ['dry-run'];
  for (const opt of [...STAGES.narrate.opts, ...STAGES.render.opts, ...STAGES.capture.opts]) {
    if (perStage.includes(opt)) continue;
    assert.ok(STAGES.build.opts.includes(opt), `build cannot pass "${opt}" through`);
  }
});

// ── the agent loop ──────────────────────────────────────────────────────────

test('the agent may overwrite the last cut at a length the panel picked', () => {
  assert.deepEqual(stageArgs(STAGES.agent.opts, {
    laps: 3, build: true, force: true, target: '1:00', writer: 'auto',
  }), ['--laps', '3', '--build', '--force', '--target', '1:00', '--writer', 'auto']);
  // A URL is still refused: the panel names an existing profile, not a new app.
  assert.throws(() => stageArgs(STAGES.agent.opts, { url: 'http://localhost:3000' }),
    /not an option for this stage/);
});

test('a lap count the loop would refuse is refused here too, never clamped', () => {
  // The same range MAX_LAPS enforces in core/agent-command.mjs: each lap is a
  // full walk of someone's live application.
  assert.throws(() => stageArgs(STAGES.agent.opts, { laps: 40 }), /1–5/);
  assert.throws(() => stageArgs(STAGES.agent.opts, { laps: 0 }), /1–5/);
  assert.throws(() => stageArgs(STAGES.agent.opts, { laps: 2.5 }), /whole number/);
});

test('--build is present-or-absent, not a truthy string', () => {
  // "false" the string would otherwise spend a capture and a render per lap.
  assert.deepEqual(stageArgs(STAGES.agent.opts, { build: false }), []);
  assert.throws(() => stageArgs(STAGES.agent.opts, { build: 'true' }), /must be true or false/);
  assert.throws(() => stageArgs(STAGES.agent.opts, { build: '--profile' }),
    /must be true or false/);
});

test('--llm-path is present-or-absent, not a truthy string', () => {
  assert.deepEqual(stageArgs(STAGES.agent.opts, { 'llm-path': true }), ['--llm-path']);
  assert.throws(() => stageArgs(STAGES.agent.opts, { 'llm-path': 'true' }), /must be true or false/);
});

test('Walk can spawn llama-server for path ranking, without implying --llm-explore', () => {
  assert.deepEqual(stageArgs(STAGES.agent.opts, {
    'llm-path': true,
    llm: 'llama-server',
    'llm-url': 'http://127.0.0.1:8080/v1',
  }), ['--llm-path', '--llm', 'llama-server', '--llm-url', 'http://127.0.0.1:8080/v1']);
  assert.ok(!STAGES.agent.opts.includes('llm-explore'));
});

test('Walk accepts llama-server on the :8086 chat door', () => {
  assert.deepEqual(stageArgs(STAGES.agent.opts, {
    'llm-path': true,
    llm: 'llama-server',
    'llm-url': 'http://127.0.0.1:8086/v1',
    target: '1:00',
    writer: 'auto',
    force: true,
  }), [
    '--llm-path',
    '--llm', 'llama-server',
    '--llm-url', 'http://127.0.0.1:8086/v1',
    '--target', '1:00',
    '--writer', 'auto',
    '--force',
  ]);
});

test('--prefer-attempt is an id, never a flag-shaped value', () => {
  assert.deepEqual(stageArgs(STAGES.agent.opts, { 'prefer-attempt': 'abc123def456' }),
    ['--prefer-attempt', 'abc123def456']);
  assert.throws(() => stageArgs(STAGES.agent.opts, { 'prefer-attempt': '--profile' }),
    /attempt id/);
});

test('a rate or tempo outside what a voice can do is refused', () => {
  assert.deepEqual(stageArgs(['rate'], { rate: 180 }), ['--rate', '180']);
  assert.throws(() => stageArgs(['rate'], { rate: 5000 }), /60–400/);
  assert.throws(() => stageArgs(['max-tempo'], { 'max-tempo': 9 }), /1–2/);
});

test('a caption offset may be negative — captions can need pulling earlier', () => {
  assert.deepEqual(stageArgs(['offset'], { offset: -1.5 }), ['--offset', '-1.5']);
  assert.throws(() => stageArgs(['offset'], { offset: 999 }), /-10–10/);
});

test('a writer must be one cofisample has, not free text bound for argv', () => {
  assert.deepEqual(stageArgs(['writer'], { writer: 'cloud' }), ['--writer', 'cloud']);
  assert.throws(() => stageArgs(['writer'], { writer: '--exec' }), /must be auto, heuristic or cloud/);
  assert.throws(() => stageArgs(['writer'], { writer: 'gpt' }), /must be auto/);
});

test('a length the UI offers is one fit would accept', () => {
  assert.deepEqual(stageArgs(['target'], { target: '1:30' }), ['--target', '1:30']);
  assert.deepEqual(stageArgs(['target'], { target: '45s' }), ['--target', '45s']);
  assert.throws(() => stageArgs(['target'], { target: 'soon' }), /not a length/);
  assert.throws(() => stageArgs(['target'], { target: '0' }), /not a length/);
});

test('repair is a switch and a lap count, and neither can carry argv', () => {
  // Every lap is a whole recording, so `laps` is the one number in the panel
  // whose upper bound is a bill in minutes rather than a matter of taste.
  assert.deepEqual(stageArgs(['repair'], { repair: true }), ['--repair']);
  assert.deepEqual(stageArgs(['laps'], { laps: 2 }), ['--laps', '2']);
  assert.throws(() => stageArgs(['laps'], { laps: 99 }), /must be|wants/);
  assert.throws(() => stageArgs(['laps'], { laps: '--profile' }), /must be|wants/);
});

test('the panel cannot ask for a repair of part of a run', () => {
  // The loop refuses this too, but the browser is where it would be easiest to
  // do by accident: --only is right there in the same panel.
  assert.throws(() => stageArgs(['only', 'repair'], { only: '10-check', repair: true }),
    /only/i);
});

test('the panel cannot smuggle argv through --driver', () => {
  // A driver name becomes spawn argv like every other option here.
  assert.deepEqual(stageArgs(['driver'], { driver: 'cdp' }), ['--driver', 'cdp']);
  assert.throws(() => stageArgs(['driver'], { driver: '--profile' }), /must be|wants/);
  assert.throws(() => stageArgs(['driver'], { driver: 'imgui; rm -rf /' }), /must be|wants/);
});

test('an LLM server URL and model become flags, including a gguf path', () => {
  assert.deepEqual(stageArgs(['llm-url', 'llm-model'], {
    'llm-url': 'http://127.0.0.1:8092/v1',
    'llm-model': '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  }), [
    '--llm-url', 'http://127.0.0.1:8092/v1',
    '--llm-model', '/Users/Shared/llama/models/large/Qwen2.5-14B-Instruct-Q4_K_M.gguf',
  ]);
});

test('an LLM URL that is not http(s), or a flag-shaped model, is refused', () => {
  assert.throws(() => stageArgs(['llm-url'], { 'llm-url': '--profile' }), /http\(s\) URL/);
  assert.throws(() => stageArgs(['llm-url'], { 'llm-url': 'javascript:alert(1)' }), /http\(s\) URL/);
  assert.throws(() => stageArgs(['llm-model'], { 'llm-model': '--exec' }), /model name or path/);
});

test('the agent and script stages accept the LLM server the panel offers', () => {
  assert.ok(STAGES.agent.opts.includes('llm-url'));
  assert.ok(STAGES.agent.opts.includes('llm-model'));
  assert.ok(STAGES.script.opts.includes('llm-url'));
  assert.ok(STAGES.script.opts.includes('llm-model'));
});

test('a dropped tab is named, a finished stage is not killed again', () => {
  assert.match(dropReason({ finished: false, killed: false }), /browser closed/);
  assert.equal(dropReason({ finished: true, killed: false }), null);
  assert.equal(dropReason({ finished: false, killed: true }), null);
});

test('a profile serve command can never be driven from the browser', () => {
  // serve.command becomes spawn argv. It comes from a profile on disk, which is
  // already trusted code — importing profile.mjs runs it. What must never exist
  // is a path from a web-UI value to that argv, so the option simply does not
  // exist here: no entry, and no stage declaring one.
  assert.equal(OPTIONS.serve, undefined);
  assert.equal(OPTIONS['serve-command'], undefined);
  for (const [stage, spec] of Object.entries(STAGES)) {
    // `opts`, the key STAGES actually uses. This read `options` and so looped
    // over nothing, passing however many serve flags a stage declared.
    for (const opt of spec.opts || []) {
      assert.ok(!/^serve/.test(opt), `${stage} must not expose "${opt}" to the browser`);
    }
  }
});

// ── revoice ────────────────────────────────────────────────────────────────

test('the browser may run revoice, with the voice options', () => {
  assert.ok(STAGES.revoice);
  for (const o of ['provider', 'voice', 'rate', 'save', 'all']) {
    assert.ok(STAGES.revoice.opts.includes(o), `revoice should accept ${o}`);
  }
});

test('a voice that would become a flag is refused, not cleaned up', () => {
  // The documented trap: a `-`-leading value must never reach spawn's argv.
  assert.equal(typeof OPTIONS.voice('--profile'), 'string');   // a reason, not argv
  assert.deepEqual(OPTIONS.voice('af_heart'), ['--voice', 'af_heart']);
});

test('an absurdly long voice is refused', () => {
  assert.equal(typeof OPTIONS.voice('a'.repeat(300)), 'string');
});

// ── vetOption ───────────────────────────────────────────────────────────────
// /api/connect writes a provider and voice into a profile.mjs rather than into
// argv, so it needs the VALUE, not the flag pair. It vets it against this same
// table: a second hand-written copy of "which providers exist" is exactly the
// duplication doctor.mjs once shipped and rejected working profiles over.

test('vetOption returns the value a stage would have passed through', () => {
  assert.equal(vetOption('provider', 'say'), 'say');
  assert.equal(vetOption('voice', 'Samantha'), 'Samantha');
});

test('vetOption refuses what stageArgs refuses, naming the option', () => {
  // A '-'-leading value must never survive — it is a flag wearing a value's
  // clothes, and here it would be written into a file the user then runs.
  assert.throws(() => vetOption('voice', '--profile'), /voice wants a voice name/);
  assert.throws(() => vetOption('provider', 'elevenlabs'), /provider/);
  assert.throws(() => vetOption('voice', 'x'.repeat(65)), /64 characters/);
});

test('vetOption refuses an option that is not in the table at all', () => {
  assert.throws(() => vetOption('nonesuch', 'x'), /nonesuch/);
});

test('script --from-take options are vetted, and a dash-leading id list is refused', () => {
  assert.equal(vetOption('from-take', true), true);
  assert.throws(() => vetOption('from-take', 'true'));
  assert.equal(vetOption('overwrite', true), true);
  assert.equal(vetOption('overwrite-beats', '20-to-1-2,20-see-1'), '20-to-1-2,20-see-1');
  assert.equal(vetOption('overwrite-beats', 'Go-1'), 'Go-1');
  assert.throws(() => vetOption('overwrite-beats', '--profile'), /beat ids/);
  assert.throws(() => vetOption('overwrite-beats', 'a,,b'), /beat ids/);
  assert.ok(STAGES.script.opts.includes('from-take'));
  assert.ok(STAGES.script.opts.includes('overwrite-beats'));
});
