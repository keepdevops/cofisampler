// @ts-check
/**
 * What each state-changing beat did, recorded while it is filmed.
 *
 * The script used to be written before capture, from what the page looked like
 * before anything was pressed — so the narration over "Launch" could only
 * paraphrase the button. This reads the page around every beat that changes
 * state and keeps the difference in work/effects.json, so a writer can say what
 * pressing it actually did.
 *
 * Reads cost wall-clock time on film. Every read is recorded as a gap, which is
 * exactly what degap.mjs exists to cut — so a take is no longer on screen than
 * it was before. Hovers, scrolls and holds change nothing and are never read.
 *
 * A failed read never costs the take: it is logged and stored as { error }.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { diffDigests } from './effect.mjs';

export const EFFECTS_FILE = 'effects.json';
const CHANGES = new Set(['click', 'check', 'choose', 'selectOption', 'connect', 'awaitResult']);

export function changesState(beat) {
  return CHANGES.has(beat?.action) || (beat?.action === 'type' && beat.submit === true);
}

/**
 * @param {{
 *   read: () => Promise<any>,
 *   wait: (ms: number) => Promise<void>,
 *   settleMs?: number,
 *   since: () => number,
 *   gaps: any[],
 *   log: (m: string) => void,
 *   run: string,
 *   driver?: string,
 * }} o  read = one read of the page; since = seconds into the recording;
 *       gaps = the timeline's gaps array, reads are appended as dead air;
 *       run = the capture's run id, shared with timeline.json
 */
export function createEffectRecorder(o) {
  const settleMs = o.settleMs ?? 450;
  const file = { run: o.run, driver: o.driver || 'cdp', home: null, beats: {} };
  let pending = null;

  const fail = (beat, err) => {
    o.log(`  ⚠ effect for ${beat.id} not recorded: ${err.message}`);
    file.beats[beat.id] = { error: err.message };
  };

  return {
    file,
    async before(beat) {
      pending = null;
      if (!changesState(beat)) return;
      const from = o.since();
      try {
        // Twice, a settle apart: whatever moves on an untouched page is noise
        // (a clock, a spinner) and must not read as this beat's effect.
        const first = await o.read();
        await o.wait(settleMs);
        const second = await o.read();
        if (!file.home) file.home = second;
        pending = { first, second };
      } catch (err) {
        fail(beat, err);
      } finally {
        o.gaps.push({ from, to: o.since(), reason: `effect probe before ${beat.id}` });
      }
    },
    async after(beat) {
      if (!pending) return;
      const from = o.since();
      try {
        const now = await o.read();
        file.beats[beat.id] = {
          effect: diffDigests(pending.second, now, [pending.first, pending.second]),
          digest: now,
        };
      } catch (err) {
        fail(beat, err);
      } finally {
        pending = null;
        o.gaps.push({ from, to: o.since(), reason: `effect probe after ${beat.id}` });
      }
    },
  };
}

/** Written with the timeline after every beat, so a killed take leaves both agreeing. */
export function writeEffects(dir, file, log) {
  try {
    writeFileSync(join(dir, EFFECTS_FILE), `${JSON.stringify(file, null, 2)}\n`);
  } catch (err) {
    log(`  ⚠ could not write ${join(dir, EFFECTS_FILE)}: ${err.message}`);
  }
}
