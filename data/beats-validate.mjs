// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Check a beats.json against data/beats-schema.mjs.
 *
 * Pure — plain objects in, two lists of strings out — so every rule is testable
 * with no browser, no app and no key, like `refusals.mjs` and `fit.mjs`.
 *
 * ── Problems refuse; warnings inform ──────────────────────────────────────
 *
 * A **problem** is something that can only ever fail: a beat with no id, an
 * action nothing implements, a required field that is absent, a `timeout`
 * written in the wrong unit. `doctor` refuses on these, which is the whole
 * point of running it — catching a typo in a second rather than 40s into a
 * recording.
 *
 * A **warning** is something that will run and quietly do the wrong thing: a
 * `hilight` that films no highlight, a `verify` no driver on this path reads, a
 * `needs` naming a beat that no longer exists. These are reported and never
 * refused, because each of them has a legitimate shape:
 *
 *   - a profile's own action (resolveActions) may read any field it likes
 *   - a beats file may be edited for one driver and run under another
 *   - `fit.mjs:101` deliberately ignores an unknown `needs` referent
 *
 * Refusing them would break working profiles to catch a typo, which is the
 * wrong trade for a tool whose failure mode is "the video is subtly wrong".
 */

import {
  ACTIONS, COMMON, MAX_SECONDS, PACING, VIDEO, fieldsFor, isKnownAction, isProseKey,
} from './beats-schema.mjs';

const KNOWN_ACTIONS = Object.keys(ACTIONS).sort();

/** Levenshtein, capped — only ever run against the field list of one action. */
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j] + 1, row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = row;
  }
  return prev[b.length];
}

/** The field an unknown key was probably meant to be, or null. */
function didYouMean(key, fields) {
  const lower = key.toLowerCase();
  let best = null;
  let score = 3;                       // never guess past a 2-character slip
  for (const name of Object.keys(fields)) {
    const d = distance(lower, name.toLowerCase());
    if (d < score) { score = d; best = name; }
  }
  return best;
}

/** Does a value match a descriptor's `type`? Unions are `a|b`. */
function typeOk(value, type) {
  return String(type).split('|').some((t) => {
    switch (t) {
      case 'string': return typeof value === 'string';
      case 'selector': return typeof value === 'string' && value.trim() !== '';
      case 'number': return typeof value === 'number' && Number.isFinite(value);
      case 'boolean': return typeof value === 'boolean';
      case 'array': return Array.isArray(value);
      default: return false;
    }
  });
}

/** The alternatives a `required` list allows, as prose. */
const eitherOf = (list) => list.map((f) => `"${f}"`).join(' or ');

/**
 * @param spec   the parsed beats.json
 * @param opts { driver: 'browser'|'native'|null, actions: string[] }
 *   `driver` is the driver KIND this file will run under; null skips the
 *   driver-specific checks rather than guessing. `actions` is the resolved
 *   action set including a profile's own, so a custom action is not "unknown".
 * @returns { problems: string[], warnings: string[] }
 */
export function validateBeats(spec, opts = {}) {
  const problems = [];
  const warnings = [];
  const driver = opts.driver ?? null;
  const custom = new Set(opts.actions || []);

  checkBlock(spec?.video, VIDEO, 'video', { problems, warnings });
  checkBlock(spec?.pacing, PACING, 'pacing', { problems, warnings });

  const beats = spec?.beats;
  if (!Array.isArray(beats)) {
    problems.push('beats.json: "beats" must be an array');
    return { problems, warnings };
  }

  const ids = new Set();
  for (const [i, beat] of beats.entries()) {
    const where = beat?.id ? `beat "${beat.id}"` : `beats[${i}]`;

    if (!beat || typeof beat !== 'object' || Array.isArray(beat)) {
      problems.push(`beats[${i}]: every beat must be an object`);
      continue;
    }
    if (typeof beat.id !== 'string' || beat.id.trim() === '') {
      problems.push(`beats[${i}]: missing "id" — needs/excludes and --only refer to a beat by it`);
    } else if (ids.has(beat.id)) {
      problems.push(`beats[${i}]: duplicate id "${beat.id}" — --only and needs cannot tell them apart`);
    } else {
      ids.add(beat.id);
    }
    if (typeof beat.action !== 'string' || beat.action.trim() === '') {
      problems.push(`${where}: missing "action"`);
      continue;
    }

    if (!isKnownAction(beat.action)) {
      // Custom actions are the profile system's escape hatch, not an error —
      // but an action nothing implements can only ever fail, so it is refused.
      if (!custom.has(beat.action)) {
        problems.push(
          `${where}: unknown action "${beat.action}". Built-in actions: ${KNOWN_ACTIONS.join(', ')}`
          + '. A profile may add its own in profile.mjs `actions`.');
      }
      continue;                        // its fields are its own business
    }

    checkFields(beat, where, { problems, warnings, driver });
    checkLinks(beat, where, ids, beats, warnings, problems);
  }

  return { problems, warnings };
}

/** Spec-level `video{}` / `pacing{}` — same unknown-key warning as a beat. */
function checkBlock(block, fields, where, out) {
  if (block === undefined || block === null) return;
  if (typeof block !== 'object' || Array.isArray(block)) {
    out.problems.push(`beats.json: "${where}" must be an object`);
    return;
  }
  for (const [key, value] of Object.entries(block)) {
    if (isProseKey(key) || value === undefined) continue;
    const spec = fields[key];
    if (!spec) {
      const guess = didYouMean(key, fields);
      out.warnings.push(
        `${where}: "${key}" is not a field overlay/capture read, so it does nothing`
        + `${guess ? ` — did you mean "${guess}"?` : ''}`);
      continue;
    }
    if (!typeOk(value, spec.type)) {
      out.problems.push(
        `${where}: "${key}" must be ${spec.type.replace(/\|/g, ' or ')}, got ${JSON.stringify(value)}`);
      continue;
    }
    if (spec.unit === 'seconds' && value > MAX_SECONDS) {
      out.problems.push(
        `${where}: "${key}" is ${value}, and this field is in SECONDS — that looks like `
        + `milliseconds. Write ${Math.round(value / 1000)} for ${Math.round(value / 1000)}s.`);
    }
  }
}

/** Required, typed, in the right unit, and read by something. */
function checkFields(beat, where, out) {
  const fields = fieldsFor(beat.action);

  for (const [name, spec] of Object.entries(fields)) {
    // validateBeats owns id and action: it needs them before it can even name
    // the beat in a message, and reporting them twice reads as two faults.
    if (name === 'id' || name === 'action') continue;
    const req = spec.required;
    if (req && !Array.isArray(req)) {
      if (beat[name] === undefined) {
        out.problems.push(`${where}: action "${beat.action}" requires "${name}" — ${spec.note}`);
      }
    } else if (Array.isArray(req) && req.every((alt) => beat[alt] === undefined)) {
      out.problems.push(
        `${where}: action "${beat.action}" requires ${eitherOf(req)} — ${spec.note}`);
    }
  }

  for (const [key, value] of Object.entries(beat)) {
    if (isProseKey(key) || value === undefined) continue;
    const spec = fields[key];

    if (!spec) {
      const guess = didYouMean(key, fields);
      out.warnings.push(
        `${where}: "${key}" is not a field any action reads, so it does nothing`
        + `${guess ? ` — did you mean "${guess}"?` : ''}`);
      continue;
    }
    if (!typeOk(value, spec.type)) {
      out.problems.push(
        `${where}: "${key}" must be ${spec.type.replace(/\|/g, ' or ')}, got ${JSON.stringify(value)}`);
      continue;
    }
    if (spec.unit === 'seconds' && value > MAX_SECONDS) {
      // The bug this whole table was written for: `timeout` was milliseconds in
      // compute/actions/builtin.mjs and seconds everywhere else, under one name.
      out.problems.push(
        `${where}: "${key}" is ${value}, and this field is in SECONDS — that looks like `
        + `milliseconds. Write ${Math.round(value / 1000)} for ${Math.round(value / 1000)}s.`);
    }
    if (spec.drivers && out.driver && !spec.drivers.includes(out.driver)) {
      out.warnings.push(
        `${where}: "${key}" is only read by the ${spec.drivers.join('/')} driver`
        + `, and this profile runs on ${out.driver} — it has no effect here`);
    }
  }
}

/** `needs` and `excludes` point at beats that have to exist. */
function checkLinks(beat, where, ids, beats, warnings, problems) {
  for (const key of ['needs', 'excludes']) {
    const other = beat[key];
    if (typeof other !== 'string' || other === '') continue;
    if (other === beat.id) {
      problems.push(`${where}: "${key}" names itself`);
      continue;
    }
    // Checked against the whole file, not `ids`, because a beat may legitimately
    // name one declared after it — fit.mjs resolves the graph, not the order.
    if (!beats.some((b) => b?.id === other)) {
      warnings.push(
        `${where}: "${key}" names "${other}", which no beat declares. `
        + `fit.mjs ignores an unknown referent, so this beat is no longer ${key === 'needs' ? 'protected' : 'excluded'}.`);
    }
  }
}

export { COMMON, ACTIONS, VIDEO, PACING };
