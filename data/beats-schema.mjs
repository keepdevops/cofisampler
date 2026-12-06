// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Every field a beat may carry, in one table.
 *
 * `ui/cli/flags.mjs` is this idea for the CLI: one table of every command, flag
 * and type, read by both the parser and `--help`, so a flag cannot exist in one
 * and not the other. `beats.json` had no equivalent, and the cost was a class of
 * failure that reaches the finished video rather than the terminal:
 *
 *   - a typo'd `hilight` runs clean and films no highlight
 *   - `verify: false` on a browser beat is read by nothing and says nothing
 *   - `timeout` meant MILLISECONDS in compute/actions/builtin.mjs and SECONDS in
 *     compute/actions/await-result.mjs and compute/driver/native-act.mjs, under one name
 *
 * That last one was live: profiles/aigui-deep beat `38b-await-forge` carries
 * `"timeout": 180` on a `waitFor`, which is 180 seconds through the imgui driver
 * it was written for, and would have been 180 MILLISECONDS the moment the same
 * beat ran on the browser path. Every timeout in every shipped profile was
 * already written in seconds, so seconds is what the table declares and what the
 * actions convert at their boundary.
 *
 * ── This table describes, it does not enforce ─────────────────────────────
 *
 * The rules live in `beats-validate.mjs`. What is here besides the table is
 * only ever a projection OF the table — `timelineFields` for the fields a later
 * stage sees, `timeoutMs` for the one unit it declares — so that both drivers
 * and every action can apply them without importing a validator, a browser or
 * each other.
 *
 * ── It is not a whitelist ─────────────────────────────────────────────────
 *
 * `resolveActions` (compute/actions/builtin.mjs) merges a profile's own actions OVER the
 * built-ins, and such an action may read any field it likes. So an unrecognised
 * key is a WARNING and never a refusal — the escape hatch the whole profile
 * system rests on must not be punished by the validator that came after it.
 */

/**
 * A field descriptor:
 *   type      'string' | 'number' | 'boolean' | 'selector'
 *   required  true, or a list of alternatives one of which must be present
 *   unit      'seconds' — checked against MAX_SECONDS, see above
 *   drivers   which driver kinds READ it; absent means all of them
 *   note      what it does, shown by doctor when it has something to say
 */

/** Above this, a "seconds" field was almost certainly written in milliseconds. */
export const MAX_SECONDS = 600;

const str = (note) => ({ type: 'string', note });
const num = (note) => ({ type: 'number', note });
const bool = (note) => ({ type: 'boolean', note });
const sel = (note) => ({ type: 'selector', note });
const secs = (note) => ({ type: 'number', unit: 'seconds', note });

/**
 * Fields any beat may carry, whatever its action.
 *
 * `selector` is here because almost every action takes one and two actions take
 * it optionally (`hold` waits for it, `goto` confirms arrival with it). The
 * actions that REQUIRE it say so themselves, below.
 */
export const COMMON = {
  id: { ...str('names this beat; needs/excludes and --only refer to it'), required: true },
  action: { ...str('which action drives this beat'), required: true },

  caption: str('burned into the picture — keep to 52 chars, most feeds autoplay muted'),
  narration: { type: 'string|boolean', note: 'spoken over the beat; false keeps it silent; absent falls back to the caption' },
  voice: str('which cast role speaks this beat; absent is the profile voice — see narration.cast'),
  chapter: str('groups beats into a chapter in the player'),

  selector: sel('what the beat operates on'),
  label: str('what to call the target in logs and in a repair'),
  highlight: sel('drawn around this element while the beat runs — measured at capture; applyScript must not invent this'),
  text: str('the words to type, or the text that disambiguates a target'),

  hold: secs('how long to stay on this beat after the action'),
  position: str('bottom (default, in its own strip below the frame), right (same strip, right-aligned) or center (title plate)'),
  weight: num('what fit.mjs drops first — higher survives longer'),
  pinned: bool('fit.mjs may never drop this beat'),
  needs: str('id of a beat this one depends on; fit drops dependants together'),
  excludes: str('id of a beat that cannot coexist with this one'),
  presenter: { type: 'boolean', note: 'show the presenter camera over this beat' },

  frame: { type: 'string|array', note: 'iframe (or chain of them) the selector lives inside' },
  verify: { ...bool('re-probe after the press and fail if nothing changed'), drivers: ['native'] },
  // Not a boolean: it names a HARMLESS NEIGHBOUR to click first. ImGui spends
  // the first click on focusing an unfocused panel, so the real press lands on
  // nothing — see the _why-focusfirst notes in profiles/aigui-deep.
  focusFirst: { ...sel('a harmless control to click first, to spend the focus click'), drivers: ['native'] },
};

/**
 * Spec-level look and length. Same shape as COMMON so doctor can name a typo
 * in `video{}` / `pacing{}` the way it already names one on a beat.
 *
 * A writer (`applyScript`) must not set these. Theme and frame size live here
 * or in profile.mjs — never in a generated caption line.
 */
export const VIDEO = {
  width: num('capture viewport width in px — wrong size letterboxes or crops; recapture to change'),
  height: num('capture viewport height in px'),
  fps: num('recording frame rate'),
  theme: str('Playwright colorScheme: dark or light — the filmed app, not the overlay palette'),
  url: str('page the browser driver opens; native profiles may omit this'),
  title: str('product name on the title plate and in the player'),
  tagline: str('line under the title on a center-position plate'),
  captionFade: secs('overlay crossfade; prefer pacing.captionFade — overlay reads that first'),
};

export const PACING = {
  settle: secs('pause after an action before the next (goto skips this)'),
  captionFade: secs('how long caption/ring layers fade in and out — overlay, no recapture'),
  typeDelay: num('ms between typed characters'),
  maxHold: secs('longest fit may stretch a hold (default 3.5, at most 15) — longer holds give the narration more words'),
};

/** Fields specific to one action. Never redeclare a COMMON field here. */
export const ACTIONS = {
  hold: {
    hideCursor: bool('leave the cursor visible during the hold'),
  },
  goto: {
    url: { ...str('absolute, or relative to the current origin'), required: true },
    timeout: secs('how long to wait for the navigation'),
  },
  click: {
    selector: { ...sel('what to click'), required: true },
    expect: sel('confirm the click landed by waiting for this'),
    timeout: secs('how long to wait for `expect`'),
    enableTimeout: secs('how long to wait for a disabled control to enable'),
    appearTimeout: secs('how long to wait for the control to render (default 5)'),
    glideMs: num('cursor travel time in milliseconds'),
    optional: bool('skip instead of failing when the control is not on this screen'),
    ensureExpanded: bool('a menu opener: press only if aria-expanded is not already "true"'),
  },
  hover: {
    selector: { ...sel('what to hover'), required: true },
    offsetX: num('nudge the cursor off centre'),
    offsetY: num('nudge the cursor off centre'),
    glideMs: num('cursor travel time in milliseconds'),
  },
  type: {
    selector: { ...sel('the field to type into'), required: true },
    text: { ...str('what to type'), required: true },
    submit: bool('press a key after typing; false types and stops'),
    submitKey: str('which key submits — Enter unless said otherwise'),
    timeout: secs('how long to wait for the field'),
  },
  waitFor: {
    selector: { ...sel('what to wait for'), required: true },
    timeout: secs('how long to wait before failing'),
  },
  scroll: {
    selector: { ...sel('the scrollable container'), required: true },
    scrollSeconds: secs('how long the scroll takes on screen'),
    scrollSteps: num('how many increments the scroll is split into'),
  },
  tabTo: {
    selector: { ...sel('what the tabs match'), required: true },
    text: { ...str('the tab to switch to'), required: true },
    expect: sel('confirm the switch by waiting for this'),
    timeout: secs('how long to wait for `expect`'),
    enableTimeout: secs('how long to wait for a disabled tab to enable'),
    glideMs: num('cursor travel time in milliseconds'),
  },
  check: {
    selector: { ...sel('the checkbox or switch'), required: true },
    checked: bool('the DESIRED end state, not a toggle — so a re-run is idempotent'),
  },
  choose: {
    selector: { ...sel('the radio, or the group it belongs to'), required: true },
  },
  selectOption: {
    selector: { ...sel('the select, listbox or combobox'), required: true },
    option: { ...str('the option to choose'), required: ['option', 'text'] },
    timeout: secs('how long to wait for the option to appear'),
  },
  connect: {
    from: { ...sel('the port to drag from'), required: true },
    to: { ...sel('the port to drag to'), required: true },
    fromLabel: str('what to call the source port in logs'),
    toLabel: str('what to call the target port in logs'),
  },
  awaitResult: {
    timeout: secs('give up waiting for the result after this'),
    quiet: secs('how long the page must stop changing before the result counts'),
    gone: sel('wait until this spinner or placeholder has appeared and left'),
    gapHead: bool('let degap cut the wait before the result'),
    gapTail: bool('let degap cut the wait after it'),
  },
};

/**
 * Prose keys: written for a human, read by nothing.
 *
 * `profiles/aigui-deep` uses `_why-*` heavily to record why a beat is shaped the
 * way it is, and that convention is worth keeping — it is the same "explain the
 * refusal" habit the rest of the codebase has. Recognised here so the unknown-key
 * warning does not train people out of it.
 */
export const PROSE_KEY = /^(\$|_)/;

export const isProseKey = (key) => PROSE_KEY.test(String(key ?? ''));


/**
 * The authored fields a later stage can still see.
 *
 * This is the pipeline's real seam: **no stage after capture ever reads
 * beats.json**, so an authored field that is not copied here does not exist as
 * far as overlay, narrate and the player are concerned. When `narration` was
 * added to beats.json and not to this list, it silently did nothing — a
 * documented feature with no effect.
 *
 * It lives here, beside the table that says which fields exist at all, because
 * there used to be TWO copies of it: compute/pipeline/capture.mjs and
 * compute/driver/native-capture.mjs, the second one shorter. `presenter` was in the
 * browser copy and not the native one, so `presenter: false` on a title plate
 * hid the pip in a browser recording and did nothing in a native one — the
 * duplicated-list defect this codebase warns about, with the usual symptom of
 * being visible only in the finished video.
 *
 *   'always'    copied unconditionally
 *   'when-set'  copied only if authored — absent and false MUST stay different
 *   anything else is the default used when the field is absent
 */
export const TIMELINE = {
  id: 'always',
  chapter: 'always',
  caption: 'always',
  // Absent means "speak the caption"; false means "stay silent". An
  // unconditional copy writes `undefined` and loses the difference.
  narration: 'when-set',
  // Absent means "the profile's own voice"; a string names a role in
  // narration.cast. An unconditional copy would write `undefined` and make
  // "no role" indistinguishable from a role that failed to resolve.
  voice: 'when-set',
  // Absent means "the profile default"; false means "hide the pip for this
  // beat", which a full-frame title plate wants for its brand mark.
  presenter: 'when-set',
  position: 'bottom',
};

/** One beat's authored half, as timeline.json holds it. */
export function timelineFields(beat) {
  const out = {};
  for (const [key, rule] of Object.entries(TIMELINE)) {
    if (rule === 'when-set') {
      if (beat[key] !== undefined) out[key] = beat[key];
    } else if (rule === 'always') {
      out[key] = beat[key];
    } else {
      out[key] = beat[key] || rule;
    }
  }
  return out;
}

/** Every field valid for one action: its own, merged over the common ones. */
export function fieldsFor(action) {
  return { ...COMMON, ...(ACTIONS[action] || {}) };
}

/** Does the schema describe this action at all? A profile may add its own. */
export const isKnownAction = (action) => Object.hasOwn(ACTIONS, action);

/**
 * A beat's timeout, in seconds, as the milliseconds Playwright wants.
 *
 * `timeout` used to mean MILLISECONDS here and SECONDS in
 * compute/actions/await-result.mjs and compute/driver/native-act.mjs — one field name,
 * three readings. It was live, not theoretical: profiles/aigui-deep beat
 * `38b-await-forge` carries `"timeout": 180` on a `waitFor`, correct as 180
 * seconds through the imgui driver it was written for, and 180 MILLISECONDS the
 * moment the same beat ran on the browser path. Every timeout in every shipped
 * profile was already written in seconds, so seconds is what all of them mean.
 *
 * The guard is the important half. Silently accepting an old `30000` would now
 * mean waiting eight hours with the camera running — a hang, not an error — so
 * a value that can only be milliseconds is refused, naming the fix.
 *
 * @param value    beat.timeout / beat.enableTimeout, in seconds
 * @param fallback the action's default, also in seconds
 */
export function timeoutMs(value, fallback, beat, field = 'timeout') {
  if (value === undefined || value === null) return Math.round(fallback * 1000);
  const secs = Number(value);
  if (!Number.isFinite(secs) || secs <= 0) {
    throw new Error(
      `beat "${beat?.id}": "${field}" must be a positive number of seconds, got ${JSON.stringify(value)}`);
  }
  if (secs > MAX_SECONDS) {
    throw new Error(
      `beat "${beat?.id}": "${field}" is ${secs}, and this field is in SECONDS — `
      + `that looks like milliseconds. Write ${Math.round(secs / 1000)} for ${Math.round(secs / 1000)}s.`);
  }
  return Math.round(secs * 1000);
}
