// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { pageHelpers } from './page-helpers.mjs';

/**
 * What a control descriptor IS. One schema, owned beside compute/plan/refusals.mjs.
 *
 * `refusals.mjs` decides what cofisample may operate by reading structure — the
 * form around a button, a role, an `aria-label` on a chevron. That reading is
 * only as good as what survives the trip out of the page, and the trip is the
 * problem: every collector is serialised into the browser by `page.evaluate`,
 * into a realm with no modules, so for a long time each one wrote its own list
 * of keys from memory. Two of the three wrote a shorter list than the rules
 * read.
 *
 * Nothing about that failed. A descriptor missing `rel` is a valid object, the
 * structured clone at the boundary copies it happily, and `viewOnlyByStructure`
 * asks `control.rel` and gets `undefined` — which is indistinguishable from
 * "this is not rel=next". Missing read as NO, and no selected a branch:
 * "Neighborhood" was refused for being view-only, and "Search homes near me" —
 * a lead form over an email field — was pressed, because the verb list matched
 * `^search`. 1481 unit tests passed throughout, because the rules were never
 * wrong about anything they were actually shown.
 *
 * So the list lives here, once, and is PASSED INTO the page rather than
 * restated inside it. Four callers already import one refusal module; they
 * import one shape too.
 *
 * The division of labour is deliberate and worth keeping:
 *
 *   the page   reads the DOM and writes every key           (untrusted, dumb)
 *   the seam   proves every key arrived                     (assertComplete)
 *   Node       decides what may be operated                 (refusals.mjs)
 *
 * The refusal list does not move into the page to dodge serialisation. That DOM
 * belongs to somebody else. Film there, judge here.
 */

/**
 * Attributes read straight off the element, and the key each lands under.
 *
 * Pairs rather than two lists so the attribute and its camelCase key cannot
 * drift apart — `aria-expanded` → `ariaExpanded` is the kind of mapping that
 * gets retyped wrong once and then silently disables one rule.
 *
 * This array is serialised into the page as an argument. Keep it plain data:
 * anything that is not JSON survives the hop as `undefined`.
 */
export const DESCRIPTOR_ATTRS = [
  // A link is a destination, whatever it is called.
  ['href', 'href'],
  // role="tab" is a destination too.
  ['role', 'role'],
  // A disclosure reveals what the page already held. Tested for PRESENCE, so
  // the value must stay tri-state — see readControl.
  ['aria-expanded', 'ariaExpanded'],
  ['aria-controls', 'ariaControls'],
  // type="submit" in a form with nothing to search by is submitting something
  // else.
  ['type', 'type'],
  // Pagination. A listings site's next-page control is routinely a bare
  // chevron: no text for any verb list to match, and often not an <a> either,
  // so these two attributes are the only thing that says what it does.
  ['rel', 'rel'],
  ['aria-label', 'ariaLabel'],
  // What to type: a hint, not a value. Without it, two inputs that share a
  // class look identical and pickTypeInput cannot prefer a prompt over a search.
  ['placeholder', 'placeholder'],
];

/**
 * Every key a control descriptor carries, without exception.
 *
 * `tag` and `text` are computed rather than read off an attribute — each
 * collector labels its controls differently, because a checkbox in a table is
 * named by its row and a button is named by itself — so they are named here and
 * written there.
 */
export const DESCRIPTOR_KEYS = [
  'tag',
  'text',
  ...DESCRIPTOR_ATTRS.map(([, key]) => key),
  'inForm',
  'formInputTypes',
  // The open disclosure this control sits inside — see readControl.
  'behind',
];

/**
 * @typedef {object} Descriptor
 * @property {string} tag             lowercased tagName
 * @property {string|null} text       what the control displays, or null
 * @property {string|null} href
 * @property {string|null} role
 * @property {string|null} ariaExpanded  'true' | 'false' | null — tri-state
 * @property {string|null} ariaControls
 * @property {string|null} type
 * @property {string|null} rel
 * @property {string|null} ariaLabel
 * @property {string|null} placeholder
 * @property {boolean} inForm
 * @property {string[]} formInputTypes   input types of the enclosing form
 * @property {{ text: string|null, ariaControls: string|null }|null} behind
 *           the expanded disclosure this control is only visible through
 *
 * Every field is REQUIRED. `null` means the element does not have it; absent
 * means the collector is broken, and `assertComplete` is what tells them apart.
 */

/**
 * May cofisample drive this control at all?
 *
 * Not a policy question — `mayOperate` in compute/plan/refusals.mjs answers that. This
 * is the mechanical one: is there anything to drive? Two facts say no, and both
 * are COLLECTED rather than decided in the page:
 *
 *   disabled  the application has switched it off
 *   covered   something is on top of it
 *
 * One predicate because there were about to be fourteen. Every site that chose
 * a control read `!c.disabled` and each would have grown `&& !c.covered`
 * separately — which is how the refusal list ended up in three copies with only
 * one of them carrying the consequential verbs, and how `visible()` ended up in
 * eight copies in three variants. The pure-reporting callers (analysis.mjs,
 * evidence.mjs, the counts in probe.mjs) keep reading `disabled` on its own:
 * a control behind a modal is not one the application disabled, and a summary
 * that says so would be lying about the app.
 *
 * @param {{ disabled?: boolean, covered?: boolean }} control
 * @returns {boolean}
 */
export function operable(control) {
  return !!control && !control.disabled && !control.covered;
}

/**
 * Read one element into the schema. Runs INSIDE the page.
 *
 * Defined here once and shipped to the browser as SOURCE — see
 * `READ_CONTROL_SRC` below. It was copied into each collector until the copies
 * could be measured away, which is the same shape of problem the field list
 * had: four hand-maintained versions of one idea.
 *
 * Must stay self-contained. It is stringified, so it may close over nothing —
 * every value it needs arrives as a parameter. A reference to anything outside
 * this function is a ReferenceError inside the page, at probe time, forty
 * seconds into a recording.
 *
 * @param {Element} el
 * @param {Array<[string, string]>} attrs  DESCRIPTOR_ATTRS, serialised in
 * @param {{ text?: string|null }} extra   what the caller's own labelling found
 */
export function readControl(el, attrs, extra = {}) {
  const out = { tag: el.tagName.toLowerCase(), text: extra.text ?? null };
  for (const [attr, key] of attrs) {
    // No `|| null`, ever. getAttribute already returns exactly the tri-state
    // the rules need — 'true' / 'false' / null — and a falsy-coalesce turns
    // "this disclosure is closed" into "this is not a disclosure".
    out[key] = el.getAttribute(attr);
  }
  // Behind which OPEN disclosure? The explorer leaves menus open, so the probe
  // reports their contents as if they were on the page; compute/plan/plan-disclosure.mjs
  // presses the opener first. Two structural answers, nothing guessed: an
  // aria-controls naming a container we are in, or a menu/listbox whose
  // expanded toggle sits beside it. An open accordion elsewhere is neither.
  // The text is read the way probe.mjs labels a button, so the planner can find
  // the opener among the buttons by label.
  const label = (o) => ((o.innerText || '').trim().split('\n')[0].slice(0, 60)) || null;
  const doc = el.ownerDocument;
  out.behind = null;
  for (const o of doc ? doc.querySelectorAll('[aria-expanded="true"]') : []) {
    if (o === el || o.contains(el)) continue;
    const ids = (o.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean);
    if (ids.some((id) => doc.getElementById(id)?.contains(el))) {
      out.behind = { text: label(o), ariaControls: o.getAttribute('aria-controls') };
      break;
    }
  }
  const pop = out.behind ? null : el.closest('[role="menu"], [role="listbox"]');
  // Three levels: a toggle and its menu share a wrapper, and a wider search
  // reaches unrelated toggles.
  for (let a = pop?.parentElement, up = 0; a && up < 3 && !out.behind; a = a.parentElement, up += 1) {
    const o = Array.from(a.querySelectorAll('[aria-expanded="true"]')).find((x) => !pop.contains(x));
    if (o) out.behind = { text: label(o), ariaControls: o.getAttribute('aria-controls') };
  }
  const form = el.closest('form');
  if (!form) {
    // Written, not omitted. After the hop, `inForm === undefined` has to mean
    // the collector is broken rather than "not in a form".
    out.inForm = false;
    out.formInputTypes = [];
    return out;
  }
  const types = new Set();
  for (const i of form.querySelectorAll('input, textarea, select')) {
    types.add(i.tagName.toLowerCase() === 'input'
      ? (i.getAttribute('type') || 'text').toLowerCase()
      : i.tagName.toLowerCase());
  }
  out.inForm = true;
  out.formInputTypes = Array.from(types);
  return out;
}

/**
 * The reader, as source, for collectors that cannot import it.
 *
 * Everything handed to `page.evaluate` is serialised into a realm with no
 * modules, so a collector cannot `import` this — which is why four copies of
 * the same fourteen lines used to live in four files. It can, however, be
 * handed the source and rebuild it in one line.
 *
 * `new Function` here is not blocked by the target site's CSP. Playwright
 * evaluates through the DevTools protocol, which is exempt — measured against a
 * real `script-src 'self'` header, on a page where an injected inline script
 * WAS blocked. `driver.mjs csp` pins that, because the whole arrangement rests
 * on it and a behaviour nobody re-checks is a behaviour that changes.
 */
export const READ_CONTROL_SRC = readControl.toString();

/**
 * The argument bundle every collector needs, in one piece.
 *
 * A collector needs two things from Node — which attributes exist, and how to
 * read one — and a call site that passes the first without the second produces
 * descriptors with no structure at all. That is precisely the failure this
 * module was created to end, so the two are not separately passable.
 *
 * @param {object} extra  anything else that call site needs (e.g. maxPerKind)
 */
export function collectorArgs(extra = {}) {
  return pageHelpers({ ...extra, attrs: DESCRIPTOR_ATTRS, readerSrc: READ_CONTROL_SRC });
}

/**
 * @typedef {Descriptor & {
 *   selector?: string|null,
 *   selectors?: object[],
 *   disabled?: boolean,
 *   kind?: string,
 * }} Collected
 *
 * What a collector actually emits: the schema, plus the handle it found for the
 * element and whatever that collector needs. The schema is the part every rule
 * reads and every collector must write; the rest is the collector's own
 * business and deliberately not pinned here.
 */

/**
 * Prove the schema survived the boundary. Runs in Node, at the seam.
 *
 * `page.evaluate` structured-clones its result and will not do this for you: a
 * descriptor missing half its keys is a perfectly valid object, and the wall
 * only copies. This is the type system the isolate does not have, and it is the
 * reason the fields are worth naming in one place at all.
 *
 * Throws rather than warns. A warning here scrolls past and the tour goes on to
 * press whatever the incomplete descriptor happened to select.
 *
 * @param {Collected[]} items
 * @param {string} where  the collector, named so the message says what to fix
 */
export function assertComplete(items, where) {
  for (const item of items || []) {
    if (!item || typeof item !== 'object') {
      throw new Error(`${where} produced ${JSON.stringify(item)} instead of a control descriptor.`);
    }
    for (const key of DESCRIPTOR_KEYS) {
      if (!Object.hasOwn(item, key)) {
        throw new Error(
          `${where} dropped "${key}" from ${JSON.stringify(item.text ?? item.selector ?? '(unlabelled)')}. `
          + 'Every key in DESCRIPTOR_KEYS must be written even when the element does not have it — '
          + 'an absent field reads as "no" to compute/plan/refusals.mjs, which silently inverts the rule '
          + `that reads it. Use readControl(el, attrs) in compute/explore/descriptor.mjs.`,
        );
      }
    }
  }
  return items;
}

/** Does this object carry the whole schema? The question, without the throw. */
export function isComplete(item) {
  return !!item && typeof item === 'object'
    && DESCRIPTOR_KEYS.every((key) => Object.hasOwn(item, key));
}

/**
 * A control as the LOG should show it.
 *
 * The run that exposed the polarity flip printed `skipped Search homes near me`
 * — the bare-label view, which is exactly the view that was wrong. Printing the
 * structure beside the verdict makes the next inversion visible in the ordinary
 * output of a tour instead of under a debugger.
 *
 * Only fields that carry a decision are shown, and only when set, so an
 * ordinary button still logs as one short pair.
 */
export function describeControl(control) {
  if (!control || typeof control !== 'object') {
    return JSON.stringify(String(control ?? ''));
  }
  const bits = [`text: ${JSON.stringify(control.text ?? null)}`];
  const show = (key, value) => {
    if (value === null || value === undefined || value === false) return;
    if (Array.isArray(value) && value.length === 0) return;
    bits.push(`${key}: ${JSON.stringify(value)}`);
  };
  show('tag', control.tag);
  show('role', control.role);
  show('href', control.href);
  show('rel', control.rel);
  show('ariaExpanded', control.ariaExpanded);
  show('ariaLabel', control.ariaLabel);
  show('type', control.type);
  show('inForm', control.inForm);
  show('formInputTypes', control.formInputTypes);
  // Named explicitly, because "no structure at all" is the state that caused
  // the incident and it otherwise looks identical to a plain button.
  if (!isComplete(control)) bits.push('INCOMPLETE: not a full descriptor');
  return `{ ${bits.join(', ')} }`;
}
