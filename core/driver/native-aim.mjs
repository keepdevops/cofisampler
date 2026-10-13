// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Where to click, and when it happened.
 *
 * Pure, and separate from the driver for the reason CLAUDE.md gives about the
 * duration model and the fit algorithm: this is where a wrong answer is
 * expensive and quiet. A click at the wrong point lands on chrome and reads as
 * a person missing a button; a beat on the wrong clock puts every caption two
 * seconds off the action. Neither throws.
 */

/** Kinds a beat can be anchored to, in the order a lookup should try them. */
// `scrollables` is here and not in effectOf's list below, deliberately. A beat
// can be ANCHORED to a scroll region — plan-screen emits one, because a region
// that scrolls shows volume in a way a static hold cannot — but a scroll region
// appearing or vanishing is not evidence that a press did something, and
// counting it as such would call a dead click a success.
const KINDS = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports', 'scrollables'];

/** Actions that operate nothing — a title card has no control to aim at. */
const PASSIVE = new Set(['hold', 'goto', 'wait', 'waitFor']);

/**
 * Does this control answer to that selector?
 *
 * `imgui:<id>` is the normal form and stays the default, because the ImGuiID is
 * unique by construction — two buttons drawing the same word in different
 * windows are two controls, and no name-based key can keep them apart.
 *
 * `imgui:text=<label>` exists for the case that rule cannot cover: a control
 * whose id is derived from content the APPLICATION generated, so there is no
 * stable id to write down. aigui puts a "Forge Code" button beside every code
 * block in a model's reply; ask the same question twice and one answer has one
 * block and the next has two, with different ids each time. Matching the drawn
 * label is the only handle that survives.
 *
 * First match wins, deliberately. Two "Forge Code" buttons are two code blocks
 * in the same answer, and the first is the one a viewer reads as "the code".
 */
export function matches(control, selector) {
  const wanted = String(selector || '');
  // `<driver>:text=Label` anchors by the drawn label instead of the id. Some ids
  // are derived by the app from its own content, so they change whenever the
  // content does; the label is then the only stable anchor. The prefix names the
  // driver rather than the strategy, so this must not hard-code one — an ax:
  // selector that fell through to identity matching would match nothing, quietly.
  const byText = wanted.match(/^[a-z][\w-]*:text=(.*)$/s);
  if (byText) return control.text === byText[1];
  return control.selector === wanted;
}

/**
 * Find what a beat points at IN A FRESH PROBE, and where it is now.
 *
 * The re-lookup is the point. ImGui rects move — a docked panel resizes, the
 * window is dragged — so the coordinates recorded at scaffold time may belong
 * to whatever has since slid into that spot. Aiming at a stale point produces a
 * confident video of the wrong control being pressed, which is worse than a
 * beat that failed.
 *
 * @returns null for a beat that operates nothing, else { control, point, skip }
 * @throws  naming the beat and the selector — this becomes a timeline failure,
 *          which is what `--repair` reads.
 */
export function aimAt(beat, probe) {
  if (PASSIVE.has(beat.action)) return null;

  if (!beat.selector) {
    throw new Error(`beat "${beat.id}": no selector, so there is nothing to aim at`);
  }

  let control = null;
  for (const kind of KINDS) {
    control = (probe?.[kind] || []).find((c) => matches(c, beat.selector));
    if (control) break;
  }
  if (!control) {
    throw new Error(
      `beat "${beat.id}": ${beat.selector} is no longer on screen — the control it `
      + 'named is not in a fresh probe of the app');
  }
  if (control.disabled) {
    throw new Error(
      `beat "${beat.id}": ${beat.selector} ("${control.text}") is disabled. Clicking it `
      + 'would do nothing and film as a broken take');
  }

  // Ticking a ticked box UNTICKS it: the video then demonstrates turning a
  // feature off while the caption says it is being turned on. Reported as a
  // skip rather than an error — the app is already in the state the beat wanted.
  const wants = beat.action === 'check' ? true : (beat.action === 'uncheck' ? false : null);
  const skip = wants !== null && control.checked === wants;

  return { control, point: control.screen, skip };
}

/**
 * How far the picture lags the driver's clock, in seconds.
 *
 * Neither available clock can be trusted alone. `Date.now() - spawnedAt` is
 * ~2.9s early, because avfoundation takes that long to deliver frame 1.
 * ffmpeg's `-progress` `out_time_us` is ~2.2s LATE relative to the image, because
 * the device hands over a burst of buffered frames and out_time counts what has
 * been encoded rather than what is on screen. Both numbers are measured, on
 * this machine, and neither is a constant worth hard-coding.
 *
 * So the offset is measured in-band, against something the app itself does: the
 * window is raised at a known driver time, and macOS repaints its title bar from
 * grey to coloured the moment it becomes frontmost. Find the frame that happens
 * in, and the difference is the offset for every beat.
 *
 * @param samples [{ t, active }] frame times and whether the window looks active
 * @param raisedAt the driver's own clock reading when it asked for the raise
 * @throws rather than returning 0 — "no marker found" and "no offset needed"
 *         must never look the same, because one of them is a correct video and
 *         the other is every caption two seconds out.
 */
export function calibrate(samples, raisedAt) {
  const list = [...(samples || [])].sort((a, b) => a.t - b.t);
  if (list.length === 0) {
    throw new Error('native: could not calibrate — the recording yielded no frames to sample');
  }
  if (list[0].active) {
    throw new Error(
      'native: could not calibrate — the window was already frontmost in the first '
      + 'frame, so the transition happened before recording started. The app must '
      + 'be raised AFTER the recorder is running');
  }
  const at = list.find((s) => s.active);
  if (!at) {
    throw new Error(
      'native: could not calibrate — the window never became frontmost on camera. '
      + 'Nothing was recorded of the app being raised, so no beat time can be trusted');
  }
  return at.t - raisedAt;
}

/**
 * Shift every beat onto the picture's clock.
 *
 * Every beat, not just the first: the offset is a property of the capture
 * pipeline, so it applies uniformly, and shifting only the first would stretch
 * the video instead of moving it.
 */
export function timelineFrom(marks, offset) {
  return (marks || []).map((m) => {
    const start = Math.max(0, m.start + offset);
    return {
      ...m,
      start: Number(start.toFixed(3)),
      // Clamped against `start` rather than 0, so a beat never ends before it
      // begins when the offset pushes it off the front of the recording.
      end: Number(Math.max(start, m.end + offset).toFixed(3)),
    };
  });
}

/**
 * Did that press actually do anything?
 *
 * The gap that shipped a finished video of an application nobody touched: the
 * shim confirmed the POINTER arrived — and it had, the control was drawing its
 * hover highlight — while the click itself produced nothing. 393 frames, not
 * one of them different, and capture reported "0 failed".
 *
 * The bridge is ground truth about the app's own state, so this is answerable
 * rather than assumable. Compared on IDENTITY and STATE, never on geometry: a
 * docked panel resizing shifts every rect, and judging on that would call a
 * dead click a success and hide the very failure this exists to catch.
 */
export function effectOf(before, after) {
  const kinds = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports'];
  const ids = (p) => new Set(kinds.flatMap((k) => (p?.[k] || []).map((c) => c.selector)));
  const wasThere = ids(before);
  const nowThere = ids(after);

  const appeared = [...nowThere].filter((s) => !wasThere.has(s));
  const vanished = [...wasThere].filter((s) => !nowThere.has(s));
  if (appeared.length || vanished.length) {
    const named = (p, sel) => kinds.flatMap((k) => p?.[k] || []).find((c) => c.selector === sel)?.text;
    return {
      changed: true,
      how: appeared.length
        ? `${appeared.length} control(s) appeared (${named(after, appeared[0]) || appeared[0]})`
        : `${vanished.length} control(s) went`,
    };
  }

  // Nothing appeared or went, but something may have been ticked. Exact ground
  // truth, so no heuristic can produce a false failure here.
  const stateOf = (p) => new Map((p?.checkboxes || []).map((c) => [c.selector, [c.checked, c.text]]));
  const was = stateOf(before);
  for (const [sel, [checked, text]] of stateOf(after)) {
    const prev = was.get(sel);
    if (prev && prev[0] !== checked) {
      return { changed: true, how: `"${text}" is now ${checked ? 'ticked' : 'clear'}` };
    }
  }

  // Nothing appeared, went or was ticked — but a control may have become
  // available, or stopped being so. Also exact ground truth: the bridge reports
  // `disabled` for every control, so this can no more produce a false failure
  // than the tick check above.
  //
  // Picking an item from a list is often visible ONLY here. ImGui reports
  // Checkable/Checked for MenuItemEx but NOT for Selectable, so choosing a row
  // changes no membership, no label and no tick — only whatever the selection
  // gates. aigui's model picker enables its Choose button exactly that way, and
  // without this the click that selected the model read as a dead press while
  // the very next beat depended on it having worked.
  const availOf = (p) => new Map(
    kinds.flatMap((k) => (p?.[k] || []).map((c) => [c.selector, [!!c.disabled, c.text]])));
  const wasAvail = availOf(before);
  for (const [sel, [disabled, text]] of availOf(after)) {
    const prev = wasAvail.get(sel);
    if (prev && prev[0] !== disabled) {
      return { changed: true, how: `"${text}" is now ${disabled ? 'disabled' : 'enabled'}` };
    }
  }

  return { changed: false, how: 'the app looks exactly as it did before the press' };
}

/**
 * Should this beat have to prove it did something?
 *
 * `verify: false` is the escape hatch, and it is needed: "Run" can start a
 * background job and change nothing on screen for a second. Without it the
 * check would fail exactly the beats a hero video most wants — the ones that do
 * the work.
 */
export function expectsChange(beat = {}) {
  if (beat.verify === false) return false;
  return !PASSIVE.has(beat.action);
}
