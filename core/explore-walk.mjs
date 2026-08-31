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

import { probePage } from './probe.mjs';
import { digestEvidence } from './evidence.mjs';
import { signature } from './explore.mjs';
import { isAdvance, isPlaceName, pickAdvance, FORBIDDEN, collectNav } from './explore-nav.mjs';
import { optionTargets } from './explore-options.mjs';

/**
 * Press the advance control, if the screen has one.
 *
 * @returns the step taken ({ selector, text }) or null
 */
export async function pressAdvance(page, settleMs, refuse = [], tried = []) {
  const candidates = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
    };
    return Array.from(document.querySelectorAll('button, [role="button"], a'))
      .filter((el) => visible(el) && !el.disabled)
      .map((el) => ({
        text: (el.innerText || '').split('\n')[0].replace(/\s+/g, ' ').trim(),
        tag: el.tagName.toLowerCase(),
      }))
      .filter((c) => c.text);
  });

  const hit = pickAdvance(candidates, tried, refuse);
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
export async function pressForward(page, settleMs, refuse = [], tried = [], opts = {}) {
  let targets = [];
  try {
    targets = await page.evaluate(collectNav, { allCards: !!opts.wide });
  } catch {
    return null;   // a page mid-navigation; the caller simply stops here
  }
  const done = new Set(tried.map((t) => String(t).toLowerCase()));
  const hit = targets.find((t) => t.kind === 'forward'
    // --explore-all-cards: isPlaceName additionally lets a payoff verb (Edit,
    // Launch, ...) through as a destination, so a screen behind it gets toured.
    // Off by default: collectNav already excludes those from `forward` there.
    && (!opts.wide || isPlaceName(t.text, { wide: true }))
    && !done.has(String(t.text).toLowerCase())
    && !FORBIDDEN.test(t.text)
    && !refuse.some((r) => String(t.text).toLowerCase().includes(String(r).toLowerCase())));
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
  const found = [];
  const steps = [...base.steps];
  let room = budget;

  while (room > 0) {
    // Then a lone button naming a destination. This used to be the LLM's job
    // alone, which meant deep exploration did nothing at all on a machine with
    // no model configured — and the application this was written for is exactly
    // that shape: Configure Agents → Workspace Prompt, one button, no verb.
    let step = await pressAdvance(page, settleMs, refuse, steps.map((x) => x.text));
    if (!step) {
      step = await pressForward(
        page, settleMs, refuse, steps.map((x) => x.text), { wide: !!opts.exploreAllCards });
    }

    if (!step && opts.useLLM) {
      const here = await probePage(page, { url: page.url(), settleMs: 0, log: () => {} });
      const { chooseNext } = await import('./navigate.mjs');
      const { collectControls, performDecision } = await import('./explore-llm.mjs');
      const decision = await chooseNext({
        digest: digestEvidence(here),
        controls: await page.evaluate(collectControls),
        tried: steps.map((s) => s.text),
        refuse,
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

    const probe = await probePage(page, { url: page.url(), settleMs: 0, log: () => {} });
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
    if (opts.offerTargets) {
      const viaSteps = [...steps, step];
      const rawNav = await page.evaluate(collectNav, opts.navOpts || {});
      opts.offerTargets(rawNav, { fromHere: true, viaSteps });
      opts.offerTargets(optionTargets(probe), { fromHere: true, viaSteps });
    }

    steps.push(step);
    found.push({
      name: probe.copy?.h1?.[0] || step.text,
      kind: 'deep',
      url: page.url(),
      selector: step.selector,
      text: step.text,
      steps: [...steps],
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
  const CLICKABLE = 'button, [role="button"], a, [role="tab"]';
  const found = [];
  const steps = [];
  // Steps at the end of a route that opened no new screen. "Launch" is the
  // example: pressing it starts work in place, so there is no screen to hang it
  // on — but it is the whole point of the route and must still be filmed.
  let tail = [];

  for (const wanted of route) {
    const label = String(wanted).trim();
    if (!label) continue;

    if (!isAdvance(label, refuse) && FORBIDDEN.test(label)) {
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

    const probe = await probePage(page, { url: page.url(), settleMs: 0, log: () => {} });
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
    found.push({
      name: probe.copy?.h1?.[0] || label,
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

