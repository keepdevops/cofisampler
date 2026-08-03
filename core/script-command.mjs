/**
 * `herocap script` — look at the application again, and rewrite what it says.
 *
 *   herocap script [--profile .] [--writer auto] [--dry-run]
 *
 * Reads beats.json, re-probes the live app for what it says about itself, and
 * rewrites each beat's caption and narration from that evidence. Selectors,
 * actions, hold times and ordering are never touched — see core/script/apply.mjs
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
import { probeUrl } from './probe.mjs';
import { digestEvidence, evidenceIsUsable } from './evidence.mjs';
import { resolveWriter } from './script/index.mjs';
import { applyScript, beatPlan } from './script/apply.mjs';

export const BACKUP_SUFFIX = '.bak';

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
export async function composeScript(opts = {}) {
  const log = opts.log || (() => {});
  const digest = digestEvidence(opts.probe || {});

  const usable = evidenceIsUsable(digest);
  if (!usable.ok) throw new Error(`script: ${usable.reason}`);

  const writer = resolveWriter(opts.writer ?? 'auto');
  log(`▸ writer: ${writer.name}`);

  // Per-beat word budgets are how a length target reaches the DIALOGUE. Without
  // them a 30-second cut and a 2-minute cut of the same app carry identical
  // narration, and narrate.mjs is left to speed the long one up to 1.35x.
  const plan = beatPlan(opts.beats || []);
  const words = opts.budgets || null;
  if (words) for (const b of plan) if (words[b.id] != null) b.words = words[b.id];

  // A tour spans several screens, and each beat belongs to one of them. Without
  // this the writer sees only the screen it started on and stamps that screen's
  // words across the whole video — every scene captioned "Invoices" because the
  // home page's h1 said so. Keyed by chapter, which is already the screen name.
  const script = await writer.write({
    digest, digests: opts.digests || null, plan, name: opts.name, log,
  });
  const merged = applyScript(opts.beats || [], script);

  return { ...merged, writer: writer.name, digest };
}

/** What actually changed, beat by beat — the only honest summary of a rewrite. */
function reportDiff(before, after, log) {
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
 * The CLI stage.
 *
 * @param opts { profile, flags, log }
 * @returns { changed, notes, path } — path is null on a dry run
 */
export async function scriptCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { profile, flags = {} } = opts;
  if (!profile) throw new Error('script: no profile given');

  const url = flags.url || profile.spec.video.url;
  log(`▸ reading ${url}`);
  const probe = await probeUrl(url, {
    log,
    settleMs: flags.settle == null ? undefined : Math.round(Number(flags.settle) * 1000),
    storageState: profile.storageState || undefined,
  });

  const before = profile.spec.beats;
  const out = await composeScript({
    probe, beats: before, name: profile.name, writer: flags.writer, log,
  });

  if (out.changed === 0) {
    log('▸ nothing to rewrite — the evidence supported no line this run');
    for (const n of out.notes) log(`  · ${n}`);
    return { changed: 0, notes: out.notes, path: null };
  }

  log(`▸ ${out.changed} of ${before.length} beat(s) rewritten by ${out.writer}:`);
  reportDiff(before, out.beats, log);
  for (const n of out.notes) log(`  · ${n}`);

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { changed: out.changed, notes: out.notes, path: null };
  }

  // The backup is written BEFORE the rewrite, so an interrupted run leaves the
  // original recoverable rather than a half-written file and no copy of it.
  const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
  if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);

  writeFileSync(profile.beatsPath,
    `${JSON.stringify({ ...profile.spec, beats: out.beats }, null, 2)}\n`);

  log(`✓ wrote ${profile.beatsPath}  (previous kept as ${backup})`);
  log('  next:  herocap build --profile .');
  return { changed: out.changed, notes: out.notes, path: profile.beatsPath };
}
