/**
 * The three in-page collectors carry the same field list.
 *
 * `core/probe.mjs`, `core/probe-controls.mjs` and `core/explore-nav.mjs` each
 * build a control descriptor, and every one of them is serialised into the
 * browser by `page.evaluate` — where module scope does not exist, so none of
 * them can import the list from the other two. The duplication is forced.
 *
 * What is not forced is the drift, and the drift is silent in the worst
 * possible way. `core/refusals.mjs` rules on these fields to decide what
 * cofisample may press on a site it does not own, and a MISSING field does not
 * read as "unknown" — it reads as "no". So when probe-controls.mjs carried the
 * list and the other two did not, every checkbox and select arrived at
 * `mayOperate` intact while every button, tab and navigation target arrived as
 * a bare label, and the third-party policy inverted:
 *
 *   "Neighborhood"          a disclosure  → refused as "not a view-only control"
 *   "›"                     rel="next"    → refused, for having no words in it
 *   "Search homes near me"  a lead form   → PRESSED, because ^search is view-only
 *
 * The suite was green throughout: the rules were right, and nothing here
 * executes the collectors — they only run inside a page. This test cannot run
 * them either. It reads the three files as text, which is crude and is the
 * point: it fails the moment someone adds a field to one collector and not the
 * other two, which is the only way this has ever broken.
 *
 * The runtime check is `node .claude/skills/run-cofisample/driver.mjs
 * thirdparty`, against a real page in a real browser. This is the cheap
 * tripwire that runs on every `npm test` so the expensive one is not the first
 * thing to notice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Files that build a control descriptor inside the page. */
const COLLECTORS = ['probe.mjs', 'probe-controls.mjs', 'explore-nav.mjs'];

/**
 * The attribute each rule in core/refusals.mjs reads, and the key it reads it
 * under. Both halves are checked: the attribute proves the collector asks the
 * DOM for it, the key proves it puts it on the descriptor under the name
 * `viewOnlyByStructure` and `transmitsToAPerson` actually look for.
 */
const FIELDS = [
  ['href', 'href'],                    // a link is a destination
  ['role', 'role'],                    // role="tab" is a destination
  ['aria-expanded', 'ariaExpanded'],   // a disclosure reveals what is already there
  ['aria-controls', 'ariaControls'],   // ditto
  ['type', 'type'],                    // type="submit" with nothing to query by
  ['rel', 'rel'],                      // rel="next" — pagination with no text
  ['aria-label', 'ariaLabel'],         // the only label a bare chevron has
];

for (const file of COLLECTORS) {
  const src = readFileSync(join(HERE, file), 'utf8');

  for (const [attr, key] of FIELDS) {
    test(`${file} collects ${attr}`, () => {
      assert.ok(
        src.includes(`getAttribute('${attr}')`),
        `${file} never reads ${attr}. core/refusals.mjs rules on it, and an absent `
        + 'field reads as "no" rather than "unknown" — so every control this '
        + 'collector reports will be judged as if it did not have one.',
      );
      assert.ok(
        src.includes(`${key}:`),
        `${file} reads ${attr} but does not put it on the descriptor as \`${key}\`. `
        + 'core/refusals.mjs looks it up under that exact name.',
      );
    });
  }

  test(`${file} collects the composition of the form around a control`, () => {
    // The single most consequential field. Without it a lead-capture form whose
    // button says "Search homes near me" is indistinguishable from a search box,
    // and `transmitsToAPerson` — which runs FIRST in mayOperate, before the
    // view-only wording is ever consulted — has nothing to rule on.
    assert.ok(
      src.includes('formInputTypes'),
      `${file} does not report formInputTypes. A button in a form collecting an `
      + 'email, phone number or password transmits whatever its label says, and '
      + 'this is the only field that can tell.',
    );
    assert.ok(
      src.includes("closest('form')"),
      `${file} reports formInputTypes without looking for the enclosing form.`,
    );
  });
}

test('the collectors declare their helpers inside the function they are serialised into', () => {
  // A module-level constant referenced from inside page.evaluate is a
  // ReferenceError at probe time, not a build error: it surfaces as a probe that
  // found nothing, forty seconds into a recording. Every field list above is
  // inline for that reason, so this pins the reason rather than the lists.
  for (const file of COLLECTORS) {
    const src = readFileSync(join(HERE, file), 'utf8');
    assert.ok(
      /(module scope does not exist|ReferenceError|serialised into|runs in the (browser|page)|executes in the page)/i.test(src),
      `${file} lost the note explaining why its field list is inline. The next `
      + 'person to see three copies of the same list will factor it out into a '
      + 'module constant, and it will throw inside the page.',
    );
  }
});
