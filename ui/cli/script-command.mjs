// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample script` — look at the application again, and rewrite what it says.
 *
 *   cofisample script [--profile .] [--writer auto] [--dry-run]
 *
 * Reads beats.json, re-probes the live app for what it says about itself, and
 * rewrites each beat's caption and narration from that evidence. Selectors,
 * actions, hold times and ordering are never touched — see compute/script/apply.mjs
 * for the whitelist that guarantees it.
 *
 * Re-probing rather than reusing the probe from `init` is the point: the app
 * has changed since then, and stale evidence writes confident sentences about
 * a screen that no longer exists.
 *
 * The previous beats.json is kept as beats.json.bak. Captions are the part of a
 * profile people hand-edit most, and overwriting an afternoon of that with one
 * generated pass would be unforgivable without an undo.
 */

import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { loadGenerated, saveGenerated, recordGenerated } from '../../compute/script/generated.mjs';
import { probeUrl } from '../../compute/explore/probe.mjs';
import { digestEvidence, evidenceIsUsable } from '../../compute/explore/evidence.mjs';
import { resolveWriter } from '../../compute/script/index.mjs';
import { applyScript, beatPlan } from '../../compute/script/apply.mjs';
import { splitAlternatives, rankBeats, rankContext } from '../../compute/script/rank.mjs';
import { keepSilent } from '../../compute/script/silence.mjs';
import { styleFor, exampleFor } from '../../compute/script/tones.mjs';
import { retryThin } from '../../compute/script/thin.mjs';
import { overBudget, spokenWords } from '../../compute/plan/word-budget.mjs';
import { llmConfigFrom, llmEngineFrom } from '../../compute/llm/config.mjs';
import {
  recallDialogue, rememberDialogue, stripEchoNarration,
} from '../../compute/writing/dialogue-memory.mjs';

export const BACKUP_SUFFIX = '.bak';

/**
 * Every beat gets the name of the screen it is on.
 *
 * planTour chapters the beat that ARRIVES at a screen and leaves the beats that
 * follow it bare, because a chapter marker is only needed once. A writer reading
 * that plan sees no screen for four beats out of five and captions them from the
 * first screen's words — the same failure per-screen digests were added to stop.
 * Carrying the last chapter forward is a default, not an override: a beat that
 * names its own chapter keeps it.
 */
export function chapterScreens(beats = []) {
  let current = null;
  return beats.map((b) => {
    if (b.chapter) { current = b.chapter; return b; }
    return current ? { ...b, chapter: current } : b;
  });
}

/** The screens this video walks, in order, each named once. */
export function flowOf(beats = []) {
  const seen = [];
  for (const b of beats) {
    if (b.chapter && seen[seen.length - 1] !== b.chapter) seen.push(b.chapter);
  }
  return seen;
}

/**
 * Word budgets and filmed effects onto plan entries. `effect: null` is kept on
 * purpose — it tells the writer the press did nothing visible, which is
 * different from a beat that was never measured (no key at all).
 */
function withTakeFacts(plan, words, effects) {
  for (const b of plan) {
    if (words && words[b.id] != null) b.words = words[b.id];
    if (effects && Object.hasOwn(effects, b.id)) b.effect = effects[b.id];
  }
  return plan;
}

/**
 * One retry for the lines that came back too long — never a loop.
 *
 * Re-asking the writer is cheap; re-probing the app is not, and rewriting every
 * beat to fix two would throw away lines that were fine. So only the offenders
 * are re-asked, once, and the better of the two answers is kept per beat: a
 * second pass that comes back longer still is a worse answer, not a failure, and
 * failing the run over it would lose a script that is merely imperfect.
 */
async function retryTight(writer, beats, room, ctx, extra = {}) {
  const tight = overBudget(beats, room);
  if (tight.length === 0) return { beats, notes: [], changed: 0 };

  const plan = withTakeFacts(beatPlan(tight), room, extra.effects);

  let second;
  try {
    second = await writer.write({ ...ctx, plan, retry: true });
  } catch (err) {
    // A failed second pass leaves the first one standing. The script is over
    // budget, which narrate.mjs can speed up; no script at all it cannot.
    return { beats, notes: [`retry for ${tight.length} long line(s) failed: ${err.message}`], changed: 0 };
  }

  const redone = applyScript(beats, second, extra.applyOptions).beats;
  const byId = new Map(redone.map((b) => [b.id, b]));
  let changed = 0;
  const notes = [];
  const out = beats.map((b) => {
    if (!tight.some((t) => t.id === b.id)) return b;
    const next = byId.get(b.id);
    const was = spokenWords(b) ?? Infinity;
    const now = spokenWords(next) ?? Infinity;
    if (now >= was) {
      notes.push(`${b.id}: the shorter rewrite was no shorter — kept the first line`);
      return b;
    }
    changed += 1;
    if (now > (room[b.id] ?? Infinity)) {
      notes.push(`${b.id}: still ${now} words over a budget of ${room[b.id]} — kept the shorter of the two`);
    }
    return next;
  });
  return { beats: out, notes, changed };
}

/**
 * Probe → digest → writer → merged beats. No file I/O, so `init` can reuse the
 * probe it already paid for instead of opening the app a second time.
 *
 * @param opts { probe, beats, name, writer, log }
 * @returns { beats, notes, changed, writer } — beats is a new array
 * @throws if the page yielded too little to write from. Refusing is the honest
 *         outcome: generic captions are poor, but confident captions about an
 *         app nobody managed to look at are worse.
 */
function leftoverAfter(before, after) {
  const now = new Map(after.map((b) => [b.id, b]));
  return before.filter((b) => {
    const n = now.get(b.id);
    if (!n) return false;
    return b.caption === n.caption
      && b.narration === n.narration
      && b.chapter === n.chapter
      && b.text === n.text;
  }).map((b) => b.id);
}

export async function composeScript(opts = {}) {
  const log = opts.log || (() => {});
  const digest = opts.digest || digestEvidence(opts.probe || {});

  const usable = evidenceIsUsable(digest);
  if (!usable.ok) throw new Error(`script: ${usable.reason}`);

  const llm = opts.llm || {};
  const writer = resolveWriter(opts.writer ?? 'auto', { llm });
  log(`▸ writer: ${writer.name}`);
  // The offline writer has no voice to change. Without this, every --tone
  // wrote the identical script and the tones looked broken; a run asked for a
  // pitch must not quietly write in none.
  if (writer.name === 'heuristic' && opts.tone) {
    throw new Error(`script: --tone ${opts.tone} needs a model, and the writer here is heuristic, `
      + 'which writes the same lines under every tone — pass --writer cloud with '
      + 'COFISAMPLE_LLM_URL (or --llm-url) or an API key set');
  }
  if (writer.name === 'heuristic' && opts.style) {
    log('  · narration.style is not used by the heuristic writer — pass --writer cloud to write in it');
  }

  // Per-beat word budgets are how a length target reaches the DIALOGUE. Without
  // them a 30-second cut and a 2-minute cut of the same app carry identical
  // narration, and narrate.mjs is left to speed the long one up to 1.35x.
  const beats = chapterScreens(opts.beats || []);
  const words = opts.budgets || null;
  const plan = withTakeFacts(beatPlan(beats), words, opts.effects);

  // The screen sequence the tour walked, so the writer can carry one story
  // across it instead of writing each beat as if it were the only one.
  const flow = opts.flow?.length ? opts.flow : flowOf(beats);

  // A tour spans several screens, and each beat belongs to one of them. Without
  // this the writer sees only the screen it started on and stamps that screen's
  // words across the whole video — every scene captioned "Invoices" because the
  // home page's h1 said so. Keyed by chapter, which is already the screen name.
  // Mid/long-term dialogue memory for this profile. Absence of a store is fine
  // (empty pack). Corrupt phrases/claims throw from loadLearned — fail loudly.
  const learnedName = opts.profileName || null;
  const learnedOpts = opts.learnedDir ? { dir: opts.learnedDir } : {};
  const pack = learnedName
    // memoryRun: the take this script is written from, whose own lines must
    // not be avoided (see recallDialogue). Absent for a fresh probe.
    ? recallDialogue(learnedName, { ...learnedOpts, exceptRun: opts.memoryRun })
    : { avoid: opts.avoid || [], claims: opts.claims || [], stockBan: opts.stockBan || [] };

  const ctx = {
    digest,
    digests: opts.digests || null,
    name: opts.name,
    flow,
    // Prose from the app's own Help page, when one was read. Passed to whichever
    // writer is resolved rather than to the cloud one only: the offline writer is
    // the default, and it is the one whose lines are thinnest without it.
    appHelp: opts.appHelp || null,
    // The profile's narration.style. Read by the cloud writer; the offline one
    // has no voice to change and ignores it.
    style: opts.style || null,
    // A named pitch's example line, to copy the shape of (compute/script/tones.mjs).
    example: exampleFor(opts.style),
    avoid: pack.avoid,
    claims: pack.claims,
    stockBan: pack.stockBan,
    log,
    llm,
    engine: opts.engine,
  };
  // editOnly: the writing team's editor. The given lines ARE the draft; only
  // the repair stages below run — tighten what is over budget, fill what is
  // thin, rank, strip echoes. A second full draft would be a writer's job.
  const written = opts.editOnly ? { lines: [] } : await writer.write({ ...ctx, plan });
  // Candidates leave before the whitelist and are checked by its own rules.
  const split = splitAlternatives(written, beats, opts.applyOptions);
  const merged = applyScript(beats, split.script, opts.applyOptions);

  // AFTER writing, not instead of it: the pipeline order stays
  // explore → plan → fit → write, and this is a repair inside the writing step.
  const tightened = words
    ? await retryTight(writer, merged.beats, words, ctx, { effects: opts.effects, applyOptions: opts.applyOptions })
    : { beats: merged.beats, notes: [], changed: 0 };
  // And the mirror: under a pitch, re-ask for lines that left their room empty.
  const thickened = words
    ? await retryThin(writer, tightened.beats, words, ctx, {
      planFor: (list) => withTakeFacts(beatPlan(list), words, opts.effects),
      applyOptions: opts.applyOptions,
    })
    : { beats: tightened.beats, notes: [], changed: 0 };
  const repaired = {
    beats: thickened.beats,
    notes: [...tightened.notes, ...thickened.notes],
    changed: tightened.changed + thickened.changed,
  };
  const leftoverRe = /\d+ beat\(s\) left as they were:/;
  for (const n of merged.notes.filter((n) => !leftoverRe.test(n))) log(`  · ${n}`);
  for (const n of repaired.notes) log(`  · ${n}`);

  // Choose, per field, between the existing line, the writer's primary and its
  // alternatives (compute/script/rank.mjs). Before the echo pass, which stays the
  // final guard; hand-edit protection still runs after composeScript returns.
  const ranked = rankBeats(beats, repaired.beats, split.alternatives, (b) => rankContext(b, {
    words, effects: opts.effects, digests: opts.digests, digest, plan, stockBan: pack.stockBan,
    example: exampleFor(opts.style),
    pitch: !!opts.style,
  }));
  for (const n of [...split.notes, ...ranked.notes]) log(`  · ${n}`);

  // Short-term anti-echo across the finished plan (heuristic already does this
  // inside its pass; cloud relies on the prompt — strip catches both).
  const echoFree = stripEchoNarration(ranked.beats);
  for (const n of echoFree.notes) log(`  · ${n}`);

  // Last: ranking and the echo strip can both change narration, and a beat
  // that was silent must come out silent (compute/script/silence.mjs).
  const silenced = keepSilent(beats, echoFree.beats, { overwrite: !!opts.overwrite });
  // Memory records what was SAID; a line on a beat kept silent never plays.
  const unsaid = new Set(silenced.kept);
  const stripped = {
    ...echoFree,
    beats: silenced.beats,
    lines: (echoFree.lines || []).filter((l) => !(l.kind === 'narration' && unsaid.has(l.beatId))),
  };
  if (silenced.kept.length) {
    const msg = `kept silent: ${silenced.kept.join(', ')} — narration: false is a decision; `
      + 'delete it, or pass --overwrite, to let the writer voice them';
    log(`  · ${msg}`);
    echoFree.notes.push(msg);
  }

  // applyScript's leftover list is what the writer skipped. Echo strip can
  // still drop a narration on those beats, so the honest list is against the
  // finished lines (or reportDiff lies next to the note).
  const notes = [...merged.notes, ...repaired.notes, ...split.notes, ...ranked.notes, ...stripped.notes]
    .filter((n) => !leftoverRe.test(n));
  const leftover = leftoverAfter(beats, stripped.beats);
  if (leftover.length) {
    const msg = `${leftover.length} beat(s) left as they were: ${leftover.join(', ')}`;
    log(`  · ${msg}`);
    notes.push(msg);
  }

  return {
    beats: stripped.beats,
    notes,
    changed: countChanged(beats, stripped.beats),
    writer: writer.name,
    digest,
    flow,
    dialogueLines: stripped.lines,
    pack,
  };
}

/**
 * Beats whose written fields differ, counted on the FINAL lines. Counting what
 * the writer produced overstated it: ranking can keep the existing line, and a
 * no-op run then reported a rewrite and replaced beats.json.bak with itself.
 */
function countChanged(before, after) {
  const was = new Map(before.map((b) => [b.id, b]));
  return after.filter((b) => ['caption', 'narration', 'chapter', 'text'].some((k) => was.get(b.id)?.[k] !== b[k])).length;
}

/** What actually changed, beat by beat — the only honest summary of a rewrite. */
export function reportDiff(before, after, log) {
  for (const [i, was] of before.entries()) {
    const now = after[i];
    if (was.caption !== now.caption) {
      log(`  ${String(now.id).padEnd(12)} caption  "${was.caption ?? ''}"`);
      log(`  ${' '.repeat(12)}       →  "${now.caption ?? ''}"`);
    }
    if (was.narration !== now.narration) {
      const show = (v) => (v === false ? '(silent)' : (v == null ? '(the caption)' : `"${v}"`));
      log(`  ${String(now.id).padEnd(12)} spoken   ${show(was.narration)}`);
      log(`  ${' '.repeat(12)}       →  ${show(now.narration)}`);
    }
    if (was.text !== now.text && now.action === 'type') {
      log(`  ${String(now.id).padEnd(12)} types    "${was.text ?? ''}" → "${now.text ?? ''}"`);
    }
  }
}

/**
 * Write beats.json with its .bak, then record which lines a writer produced.
 * Backup first, so an interrupted run leaves the original recoverable rather
 * than a half-written file and no copy of it.
 * @returns the backup path
 */
export function saveBeats(profile, before, after) {
  // Load first: a corrupt sidecar must refuse BEFORE the dialogue is overwritten.
  const prev = loadGenerated(profile.dir) || {};
  const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
  if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);
  writeFileSync(profile.beatsPath,
    `${JSON.stringify({ ...profile.spec, beats: after }, null, 2)}\n`);
  saveGenerated(profile.dir, recordGenerated(prev, before, after));
  return backup;
}

/**
 * The CLI stage.
 *
 * @param opts { profile, flags, log }
 * @returns { changed, notes, path } — path is null on a dry run
 */
export async function scriptCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { profile, flags = {} } = opts;
  if (!profile) throw new Error('script: no profile given');
  // The pitch, resolved before any work: a mistyped --tone costs nothing.
  const style = styleFor(profile.narration, flags.tone);

  // From the take: no browser, no re-probe — the evidence is what was filmed.
  if (flags['from-take']) {
    const { scriptFromTake } = await import('../../compute/script/from-take.mjs');
    return scriptFromTake({ profile, flags, log });
  }

  const url = flags.url || profile.spec.video.url;
  log(`▸ reading ${url}`);
  const probe = await probeUrl(url, {
    log,
    settleMs: flags.settle == null ? undefined : Math.round(Number(flags.settle) * 1000),
    storageState: profile.storageState || undefined,
  });

  const before = profile.spec.beats;
  const learnedDir = flags['learned-dir'] || undefined;
  const out = await composeScript({
    probe, beats: before, name: profile.name, writer: flags.writer, log,
    llm: llmConfigFrom(flags),
    engine: llmEngineFrom(flags),
    profileName: profile.name,
    learnedDir,
    style,
    tone: flags.tone,
  });

  if (out.changed === 0) {
    log('▸ nothing to rewrite — the evidence supported no line this run');
    return { changed: 0, notes: out.notes, path: null };
  }

  log(`▸ ${out.changed} of ${before.length} beat(s) rewritten by ${out.writer}:`);
  reportDiff(before, out.beats, log);

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { changed: out.changed, notes: out.notes, path: null };
  }

  const backup = saveBeats(profile, before, out.beats);

  // Mid-term memory only after a successful beats write — never on dry-run.
  // I/O / corrupt store / bad name throw; do not swallow.
  rememberDialogue(profile.name, out.dialogueLines || [], {
    dir: learnedDir,
    digest: out.digest,
  });

  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);
  log('  next:  cofisample build --profile .');
  return { changed: out.changed, notes: out.notes, path: profile.beatsPath };
}
