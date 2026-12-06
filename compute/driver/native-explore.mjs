// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Touring an application that has no URL.
 *
 * `compute/explore/explore.mjs` is the browser's explorer and cannot be reused here — not
 * because of its `page.` calls but because of its notion of IDENTITY.
 * `page.url()` is how it knows a click went somewhere new and `page.goto()` is
 * how it gets back. A native ImGui application has neither.
 *
 * What it has instead is a bridge reporting a FLAT list of whatever is on
 * screen this frame. A menu's contents do not exist in that payload until the
 * menu is open, so exploring is not "go to a place" — it is press something,
 * look again, and compare.
 *
 * ── Identity is the set of ImGuiIDs ───────────────────────────────────────
 *
 * NOT `signature()` from explore.mjs, which is counts (`n('buttons')`,
 * `n('checkboxes')`) plus a `copy.h1` a native probe does not have. Two menus
 * holding two items each produce the identical count signature, so the second
 * would be discarded as "nowhere new" — silently, which is the expensive kind.
 * ImGuiIDs are unique by construction, which is the same property that made
 * them the answer to the selector-identity bug in `imgui.mjs`.
 *
 * ── Nothing here knows what the application is ────────────────────────────
 *
 * There is no rule about menu bars, no y-coordinate threshold, no list of
 * labels. Anything pressable is pressed, and whether it revealed a screen is
 * decided by the diff. A branch naming a widget would be the same mistake as a
 * branch in the engine naming an application.
 */

import { mayOperate } from '../plan/refusals.mjs';
import { digestEvidence } from '../explore/evidence.mjs';
import { screenName } from '../explore/explore-screen.mjs';

/** Two menu bar items, then their contents. Deeper is a settings dialog. */
export const DEFAULT_MAX_DEPTH = 2;
export const DEFAULT_MAX_SCREENS = 12;

/** Every kind of control a press can reveal — the same list effectOf diffs. */
const KINDS = ['buttons', 'checkboxes', 'tabs', 'inputs', 'radios', 'selects', 'ports'];

/**
 * What is on screen, as a set of selectors.
 *
 * Counting buttons alone would miss a menu whose contents are entirely toggles,
 * which is most View menus.
 */
export function idsOf(probe) {
  return new Set(KINDS.flatMap((k) => (probe?.[k] || []).map((c) => c.selector)));
}

/** Every control on this probe, in one list, in the order the bridge gave. */
const controlsOf = (probe) => KINDS.flatMap((k) => probe?.[k] || []);

/**
 * Tour a native application through a driver surface.
 *
 * @param surface { probe(), press(control), escape() } — injected so the whole
 *        walk is testable over plain objects, with no app and no window server.
 * @param opts { maxDepth, maxScreens, refuse, name, log }
 * @returns { screens, skipped } — screens[0] is always home, and each carries
 *          { name, kind, url, selector, probe, digest }, the shape planTour
 *          already reads.
 */
export async function exploreNative(surface, opts = {}) {
  const log = opts.log || (() => {});
  const refuse = opts.refuse || [];
  const maxDepth = opts.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxScreens = opts.maxScreens ?? DEFAULT_MAX_SCREENS;

  const home = await surface.probe();
  const homeIds = idsOf(home);
  const screens = [{
    name: opts.name || 'Home',
    kind: 'home',
    url: null,              // A native screen has no URL, and says so rather
    selector: null,         // than carrying a misleading one.
    probe: home,
    digest: digestEvidence(home),
  }];
  const skipped = [];
  // What this walk found out about individual controls, in the shape
  // learned.mjs folds into a store. Refused controls are absent on purpose:
  // they were never pressed, so there is nothing to have learned — and
  // recording them would let a refusal reinforce itself into permanence.
  const lessons = [];
  const taken = new Set([screens[0].name]);
  // Keyed by id set, so the same menu reached twice is not filmed twice.
  const seen = new Set([[...homeIds].sort().join(',')]);

  await walk(home, 1);
  // `tail` is exploreApp's forward flow — the run-through a --deep browser tour
  // films after the screens. There is no native equivalent yet, and returning
  // it empty states that, rather than leaving planTour's `|| []` to cover for a
  // field this explorer forgot.
  return { screens, skipped, lessons, tail: [] };

  /**
   * One control, one outcome per walk — the LAST word wins.
   *
   * aigui's Debug window both revealed a screen and then could not be recovered
   * from, so it earned an `ok` and an `unrecoverable` in one pass. Keeping both
   * let whichever was read first decide, and the first is the flattering one.
   * A control that cost the walk its place is a trap whatever it showed on the
   * way in.
   */
  function learn(control, outcome) {
    const at = lessons.findIndex((l) => l.selector === control.selector);
    const lesson = { label: control.text, selector: control.selector, outcome };
    if (at === -1) lessons.push(lesson);
    else lessons[at] = lesson;
  }

  async function walk(from, depth) {
    if (depth > maxDepth) return true;
    // Where to come back to after each press — the screen we are ON, not home.
    // Coming back to home from inside a submenu closes the parent menu too, and
    // the next control on this screen is then no longer there to press.
    const fromIds = idsOf(from);

    for (const control of controlsOf(from)) {
      if (screens.length >= maxScreens) return true;

      // A disabled control films as a press that did nothing.
      if (control.disabled) continue;

      // The single question every path asks, and the reason there is no list
      // in this file: refusals.mjs owns the whole list, and matches on
      // bareLabel so "⏻ Quit" cannot walk past /^quit/.
      const may = mayOperate(control.text, refuse);
      if (!may.ok) {
        skipped.push(may.reason);
        continue;
      }

      await surface.press(control);
      const after = await surface.probe();

      const key = [...idsOf(after)].sort().join(',');
      const appeared = [...idsOf(after)].filter((s) => !idsOf(from).has(s));

      if (appeared.length && !seen.has(key)) {
        seen.add(key);
        const name = screenName(after, { text: control.text }, taken);
        taken.add(name);
        screens.push({
          name,
          // 'route' is load-bearing, not decorative. planTour turns
          // `sequential` on only when every screen past home is 'route' or
          // 'deep'; any other kind makes plan-screen emit a "back to the start"
          // beat with `action: goto`, and a goto with no url throws at capture
          // on an application that has no URL to go back to.
          kind: 'route',
          url: null,
          selector: control.selector,
          // How this screen was reached — and the only thing that opens the
          // menu its beats are about. plan-screen reads `steps` in preference
          // to a url ("STEPS WIN over a URL") precisely for applications whose
          // screens do not have distinct URLs. Without it, a null url reads as
          // "same place as home" and the menu's beats are planned with nothing
          // that opens the menu: they can only fail, and the tour still reports
          // success. Found by running it against aigui.
          // The rect travels with the step so plan.mjs can tell that a screen's
          // press is the SAME PHYSICAL CONTROL as the step that reached it. One
          // control can present two identities — macOS Calculator's clear key is
          // "Clear" with input and "All Clear" without, with a different
          // accessibility id for each — so matching on the label alone missed it
          // and the press was a guaranteed no-op.
          steps: [{ selector: control.selector, text: control.text, rect: control.rect }],
          probe: after,
          digest: digestEvidence(after),
        });
        log(`  · ${name} (${appeared.length} control(s) appeared)`);
        learn(control, 'ok');

        if (!(await walk(after, depth + 1))) return false;
      } else if (!appeared.length) {
        // Ranked later next time, never refused: a press that changes nothing
        // on screen may still have started the work the video is about.
        learn(control, 'inert');
      }

      if (!(await backTo(fromIds, control))) {
        learn(control, 'unrecoverable');
        return false;
      }
    }
    return true;
  }

  /**
   * Back to where we started, or stop the whole tour.
   *
   * There is no goto. Escape dismisses ImGui menus and popups — the same shim
   * verb capture already relies on, and for the same reason: state carries
   * over, and a run that left the View menu open made the NEXT run's click on
   * View close it, which is a real change, so verification passed while the
   * video showed a menu shutting.
   *
   * Escape is not enough on its own. Measured against aigui: three Escapes
   * left all four LLM menu items on screen, and only clicking the menu bar
   * item a SECOND time closed it — which is how an ImGui menu bar behaves.
   * Without that fallback the walk stops at the first menu on such an app and
   * the one-screen tour reads as a cofisample bug.
   *
   * When neither gets home the walk stops rather than exploring on from a state
   * nobody can name. Same reasoning as refusing logout: a short tour is
   * recoverable, and a tour that wandered films the wrong thing at every later
   * beat and reports success.
   *
   * @param target the id set to get back to — the screen this press left
   * @param opener the control that was pressed, re-pressed to undo it
   */
  async function backTo(target, opener) {
    const same = (now) => now.size === target.size && [...now].every((s) => target.has(s));

    // Cheapest first: most presses reveal nothing and leave the screen exactly
    // as it was, and sending Escape at those would close the menu we are
    // partway through filming.
    if (same(idsOf(await surface.probe()))) return true;

    await surface.escape();
    if (same(idsOf(await surface.probe()))) return true;

    if (opener) {
      await surface.press(opener);
      if (same(idsOf(await surface.probe()))) return true;
    }

    skipped.push(
      `stopped exploring after "${opener?.text ?? 'a press'}": neither Escape nor `
      + 'pressing it again put the screen back as it was, and a tour that '
      + 'continues from an unknown state films the wrong thing at every later '
      + 'beat without failing. Hold it back with '
      + `--refuse "${opener?.text ?? '<label>'}" to explore past it.`);
    return false;
  }
}
