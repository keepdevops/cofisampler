// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
// compute/script/from-take.mjs
// @ts-check
/**
 * `cofisample script --from-take` — rewrite the dialogue from what was filmed.
 *
 *   cofisample capture --profile .
 *   cofisample script  --profile . --from-take --dry-run   # read the diff first
 *   cofisample script  --profile . --from-take
 *   cofisample overlay / narrate / render                  # no re-capture
 *
 * Explicit and never part of `build`: it rewrites beats.json, and a build that
 * edited a profile's source would be a surprise of the worst kind. Lines a
 * person edited are kept (compute/script/generated.mjs); typed text is never
 * touched, because it was already typed on camera.
 */
import { styleFor } from './tones.mjs';
import { takeBudgets } from '../plan/word-budget.mjs';
import { llmConfigFrom, llmEngineFrom } from '../llm/config.mjs';
import { rememberDialogue } from '../writing/dialogue-memory.mjs';
import { capabilitiesFromTake, rememberCapabilities } from '../../data/capability.mjs';
import { composeScript, reportDiff, saveBeats } from '../../ui/cli/script-command.mjs';
import { syncTimelineDialogue } from '../writing/timeline-dialogue.mjs';
import {
  loadTake, digestsByChapter, planEffects, inertPresses, failedIds, keepFailed, silentAhead,
} from './take.mjs';
import { loadGenerated, keepHandEdits, GENERATED_FILE } from './generated.mjs';

export function parseBeatIds(value, beats) {
  if (value == null || value === '') return [];
  const ids = String(value).split(',').map((x) => x.trim()).filter(Boolean);
  const valid = beats.map((b) => b.id);
  const unknown = ids.filter((id) => !valid.includes(id));
  if (unknown.length) {
    throw new Error(`--overwrite-beats: ${unknown.join(', ')} is not a beat — valid: ${valid.join(', ')}`);
  }
  return ids;
}

export async function scriptFromTake(opts = {}) {
  const { profile, flags = {} } = opts;
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const compose = opts.compose || composeScript;
  const before = profile.spec.beats;
  const learnedDir = opts.learnedDir || flags['learned-dir'] || undefined;

  // Every refusal before any work: a bad id or a stale take must cost nothing.
  const style = styleFor(profile.narration, flags.tone);
  const overwriteBeats = parseBeatIds(flags['overwrite-beats'], before);
  const generated = loadGenerated(profile.dir);
  const { effects, timeline } = loadTake(profile.work, before);

  // Failures first, and once: a beat that failed is not "a press that changed
  // nothing", and its dialogue stays as it was (see keepFailed in take.mjs).
  const failed = failedIds(timeline);
  if (failed.size) {
    log(`  ⚠ ${failed.size} beat(s) failed in the take — their dialogue is left as it was; `
      + `re-capture to rewrite them: ${[...failed].join(', ')}`);
  }
  for (const b of inertPresses(before, effects, failed)) {
    log(`  ⚠ ${b.id}: "${b.label || b.text || b.action}" changed nothing cofisample could read on the page — check the take`);
  }
  if (!generated && !flags.overwrite && !overwriteBeats.length) {
    log(`  · no ${GENERATED_FILE} — every existing line is treated as hand-edited; `
      + 'pass --overwrite (or --overwrite-beats IDS) to let the writer replace them');
  }

  const out = await compose({
    // Already a digest: the first read capture made, before anything was pressed.
    digest: effects.home,
    digests: digestsByChapter(before, effects),
    effects: planEffects(before, effects, failed),
    // Lent: a press may speak over the silent beats after it, as narrate lets it.
    budgets: takeBudgets(timeline, 170, { silent: silentAhead(before, planEffects(before, effects, failed)) }),
    applyOptions: { fromTake: true },
    beats: before,
    name: profile.name,
    writer: flags.writer,
    log,
    llm: llmConfigFrom(flags),
    engine: llmEngineFrom(flags),
    profileName: profile.name,
    learnedDir,
    memoryRun: effects.run,
    style,
    tone: flags.tone,
    overwrite: !!flags.overwrite,
  });

  const guarded = keepHandEdits(before, out.beats, generated, {
    overwrite: !!flags.overwrite, overwriteBeats,
  });
  for (const k of guarded.kept) log(`  · kept ${k} (hand-edited)`);
  guarded.beats = keepFailed(before, guarded.beats, failed);
  const changed = guarded.beats.filter((b, i) => JSON.stringify(b) !== JSON.stringify(before[i])).length;

  if (changed === 0) {
    log('▸ nothing rewritten from the take');
    return { changed: 0, kept: guarded.kept, notes: out.notes, path: null };
  }
  log(`▸ ${changed} of ${before.length} beat(s) rewritten from the take by ${out.writer}:`);
  reportDiff(before, guarded.beats, log);

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { changed, kept: guarded.kept, notes: out.notes, path: null };
  }

  const backup = saveBeats(profile, before, guarded.beats);
  // overlay and narrate never read beats.json — they burn and speak the copy
  // capture froze into the timeline. Without this the promised "no re-capture"
  // renders the OLD dialogue and nothing says so. Thrown, not logged: a stale
  // timeline is exactly the silent mismatch the work/ guards exist to refuse.
  try {
    syncTimelineDialogue(profile.work, guarded.beats);
  } catch (err) {
    throw new Error(`script --from-take: ${profile.beatsPath} was written, but the take was not `
      + `updated (${err.message}) — overlay and narrate would render the old dialogue; `
      + 're-run capture, or fix the error and re-run script --from-take');
  }
  // Only the lines that survived — a kept hand edit is not something the writer said.
  const said = new Set(guarded.beats.flatMap((b) => [b.caption, b.narration]).filter((x) => typeof x === 'string'));
  rememberDialogue(profile.name, (out.dialogueLines || []).filter((l) => said.has(l.text)), {
    // Under the take's run id, so a re-run of this take recalls them as its own.
    dir: learnedDir, digest: out.digest, runId: effects.run,
  });
  // Logged, not thrown, as learned-cycle.mjs remember() does: beats.json is
  // already written, and a store that cannot take a record must not turn a
  // finished rewrite into a failed command. Injectable only so that is testable.
  const rememberCaps = opts.rememberCapabilities || rememberCapabilities;
  try {
    rememberCaps(profile.name, capabilitiesFromTake(before, effects), learnedDir ? { dir: learnedDir } : {});
  } catch (err) {
    log(`  ⚠ could not remember capabilities in the learned store: ${err.message}`);
  }
  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);
  log('  next:  cofisample overlay && cofisample narrate && cofisample render   (no re-capture)');
  return { changed, kept: guarded.kept, notes: out.notes, path: profile.beatsPath };
}
