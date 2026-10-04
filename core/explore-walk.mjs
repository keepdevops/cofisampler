// @ts-check
/**
 * The two ways of walking forward through an application.
 *
 * `followForward` discovers the next step — the advancing control, or a model's
 * choice. `walkRoute` is told the steps outright. Both produce screens in the
 * shape explore.mjs records, each carrying the clicks a capture must replay to
 * arrive there.
 *
 * Split from explore.mjs so that module stays about opening a browser and
 * deciding what is worth visiting, and these stay about the walking itself.
 */

import { pageHelpers } from './page-helpers.mjs';
import { probePage } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';
import { signature, screenName } from './explore-screen.mjs';
import { isAdvance, isPlaceName, pickAdvance, isForbidden, collectNav } from './explore-nav.mjs';
import { collectorArgs, assertComplete, operable } from './descriptor.mjs';
// The forward pass operates controls, so it imports the refusal list like every
// other path that can — see the note at the top of core/refusals.mjs.
import { mayOperate } from './refusals.mjs';

/**
 * Press the advance control, if the screen has one.
 *
 * @returns the step taken ({ selector, text }) or null
 */
export async function pressAdvance(page, settleMs, refuse = [], tried = [], policy = null) {
  const candidates = await page.evaluate(({ visibleSrc, disabledSrc, coveredSrc, deepQuerySrc }) => {
    // Rebuilt from the source that arrived with the arguments — the definition
    // lives in core/page-helpers.mjs. Eight copies of this had drifted into three
    // variants, two of them missing the aria-hidden guard entirely.
    const visible = new Function(`return (${visibleSrc})`)();
    // The two REPORTED facts, rebuilt the same way. This used to ask
    // `!el.disabled` here and nothing about covering at all — half a judgement,
    // made in the page, where it cannot be tested. A tour of Bootstrap pressed
    // Search, filmed the overlay, then chained forward through the page beneath
    // it: five clicks, each refused by Playwright for the full 15s budget with
    // `DocSearch-Container … intercepts pointer events`.
    //
    // So the page REPORTS both and pickAdvance decides, which is the same
    // division every other collector keeps — and `disabled()` asks five
    // questions where `el.disabled` asked one, including the <fieldset disabled>
    // case that never touches the control itself.
    const disabled = new Function(`return (${disabledSrc})`)();
    const covered = new Function(`return (${coveredSrc})`)();
    // Rebuilt the same way; the definition lives in core/page-helpers.mjs.
    // The forward walk CLICKS what this returns, so a page whose controls
    // live in shadow roots offered it nothing to press at all.
    const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
    return deepQueryAll(document, 'button, [role="button"], a')
      .map((el) => /** @type {HTMLElement & { disabled?: boolean }} */ (el))
      .filter((el) => visible(el))
      .map((el) => {
        const lines = (el.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
        let text = lines[0] || '';
        // The corridor arrow is often its own line ("Workspace Prompt" / "→").
        // First-line-only made isAdvance miss it, so pressAdvance never moved.
        if (lines[1] && /^[→\-–—]+$/.test(lines[1])) text = `${text} ${lines[1]}`;
        return {
          text: text.replace(/\s+/g, ' ').trim(),
          tag: el.tagName.toLowerCase(),
          disabled: disabled(el),
          covered: covered(el),
        };
      })
      .filter((c) => c.text);
  }, pageHelpers());

  const hit = pickAdvance(candidates, tried, policy);
  if (!hit) return null;

  // Scoped to things that are actually clickable. A bare getByText matches ANY
  // node containing the string — including a <style> rule in <head> whose CSS
  // mentions it, which is what this hit on the first attempt.
  const CLICKABLE = 'button, [role="button"], a';
  try {
    await page.locator(CLICKABLE).filter({ hasText: hit.text }).first().click({ timeout: 8000 });
  } catch {
    return null;   // it moved or is covered; not worth failing the tour over
  }
  await page.waitForTimeout(settleMs);
  return { selector: hit.tag, text: hit.text };
}


/**
 * Press a lone button that names a PLACE, if the screen has one.
 *
 * The fallback when no advancing verb is present. "Workspace Prompt" is the
 * live example — a destination, not an act, so no vocabulary of verbs was ever
 * going to contain it. collectNav's `forward` kind recognises it by the absence
 * of a leading verb, which is the same test read from the other side.
 *
 * @returns the step taken ({ selector, text }) or null
 */
export async function pressForward(
  page, settleMs, refuse = [], tried = [], policy = null, wide = false,
) {
  let targets = [];
  try {
    targets = assertComplete(
      await page.evaluate(collectNav, { ...collectorArgs(), allCards: wide }),
      'explore-nav.mjs collectNav()',
    );
  } catch {
    return null;   // a page mid-navigation; the caller simply stops here
  }
  const done = new Set(tried.map((t) => String(t).toLowerCase()));
  const hit = targets.find((t) => (t.kind === 'forward' || t.kind === 'card')
    && isPlaceName(t.text)
    && !done.has(String(t.text).toLowerCase())
    && !isForbidden(t.text)
    && !refuse.some((r) => String(t.text).toLowerCase().includes(String(r).toLowerCase()))
    // The forward pass presses without consulting refusals.mjs anywhere else in
    // this function; on a site we do not own that is how "Get started" gets
    // pressed and a signup funnel gets filmed.
    && mayOperate(t, policy || { refuse, kind: 'own-app' }).ok
    // Policy is not reachability. mayOperate answers "should this be pressed";
    // a place-named button under an open overlay passes every one of its rules
    // and still cannot be clicked. collectNav has always reported both facts on
    // every target — nothing read them until a chain walked under a modal.
    && operable(t));
  if (!hit) return null;

  try {
    await page.locator('button, [role="button"], a').filter({ hasText: hit.text })
      .first().click({ timeout: 8000 });
  } catch {
    return null;
  }
  await page.waitForTimeout(settleMs);
  return { selector: hit.selector, text: hit.text };
}

/**
 * Keep going forward from here.
 *
 * The star-shaped walk — home, one step in, back to home — shows an application's
 * BREADTH. Plenty of the interesting parts are only reachable through DEPTH: a
 * wizard's third page, the screen you land on after choosing something twice.
 * Cofiswarm is the case in point: Choose Coordinator → Configure Agents →
 * Workspace Prompt is three screens deep and none of it is linked from the front.
 *
 * At each step it asks, in order:
 *   1. is there an advancing control? (the vocabulary, plus any --refuse labels)
 *   2. failing that, does a model know? (only when one is configured)
 *
 * Step 2 is what handles a forward control named for its DESTINATION rather than
 * the act of going there — "Workspace Prompt" is not a verb and no list of verbs
 * was ever going to contain it.
 *
 * @returns the screens found, each carrying every step needed to reach it
 */
export async function followForward(page, base, opts) {
  const { settleMs, refuse, seen, log, budget } = opts;
  const policy = { refuse: refuse || [], kind: opts.kind || 'own-app' };
  const found = [];
  // Clicks counted from where base's route starts. Without a route, base's own
  // steps from the front door, as before.
  const start = opts.baseRoute || { from: null, steps: base.steps };
  const steps = [...start.steps];
  // Recorded on each screen when its clicks do not start at the front door;
  // plan-screen.mjs loads it before replaying them.
  const stepsFrom = start.from && start.from !== opts.homeUrl ? { stepsFrom: start.from } : {};
  let room = budget;
  // Names already in use, so a deeper screen under the same h1 is named for
  // the control that reached it — see screenName. A copy: this walk keeps
  // every screen it names, the caller's set is not ours to write.
  const names = new Set(opts.taken || []);

  while (room > 0) {
    // Destinations first (Workspace Prompt →), then corridor verbs (Continue).
    // Advance-first clicked Save / Launch on the current screen and never left.
    let step = await pressForward(
      page, settleMs, refuse, steps.map((x) => x.text), policy, !!opts.exploreAllCards);
    if (!step) step = await pressAdvance(page, settleMs, refuse, steps.map((x) => x.text), policy);

    if (!step && opts.useLLM) {
      const here = await probePage(page, { url: page.url(), settleMs: 0, kind: opts.kind, log: () => {} });
      const { chooseNext } = await import('./navigate.mjs');
      const { collectControls, performDecision } = await import('./explore-llm.mjs');
      const decision = await chooseNext({
        digest: digestEvidence(here),
        controls: assertComplete(
          await page.evaluate(collectControls, collectorArgs()),
          'explore-llm.mjs collectControls()',
        ),
        tried: steps.map((s) => s.text),
        refuse,
        kind: opts.kind,
        llm: opts.llm,
        config: opts.llmConfig,
        engines: opts.engines,
        log,
      });
      if (decision.ok) {
        try {
          step = await performDecision(page, decision, settleMs);
        } catch { step = null; }
      }
    }

    if (!step) break;

    const probe = await probePage(page, { url: page.url(), settleMs: 0, kind: opts.kind, log: () => {} });
    const sig = signature(probe);
    if (seen.has(sig)) {
      // The current-step button is still an "advance" in the DOM. Clicking it
      // is a no-op; breaking here never reaches the real next screen.
      steps.push(step);
      continue;
    }
    seen.add(sig);

    // Feed this screen's own breadth back to the outer queue. A screen reached
    // by depth-first still has a tab strip or a picker of its own — without
    // this, whatever's only visible from HERE (a "History" link behind a tab
    // that itself only got reached this way) is never queued at all, because
    // this screen's signature is now `seen` and the outer loop's own copy of
    // it — the one whose arrival would normally trigger this exact offer — is
    // skipped as already toured.
    //
    // The caller reads the nav (through readNav, so the descriptors are proven
    // whole) and queues it with the route here. Only the clicks this walk added
    // are passed; the caller knows how it reached `base`.
    if (opts.offerFrom) {
      await opts.offerFrom(probe, [...steps.slice(start.steps.length), step]);
    }

    steps.push(step);
    const name = screenName(probe, step, names);
    names.add(name);
    found.push({
      name,
      kind: 'deep',
      url: page.url(),
      selector: step.selector,
      text: step.text,
      steps: [...steps],
      ...stepsFrom,
      probe,
      digest: digestEvidence(probe),
    });
    log(`  + deeper: ${step.text}`);
    room -= 1;
  }
  return found;
}


/**
 * Walk a route you named, in order.
 *
 * Discovery — patterns or a model — finds *a* way through an application. When
 * you already know the way, that is the wrong tool: a 7B will pick a defensible
 * next step that is not the one your demo needs, and no prompt reliably fixes
 * that. `--path "Orchestrator,Configure Agents,Workspace Prompt"` says it
 * outright, and the walk becomes deterministic.
 *
 * Labels are matched leniently (case, decoration, partial) because nobody
 * should have to copy "🚀 Launch Agent Swarm" glyph-perfect from a screenshot.
 * The refusal rules still apply: a step naming something consequential needs it
 * in --refuse too, so a route cannot quietly become a way around them.
 */
export async function walkRoute(page, route, opts) {
  const { settleMs, refuse, seen, log } = opts;
  const policy = { refuse: refuse || [], kind: opts.kind || 'own-app' };
  const CLICKABLE = 'button, [role="button"], a, [role="tab"]';
  const found = [];
  const steps = [];
  // See followForward: the same rule for the same reason.
  const names = new Set(opts.taken || []);
  // Steps at the end of a route that opened no new screen. "Launch" is the
  // example: pressing it starts work in place, so there is no screen to hang it
  // on — but it is the whole point of the route and must still be filmed.
  let tail = [];

  for (const wanted of route) {
    const label = String(wanted).trim();
    if (!label) continue;

    if (!isAdvance(label, refuse, policy) && isForbidden(label)) {
      log(`  ⚠ route step "${label}" is destructive — refused, and the route stops here`);
      break;
    }

    const target = page.locator(CLICKABLE).filter({ hasText: label }).first();
    try {
      await target.click({ timeout: 8000 });
    } catch {
      log(`  ⚠ route step "${label}" was not on the screen — the route stops here`);
      break;
    }
    await page.waitForTimeout(settleMs);

    const probe = await probePage(page, { url: page.url(), settleMs: 0, kind: opts.kind, log: () => {} });
    steps.push({ selector: 'button', text: label });

    const sig = signature(probe);
    if (seen.has(sig)) {
      // A step that changes nothing is part of the route, not a screen: a card
      // that only selects still has to be pressed to reach what follows it.
      log(`  · route: "${label}" (no new screen, kept as a step)`);
      tail.push({ selector: 'button', text: label });
      continue;
    }
    seen.add(sig);
    tail = [];   // a new screen absorbs the steps before it
    const name = screenName(probe, { text: label }, names);
    names.add(name);
    found.push({
      name,
      kind: 'route',
      url: page.url(),
      selector: 'button',
      text: label,
      steps: [...steps],
      probe,
      digest: digestEvidence(probe),
    });
    log(`  + route: ${label}`);
  }
  return { found, tail };
}

