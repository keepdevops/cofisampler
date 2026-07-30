/**
 * `herocap doctor` — validate a profile and the toolchain without recording.
 *
 * Exists so a typo costs a second instead of a whole take: an unknown action, a
 * missing tokens file, a missing ffmpeg or an absent login session all surface
 * here rather than 40s into a capture.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolveProvider } from './tts/index.mjs';

/**
 * Which voice `narrate` would actually use, or why it could not.
 *
 * Worth a line here specifically because a broken TTS setup otherwise surfaces
 * partway through `herocap build` — after the capture has already run, which is
 * the expensive part. Reported rather than thrown: narration is optional, and a
 * profile that never enables it should still pass doctor.
 */
function narration(profile) {
  const n = profile.narration || {};
  if (!n.enabled) return { line: 'off (set narration.enabled in profile.mjs)' };
  try {
    const provider = resolveProvider(n.provider ?? 'auto', n);
    const voice = n.voice || provider.DEFAULT_VOICE || 'default';
    return { line: `${provider.name}/${voice} at ${n.rate ?? 170} wpm` };
  } catch (err) {
    // Strip the layers of "tts: provider X is not usable here —" so the fix
    // itself is the first thing read.
    const why = err.message
      .replace(/^tts: /, '')
      .replace(/^provider "[^"]*" is not usable here — /, '');
    return { line: `UNUSABLE — ${why}`, problem: `narration is enabled but ${why}` };
  }
}

/** Validate the profile and the toolchain without touching a browser. */
export function doctor(profile, flags = {}, log = (m) => process.stdout.write(`${m}\n`)) {
  log(`profile      ${profile.name}  (${profile.dir})`);
  log(`beats        ${profile.beatsPath} — ${profile.spec.beats.length} beats`);
  log(`url          ${flags.url || profile.spec.video.url}`);
  log(`work / dist  ${profile.work}  ${profile.dist}`);
  log(`theme        ${profile.themeTokens || '(built-in fallback palette)'}`);
  log(`hooks        ready=${profile.ready ? 'yes' : 'no'} ` +
      `assertSelectors=${profile.assertSelectors ? 'yes' : 'no'} ` +
      `preflight=${profile.preflight ? 'yes' : 'no'}`);
  log(`actions      ${Object.keys(profile.actions).length} custom`);
  const voice = narration(profile);
  log(`narration    ${voice.line}`);
  if (profile.storageState) {
    const ok = existsSync(profile.storageState);
    log(`session      ${profile.storageState} ${ok ? '(present)' : '(MISSING — run: herocap login)'}`);
  }
  if (profile.startup.length > 0) {
    log('');
    log('to bring this application up first:');
    for (const step of profile.startup) log(`  · ${step}`);
  }

  const problems = [];
  // An enabled-but-unusable voice fails partway through `build`, after the
  // capture has already run — which is the whole thing doctor exists to prevent.
  if (voice.problem) problems.push(voice.problem);
  if (profile.themeTokens && !existsSync(profile.themeTokens)) {
    problems.push(`themeTokens does not exist: ${profile.themeTokens}`);
  }
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const r = spawnSync(tool, ['-version'], { encoding: 'utf8' });
    if (r.status !== 0) problems.push(`${tool} not found (brew install ffmpeg)`);
  }
  // Actions are resolved inside runCapture, but an unknown one should surface
  // here too — doctor exists so a typo costs a second, not a whole recording.
  const known = new Set([
    'hold', 'goto', 'click', 'hover', 'type', 'waitFor', 'scroll', 'tabTo',
    ...Object.keys(profile.actions),
  ]);
  const unknown = [...new Set(profile.spec.beats.map((b) => b.action))]
    .filter((a) => !known.has(a));
  if (unknown.length > 0) problems.push(`unknown action(s): ${unknown.join(', ')}`);

  if (problems.length === 0) {
    log('\n✓ profile looks runnable');
    return;
  }
  log('');
  for (const p of problems) log(`✗ ${p}`);
  throw new Error(`${problems.length} problem(s) found`);
}
