/**
 * `herocap present`, from the command line's point of view: which video, which
 * devices, which file the take lands in, and what the prompter should say.
 *
 * Split out of cli.mjs because this is the one command with three modes
 * (--devices, --check, record) and a prompter to assemble, and cli.mjs is a
 * dispatcher — a branch that grows its own argument handling is a module that
 * has not been named yet.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runPresent, listDevices, resolveDevices } from './present.mjs';
import { runCheck } from './preflight.mjs';
import { cuesFromTimeline } from './subtitles.mjs';

/**
 * The lines to put on the prompter, on the played video's clock.
 *
 * Read from work/timeline.json rather than beats.json because degap re-times
 * every beat onto the shorter cut, and beats.json still holds the pre-cut
 * timings — a prompter fed from it would drift further out of step the longer
 * the video ran. Absent or unreadable is not an error: a prompter is an aid, and
 * refusing to record because one could not be built would be a worse trade.
 */
export function prompterCues(work, log) {
  const path = join(work, 'timeline.json');
  if (!existsSync(path)) return [];
  try {
    return cuesFromTimeline(JSON.parse(readFileSync(path, 'utf8')))
      .map((c) => ({ start: c.start, end: c.end, text: c.text }));
  } catch (err) {
    log(`  ⚠ no prompter: ${path} could not be read — ${err.message}`);
    return [];
  }
}

/** `--camera-size WxH`, or undefined. Rejects anything else rather than ignoring it. */
function cameraSize(flags) {
  const raw = flags['camera-size'];
  if (!raw) return undefined;
  const m = /^(\d+)x(\d+)$/.exec(raw);
  if (!m) throw new Error(`--camera-size wants WxH, e.g. 1280x720 (got "${raw}")`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** `--devices`: print what this machine can record from, and stop. */
function printDevices(log) {
  const d = listDevices();
  for (const [kind, list] of [['video', d.video], ['audio', d.audio]]) {
    log(`${kind}:`);
    for (const dev of list) log(`  [${dev.index}] ${dev.name}`);
  }
}

/**
 * `--check`: sample the devices and stop, without asking anyone to perform.
 *
 * Exits non-zero on a dead microphone so a script — or the web UI's log — treats
 * it as the failure it is, but writes the report first: the panel that renders
 * the frame and the level reads that file, and a check that fails without
 * leaving evidence tells you nothing about what to fix.
 */
function check(profile, flags, work, log) {
  const { cam, mic } = resolveDevices(flags.camera, flags.mic);
  const size = cameraSize(flags);
  log('▸ checking the camera and microphone…');
  const report = runCheck(cam, mic, {
    framePath: join(work, 'preflight.jpg'),
    reportPath: join(work, 'preflight.json'),
    ...(size || {}),
    log,
  });
  if (report.verdict.level === 'silent') {
    throw new Error(`present: ${report.verdict.message}`);
  }
  if (report.verdict.level !== 'ok') log(`  ⚠ ${report.verdict.message}`);
  log('');
  log('✓ ready to record:  herocap present');
}

/**
 * Run the command.
 *
 * @param opts { profile, flags, work, log }
 */
export async function presentCommand(opts) {
  const { profile, flags, work, log } = opts;
  if (flags.devices) return printDevices(log);
  if (flags.check) return check(profile, flags, work, log);

  const dist = flags.dist ? resolve(flags.dist) : profile.dist;
  const size = cameraSize(flags);
  await runPresent({
    video: flags.video ? resolve(flags.video) : join(dist, 'hero.mp4'),
    // Defaults to the profile's own presenter clip, so the take lands exactly
    // where overlay and narrate already look for it.
    out: flags.out
      ? resolve(flags.out)
      : (profile.presenter.source || join(profile.dir, 'capture', 'presenter.mp4')),
    camera: flags.camera,
    mic: flags.mic,
    countdown: flags.countdown,
    takes: flags.takes,
    // --no-check is the escape hatch for a machine that has already proved its
    // devices work and does not want two more seconds before every take.
    check: !flags['no-check'],
    framePath: join(work, 'preflight.jpg'),
    checkReport: join(work, 'preflight.json'),
    report: join(work, 'present.json'),
    prompter: flags['no-prompter'] ? [] : prompterCues(work, log),
    ...(size || {}),
    log,
  });
}
