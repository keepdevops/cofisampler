/**
 * One descriptor schema, and nobody inventing keys either side of the wall.
 *
 * The collectors run inside `page.evaluate`, so nothing here can execute them —
 * that is the whole reason this file reaches for source text and for the pure
 * helpers instead. What it pins is the contract that replaced the drift:
 *
 *   core/descriptor.mjs  owns the field list
 *   the collectors       receive it and write every key
 *   core/refusals.mjs    reads only keys that are in it
 *   assertComplete       proves the trip out of the page kept them
 *
 * The failure this exists for is not a crash. A descriptor missing half its
 * keys is a valid object, the structured clone at the boundary copies it
 * happily, and the rules then read `undefined` — indistinguishable from "this
 * element does not have that attribute". Missing read as NO, no selected a
 * branch, and a lead-capture form was pressed for being called "Search homes
 * near me" while a disclosure was refused for being view-only. 1481 tests
 * passed throughout, because the rules were never wrong about what they saw.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DESCRIPTOR_ATTRS, DESCRIPTOR_KEYS, assertComplete, isComplete, describeControl,
} from './descriptor.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(HERE, f), 'utf8');

/**
 * Files that build a control descriptor inside the page.
 *
 * FOUR, not three. explore-llm.mjs has its own collector — the one whose output
 * the model chooses from — and it was missed by the first pass at this, so on a
 * site cofisample does not own every control the navigator proposed reached
 * mayOperate as `{ label, kind, tag }` and was judged by the verb list. That is
 * the polarity flip again, on the one path where a model does the proposing.
 * If you add a fifth, add it here.
 */
const COLLECTORS = ['probe.mjs', 'probe-controls.mjs', 'explore-nav.mjs', 'explore-llm.mjs'];

/** A descriptor with every key present, for the assertions below. */
const whole = () => Object.fromEntries(DESCRIPTOR_KEYS.map((k) => [k, null]));

// ── the schema is single-sourced ────────────────────────────────────────────

test('the attribute list and the key list cannot drift apart', () => {
  // Pairs, not two parallel arrays: `aria-expanded` → `ariaExpanded` is exactly
  // the mapping that gets retyped wrong once and silently disables one rule.
  for (const [attr, key] of DESCRIPTOR_ATTRS) {
    assert.ok(attr && key, 'every entry is an [attribute, key] pair');
    assert.ok(DESCRIPTOR_KEYS.includes(key), `${key} is read but never declared`);
  }
});

for (const file of COLLECTORS) {
  test(`${file} takes the field list rather than restating it`, () => {
    const src = read(file);
    assert.match(
      src, /\battrs\b/,
      `${file} does not accept the field list. It has to arrive as an argument to `
      + 'page.evaluate — a collector that names its own fields is a fourth copy of '
      + 'the schema, and the last three drifted.',
    );
    assert.match(
      src, /for \(const \[attr, key\] of/,
      `${file} does not loop over the list it was given. The body should name no `
      + 'field at all; which attributes exist is the argument.',
    );
    assert.match(
      src, /\.\.\.readControl\(/,
      `${file} builds a descriptor without the shared reader, so some of its `
      + 'controls will be missing keys that core/refusals.mjs rules on.',
    );
  });
}

// ── refusals.mjs does not invent keys ──────────────────────────────────────

test('every field the refusal rules read is in the schema', () => {
  // The coupling that matters, and the one no type checker is here to enforce.
  // A rule that reaches for `control.ariaHidden` compiles, runs, reads
  // undefined on every control forever, and reports nothing.
  // Comments stripped first. This file's own prose talks *about* `control.x`,
  // and a test that fails on documentation would teach people to stop writing
  // it — which is the opposite of what the rules in there need.
  const src = read('refusals.mjs')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const ignore = new Set([
    // Not descriptor fields: mayOperate's own plumbing and the caller's list.
    'text', 'kind', 'refuse', 'ok', 'reason', 'length', 'label', 'selector',
    'disabled', 'checked', 'node', 'side', 'options', 'value',
  ]);
  const reached = new Set();
  for (const m of src.matchAll(/\bcontrol\.([A-Za-z_$][\w$]*)/g)) reached.add(m[1]);
  for (const field of reached) {
    if (ignore.has(field)) continue;
    assert.ok(
      DESCRIPTOR_KEYS.includes(field),
      `core/refusals.mjs reads control.${field}, which no collector writes. `
      + `Add it to DESCRIPTOR_ATTRS in core/descriptor.mjs, or stop reading it — `
      + 'a field nothing writes is permanently undefined, and undefined reads as "no".',
    );
  }
});

// ── the boundary check is the type system the isolate does not have ────────

test('a descriptor missing one key is caught, and the message names it', () => {
  const short = whole();
  delete short.rel;
  short.text = 'Next page';
  assert.throws(
    () => assertComplete([short], 'collectNav()'),
    (err) => {
      assert.match(err.message, /collectNav\(\)/, 'names the collector to fix');
      assert.match(err.message, /"rel"/, 'names the dropped field');
      assert.match(err.message, /Next page/, 'names the control it came from');
      return true;
    },
  );
});

test('a complete descriptor passes and is handed straight back', () => {
  const items = [whole()];
  assert.equal(assertComplete(items, 'probe()'), items);
});

test('a null value is complete; an absent key is not', () => {
  // The distinction the whole schema exists to preserve. `null` is the element
  // saying "I do not have this"; absent is the collector saying nothing at all,
  // and only one of those should stop a tour.
  const present = whole();
  assert.equal(isComplete(present), true);
  const absent = whole();
  delete absent.ariaExpanded;
  assert.equal(isComplete(absent), false);
});

test('anything that is not an object is refused before it reaches a rule', () => {
  assert.throws(() => assertComplete(['Search'], 'collectNav()'), /instead of a control descriptor/);
  assert.throws(() => assertComplete([null], 'collectNav()'), /instead of a control descriptor/);
});

// ── the log shows the structure, not the label ─────────────────────────────

test('a refusal logs the fields that decided it', () => {
  // The run that exposed the polarity flip printed `skipped Search homes near
  // me` — the bare-label view, which is exactly the view that was wrong.
  const lead = { ...whole(), text: 'Search homes near me', tag: 'button', type: 'submit', inForm: true, formInputTypes: ['text', 'email', 'tel'] };
  const line = describeControl(lead);
  assert.match(line, /Search homes near me/);
  assert.match(line, /email/, 'the form composition is what refused it');
  assert.match(line, /inForm/);
});

test('an incomplete descriptor says so in the log', () => {
  const bare = { text: 'Neighborhood' };
  assert.match(describeControl(bare), /INCOMPLETE/);
});

test('a plain control logs short', () => {
  // Every field is optional in the OUTPUT even though none is optional in the
  // descriptor — a button with no structure should not print nine nulls.
  const plain = { ...whole(), text: 'Save', tag: 'button' };
  const line = describeControl(plain);
  assert.match(line, /"Save"/);
  assert.ok(!line.includes('null,'), `expected no null fields, got ${line}`);
  assert.ok(!line.includes('INCOMPLETE'), 'a full descriptor is not incomplete');
});
