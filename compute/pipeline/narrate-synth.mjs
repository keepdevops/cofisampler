// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The one place narrate touches an engine's synthesis call, kept apart from
 * `narrate.mjs` because it is the only part of that module that knows about
 * per-engine batching rather than about cues, fitting or the cache.
 *
 * Grouped by provider because a provider that exposes synthesizeBatch pays
 * some large fixed cost per process — Kokoro builds a ~300MB ONNX graph — and
 * a cast of three Kokoro voices must still cost one process, not three.
 * `local.mjs`'s batch already takes a per-job voice; say and cloud are per
 * line anyway.
 */

/**
 * Synthesise the missing clips, one pass per ENGINE.
 *
 * @param providers Map<string, provider module>  resolved by the caller
 * @param jobs [{ cue, speaker, rawPath }]
 */
export async function synthesizeAll(providers, jobs, opts) {
  const byProvider = new Map();
  for (const j of jobs) {
    // Always a real name: `planned` resolves every speaker's provider against
    // the run's before a job is built, so there is no empty bucket to guard.
    if (!byProvider.has(j.speaker.provider)) byProvider.set(j.speaker.provider, []);
    byProvider.get(j.speaker.provider).push(j);
  }
  for (const [name, group] of byProvider) {
    const provider = providers.get(name);
    if (typeof provider.synthesizeBatch === 'function') {
      await provider.synthesizeBatch(
        group.map((j) => ({ text: j.cue.text, voice: j.speaker.voice, outPath: j.rawPath })),
        // The request-level `voice` is only ever a fallback/label — every job
        // above carries its own — but tools/kokoro_tts.py builds its "not a
        // Kokoro voice" fix hint from this field. Left at the run's default
        // it named the wrong voice in a typo'd cast member's own error.
        { ...opts, voice: group[0].speaker.voice });
      continue;
    }
    for (const j of group) {
      await provider.synthesize({
        text: j.cue.text, voice: j.speaker.voice, rate: opts.rate,
        outPath: j.rawPath, config: opts.config,
      });
    }
  }
}
