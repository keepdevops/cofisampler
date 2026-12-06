// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * `cofisample present`, from the command line's point of view: which video, which
 * devices, which file the take lands in, and what the prompter should say.
 *
 * Split out of cli.mjs because this is the one command with three modes
 * (--devices, --check, record) and a prompter to assemble, and cli.mjs is a
 * dispatcher — a branch that grows its own argument handling is a module that
 * has not been named yet.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { runPresent } from '../../compute/present/present.mjs';
import { addPresenterTake } from '../../data/profile-edit.mjs';
import { listDevices, resolveDevices } from '../../compute/present/present-devices.mjs';
import { runCheck } from '../../compute/pipeline/preflight.mjs';
import { cuesFromTimeline } from '../../compute/pipeline/subtitles.mjs';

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

/**
 * The real implementations, named in one place so a test can stand in for them.
 *
 * Every one of these needs a camera, a microphone or a person; the routing
 * between them needs none of the three, and is where the mistakes that waste a
 * take live — recording when --check was asked for, or sampling a size the take
 * will not record at.
 */
const REAL = { runPresent, listDevices, resolveDevices, runCheck };

/**
 * A take filename that will not collide with the previous one: the original
 * stem, then the local date and time. Overlay still looks at the unstamped
 * path; the command copies the take there after it lands.
 */
export function stampClipPath(path, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const ext = extname(path) || '.mp4';
  return join(dirname(path), `${basename(path, ext)}-${stamp}${ext}`);
}

/** `--camera-size WxH`, or undefined. Rejects anything else rather than ignoring it. */
export function cameraSize(flags) {
  const raw = flags['camera-size'];
  if (!raw) return undefined;
  const m = /^(\d+)x(\d+)$/.exec(raw);
  if (!m) throw new Error(`--camera-size wants WxH, e.g. 1280x720 (got "${raw}")`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

/** `--devices`: print what this machine can record from, and stop. */
function printDevices(log, deps) {
  const d = deps.listDevices();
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
function check(flags, work, log, deps) {
  const { cam, mic } = deps.resolveDevices(flags.camera, flags.mic);
  const size = cameraSize(flags);
  log('▸ checking the camera and microphone…');
  const report = deps.runCheck(cam, mic, {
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
  log('✓ ready to record:  cofisample present');
}

/**
 * Run the command.
 *
 * @param opts { profile, flags, work, log, deps }
 */
export async function presentCommand(opts) {
  const { profile, flags, work, log } = opts;
  const deps = { ...REAL, ...(opts.deps || {}) };
  if (flags.devices) return printDevices(log, deps);
  if (flags.check) return check(flags, work, log, deps);

  const dist = flags.dist ? resolve(flags.dist) : profile.dist;
  const size = cameraSize(flags);
  // --out is an exact path. Without it, each take gets a date-stamped name so a
  // retry cannot erase the last good one; overlay still reads the unstamped
  // presenter.source, so a copy is made there after the take lands.
  const latest = flags.out
    ? resolve(flags.out)
    : (profile.presenter?.source || join(profile.dir, 'capture', 'presenter.mp4'));
  const out = flags.out ? latest : stampClipPath(latest);
  const result = await deps.runPresent({
    video: flags.video ? resolve(flags.video) : join(dist, 'hero.mp4'),
    out,
    latest,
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
  const written = result?.out || out;
  if (written && latest && resolve(written) !== resolve(latest) && existsSync(written)) {
    mkdirSync(dirname(latest), { recursive: true });
    copyFileSync(written, latest);
  }
  pointProfileAtTake(profile, latest, log);
  return result;
}

/**
 * Write the take into the profile, so something actually composites it.
 *
 * Nothing did. `scaffold` ships the presenter block commented out, so
 * `profile.presenter.enabled` is false and `source` is null, and
 * presenterConfig in cli.mjs turns the layer on only for an explicit
 * `--presenter FILE`. One real profile ended the morning with four takes in its
 * capture/ and no configuration naming any of them: the recording was made,
 * copied, reported on, and then reached no video at all.
 *
 * AFTER the take lands, for the reason `revoice --save` writes a voice only
 * after the render succeeds — a profile pointing at a clip that was never
 * recorded fails every later build. Reached only on the success path above; a
 * throw from runPresent skips it.
 *
 * Relative to the profile directory, because an absolute path is this machine's
 * and a profile is shared. Never fatal: the take is a person's performance and
 * survives a refused edit — the refusal is logged, naming the line to paste,
 * and everything else about the run stands.
 */
function pointProfileAtTake(profile, latest, log) {
  if (!profile?.dir || !latest) return;
  const file = join(profile.dir, 'profile.mjs');
  if (!existsSync(file)) return;
  // Posix separators: this string goes into a profile that may be read on
  // another platform, and `./capture\presenter.mp4` is not a path there.
  const rel = `./${relative(profile.dir, latest).split(sep).join('/')}`;
  let out;
  try {
    out = addPresenterTake(readFileSync(file, 'utf8'), { clip: rel });
  } catch (err) {
    log(`  ⚠ could not read ${file} to record the take in it — ${err.message}`);
    return;
  }
  if (out.refuse) { log(`  ⚠ ${out.refuse}`); return; }
  try {
    writeFileSync(file, out.source);
    log(`  · profile.mjs now composites this take — presenter.source = ${rel}`);
  } catch (err) {
    log(`  ⚠ could not write ${file} — ${err.message}. The take itself is safe at ${latest}`);
  }
}
