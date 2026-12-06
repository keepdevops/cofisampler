// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample voiceover` — incremental narration with dialogue memory.
 *
 * Walks an existing cut beat-by-beat (timeline if it matches beats.json, else
 * beats alone), drafts lines through the same writers as `script`, enforces
 * short-term echoes / mid-long pack, optionally saves narrations back.
 *
 *   cofisample voiceover --profile P [--writer auto] [--dry-run] [--speak] [--save]
 *
 * Spec: docs/superpowers/specs/2026-09-10-dialogue-memory-rag-design.md
 */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probeUrl } from '../../compute/explore/probe.mjs';
import { digestEvidence, evidenceIsUsable } from '../../compute/explore/evidence.mjs';
import { resolveWriter } from '../../compute/script/index.mjs';
import { applyScript, beatPlan } from '../../compute/script/apply.mjs';
import { llmConfigFrom, llmEngineFrom } from '../../compute/llm/config.mjs';
import {
  recallDialogue, rememberDialogue, createWorkingSet, noteLine,
  echoes, contradict,
} from '../../compute/writing/dialogue-memory.mjs';
import { chapterScreens, BACKUP_SUFFIX } from './script-command.mjs';

/**
 * Fail loudly when work/timeline.json exists but its beat ids disagree with
 * beats.json — same staleness class as app-summary / narrate.
 *
 * @throws Error naming the fix
 * @returns timeline | null when no timeline file
 */
export function loadMatchingTimeline(profileDir, beats) {
  const path = join(profileDir, 'work', 'timeline.json');
  if (!existsSync(path)) return null;

  let timeline;
  try {
    timeline = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(
      `voiceover: ${path} is not valid JSON — ${err.message}. Fix or delete work/ and re-capture.`);
  }

  const ids = (beats || []).map((b) => b.id).join(',');
  const recordedIds = (timeline?.beats || []).map((b) => b.id).join(',');
  if (!recordedIds) {
    throw new Error(
      `voiceover: ${path} has no beats. Re-capture, or delete work/timeline.json to voiceover from beats.json alone.`);
  }
  if (recordedIds !== ids) {
    throw new Error(
      `voiceover: work/timeline.json beat ids do not match beats.json.\n` +
      `  timeline: ${recordedIds}\n` +
      `  beats:    ${ids}\n` +
      `Fix: re-capture, or shed the cut (\`cofisample\` shed / delete work/) and voiceover from beats.json alone.`);
  }
  return timeline;
}

/** Word budget from a timeline beat's on-screen span (~2.5 words/sec). */
function wordsFromTimelineBeat(tb) {
  const start = Number(tb?.start);
  const end = Number(tb?.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return Math.max(4, Math.floor((end - start) * 2.5));
}

/**
 * @param opts { profile, flags, log, probe? }
 */
export async function voiceoverCommand(opts = {}) {
  const log = opts.log || ((m) => process.stdout.write(`${m}\n`));
  const { profile, flags = {} } = opts;
  if (!profile) throw new Error('voiceover: no profile given');

  const learnedDir = flags['learned-dir'] || undefined;
  const learnedOpts = learnedDir ? { dir: learnedDir } : {};
  const beats = chapterScreens(profile.spec.beats || []);
  if (!beats.length) {
    throw new Error(`voiceover: ${profile.beatsPath} has no beats — connect or tour the app first.`);
  }

  const timeline = loadMatchingTimeline(profile.dir, beats);
  const byId = new Map((timeline?.beats || []).map((b) => [b.id, b]));

  const pack = recallDialogue(profile.name, learnedOpts);
  const ws = createWorkingSet();

  let digest = opts.digest || null;
  if (!digest) {
    const url = flags.url || profile.spec.video?.url;
    if (!url) {
      throw new Error('voiceover: no video.url on the profile and no --url — cannot probe for evidence.');
    }
    log(`▸ reading ${url}`);
    const probe = opts.probe || await probeUrl(url, {
      log,
      settleMs: flags.settle == null ? undefined : Math.round(Number(flags.settle) * 1000),
      storageState: profile.storageState || undefined,
    });
    digest = digestEvidence(probe);
    const usable = evidenceIsUsable(digest);
    if (!usable.ok) throw new Error(`voiceover: ${usable.reason}`);
  }

  const writer = resolveWriter(flags.writer ?? 'auto', { llm: llmConfigFrom(flags) });
  log(`▸ writer: ${writer.name}${timeline ? ' (timeline matched)' : ' (beats.json only)'}`);

  const accepted = [];
  const notes = [];

  for (const beat of beats) {
    const planBeat = beatPlan([beat])[0];
    const tb = byId.get(beat.id);
    const words = wordsFromTimelineBeat(tb);
    if (words != null) planBeat.words = words;

    const ctx = {
      digest,
      name: profile.name,
      flow: [beat.chapter].filter(Boolean),
      avoid: pack.avoid,
      claims: pack.claims,
      stockBan: pack.stockBan,
      recent: ws.lines.slice(-6),
      log: () => {},
      llm: llmConfigFrom(flags),
      engine: llmEngineFrom(flags),
    };

    let script = await writer.write({ ...ctx, plan: [planBeat] });
    let line = script.lines?.[0] || {};
    let narration = typeof line.narration === 'string' ? line.narration : '';

    if (narration && (echoes(ws, narration) || contradict(ws, narration, pack))) {
      script = await writer.write({ ...ctx, plan: [planBeat], retry: true });
      line = script.lines?.[0] || {};
      narration = typeof line.narration === 'string' ? line.narration : '';
      if (narration && (echoes(ws, narration) || contradict(ws, narration, pack))) {
        narration = '';
        line = { ...line, narration: false };
        notes.push(`${beat.id}: still echoed or contradicted after rewrite — silenced`);
      }
    }

    if (narration) {
      noteLine(ws, {
        text: narration, kind: 'narration', beatId: beat.id, screen: beat.chapter,
      });
    }
    if (typeof line.caption === 'string' && line.caption.trim()) {
      noteLine(ws, {
        text: line.caption, kind: 'caption', beatId: beat.id, screen: beat.chapter,
      });
    }

    accepted.push({
      id: beat.id,
      caption: line.caption,
      narration: narration ? narration : false,
      chapter: line.chapter,
    });
    log(`  ${String(beat.id).padEnd(12)} ${narration ? `"${narration}"` : '(silent)'}`);
  }

  // --speak does not call compute/tts/. narrate is the synthesis seam; a second
  // path here would need a voice/model and break the npm-test-offline rule.
  if (flags.speak) {
    log('▸ --speak: preview TTS is via narrate after --save (lines printed above)');
  }

  if (flags['dry-run']) {
    log('▸ --dry-run: nothing written');
    return { lines: accepted, notes, path: null, remembered: false };
  }

  rememberDialogue(profile.name, ws.lines, { ...learnedOpts, digest });

  let path = null;
  if (flags.save) {
    const merged = applyScript(beats, { lines: accepted });
    const backup = `${profile.beatsPath}${BACKUP_SUFFIX}`;
    if (existsSync(profile.beatsPath)) copyFileSync(profile.beatsPath, backup);
    writeFileSync(profile.beatsPath,
      `${JSON.stringify({ ...profile.spec, beats: merged.beats }, null, 2)}\n`);
    path = profile.beatsPath;
    log(`✓ wrote ${path}  (previous kept as ${backup})`);
  } else {
    log('▸ dialogue remembered; beats.json unchanged (pass --save to apply narrations)');
  }

  return { lines: accepted, notes, path, remembered: true, beats: accepted };
}
