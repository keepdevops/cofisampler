// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The LLM-guided half of the walk.
 *
 * explore.mjs finds screens by recognising SHAPES — a nav element, a tab role, a
 * grid of sibling buttons, a vocabulary of advancing verbs. Every one of those
 * is a pattern somebody thought to write down, and applications keep inventing
 * ones nobody did: an advance control that says "Let's go", a picker made of
 * rows, a screen whose next step is to type something first.
 *
 * This runs after the pattern pass, spends whatever screen budget is left, and
 * asks a model what a person would do next.
 *
 * It is a separate module for two reasons: explore.mjs is already at its size
 * budget, and — more usefully — this makes the LLM strictly additive. Delete
 * this file and cofisample still tours applications; it just sees fewer of them.
 */

import { probePage } from './probe.mjs';
import { signature, screenName } from './explore-screen.mjs';
import { digestEvidence } from './evidence.mjs';
import { chooseNext } from './navigate.mjs';
import { optionControls, pickOption } from './explore-options.mjs';
import { collectorArgs, assertComplete } from './descriptor.mjs';

/** Labels a model may choose from. Everything visible and clickable, named. */
/* c8 ignore start — executes in the page, not under the test runner */
export function collectControls({ attrs, readerSrc, visibleSrc, coveredSrc, deepQuerySrc } = {}) {
  // The FOURTH collector, and the one whose output the model gets to choose
  // from. It emitted `{ label, kind, tag }` — three keys — so on a site we do
  // not own every control the navigator proposed reached mayOperate as a bare
  // label and was judged by the verb list, which is the polarity flip again on
  // the one path where a model is doing the proposing. `unknown` found it.
  const ATTRS = attrs;
  const clean = (s) => (s || '').split('\n')[0].replace(/\s+/g, ' ').trim();
  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();
  const covered = new Function(`return (${coveredSrc})`)();
  // Rebuilt the same way; the definition lives in compute/explore/page-helpers.mjs.
  // `document.querySelectorAll` stops at every shadow boundary, and a Bokeh
  // or Panel app puts every widget behind one.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const q = (sel) => {
    try { return deepQueryAll(document, sel); } catch { return []; }
  };

  // Same reader as every other collector: a loop over the list it was handed,
  // naming no field. See compute/explore/descriptor.mjs.
  // Both halves or neither. `attrs || []` used to be the fallback here, which is
  // the silent failure this module exists to end: an empty list reads every
  // element as having no structure at all, and no structure reads as "no".
  if (!attrs?.length || !readerSrc) {
    throw new Error('collectControls: build the arguments with collectorArgs() — '
      + 'attrs and readerSrc travel together or the descriptors come back empty');
  }
  // The shared reader, rebuilt from the source that arrived with the arguments.
  // It cannot be imported — this whole body is serialised into a realm with no
  // modules — so it is handed over as text and rebuilt here in one line.
  // `new Function` survives the target site's CSP: Playwright evaluates through
  // the DevTools protocol, which is exempt. `driver.mjs csp` pins that.
  const readControl = new Function(`return (${readerSrc})`)();

  const out = [];
  const seen = new Set();
  const add = (el, kind) => {
    // `covered` asked here rather than reported, because this collector hands
    // the model a menu to CHOOSE from: a control behind a modal proposed as a
    // destination is a navigation that cannot happen.
    if (!visible(el) || el.disabled || covered(el)) return;
    const label = clean(el.innerText || el.getAttribute('aria-label') || el.placeholder);
    if (!label || label.length > 60 || seen.has(label)) return;
    seen.add(label);
    // `label` is this path's name for it; `text` is the schema's. Both, because
    // navigate.mjs maps one to the other and the structural rules read the rest.
    out.push({ label, kind, ...readControl(el, ATTRS, { text: label }) });
  };

  for (const el of q('button, [role="button"]')) add(el, 'button');
  for (const el of q('a[href]')) add(el, 'link');
  for (const el of q('[role="tab"]')) add(el, 'tab');
  for (const el of q('input[type="text"], input:not([type]), textarea')) {
    add(el, 'input');
  }
  for (const el of q('select, [role="combobox"], [role="listbox"]')) {
    add(el, 'select');
  }
  return out.slice(0, 30);
}
/* c8 ignore stop */

/** Click or type what the navigator chose. Shared with explore.mjs's deep walk. */
export async function performDecision(page, decision, settleMs) {
  const { control } = decision;
  const CLICKABLE = 'button, [role="button"], a, [role="tab"]';

  if (decision.action === 'type') {
    const field = page.locator('input[type="text"], input:not([type]), textarea').first();
    await field.fill(decision.text || '', { timeout: 8000 });
    await page.waitForTimeout(settleMs);
    return { selector: control.tag, text: decision.text, action: 'type' };
  }

  if (decision.action === 'select' || control.kind === 'option') {
    await pickOption(page, {
      selector: control.selector,
      text: control.label,
      option: control.label,
    });
    await page.waitForTimeout(settleMs);
    return {
      selector: control.selector,
      text: control.label,
      action: 'selectOption',
      option: control.label,
    };
  }

  // Scoped to clickables: a bare text match hits any node containing the string,
  // including a <style> rule that happens to mention it.
  await page.locator(CLICKABLE).filter({ hasText: control.label }).first().click({ timeout: 8000 });
  await page.waitForTimeout(settleMs);
  return { selector: control.tag, text: control.label, action: 'click' };
}

/**
 * Walk further, guided by a model.
 *
 * @param page  a live page; it is returned to `startUrl` before each attempt so
 *              one dead end does not strand the rest of the walk
 * @param opts { startUrl, budget, settleMs, seen, tried, visited, knowledge,
 *               llm, config, engines, log }
 * @returns { screens, skipped } — screens carry the same shape explore.mjs
 *          produces, including the `steps` a capture must replay to get there
 */
export async function walkWithLLM(page, opts = {}) {
  const log = opts.log || (() => {});
  const settleMs = opts.settleMs ?? 1500;
  const seen = opts.seen || new Set();
  const screens = [];
  const skipped = [];
  // Names already in use — the screens the pattern pass reached — so a screen
  // found here under the same h1 is named for the control that reached it.
  const names = new Set(opts.visited || []);
  // Seeded with whatever the pattern pass already pressed, so the model spends
  // its budget on what the patterns could NOT see.
  const tried = [...(opts.tried || [])];

  let budget = Math.max(0, Number(opts.budget ?? 0));
  if (budget === 0) return { screens, skipped };

  // Each attempt starts from the same place, so the model is always choosing
  // from a screen it has been told about rather than from wherever the last
  // attempt happened to land.
  while (budget > 0) {
    try {
      if (page.url() !== opts.startUrl) {
        await page.goto(opts.startUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(settleMs);
      }
    } catch {
      break;   // the app went away; the pattern pass's screens still stand
    }

    const here = await probePage(page, { url: page.url(), settleMs: 0, log: () => {} });
    const controls = assertComplete([
      ...await page.evaluate(collectControls, collectorArgs()),
      ...optionControls(here),
    ], 'explore-llm.mjs collectControls()');

    const decision = await chooseNext({
      // What earlier tours of this app learned. It widens what the model is
      // TOLD; vetChoice still decides what may be done with the answer.
      knowledge: opts.knowledge,
      // Grows as the model finds screens, so a learned flow is matched against
      // where this tour actually got to, not only where the pattern pass did.
      visited: [...(opts.visited || []), ...screens.map((s) => s.name)],
      digest: digestEvidence(here),
      controls,
      tried,
      refuse: opts.refuse || [],
      llm: opts.llm,
      config: opts.config,
      engines: opts.engines,
      log,
    });

    if (!decision.ok) {
      if (decision.reason && decision.action !== 'done') skipped.push(decision.reason);
      break;
    }

    tried.push(decision.control.label);

    let step;
    try {
      step = await performDecision(page, decision, settleMs);
    } catch (err) {
      skipped.push(`${decision.control.label} — could not be used (${String(err.message).split('\n')[0]})`);
      continue;
    }

    const probe = await probePage(page, { url: page.url(), settleMs: 0, log: () => {} });
    const sig = signature(probe);
    if (seen.has(sig)) {
      skipped.push(`${decision.control.label} — led somewhere already toured`);
      continue;
    }
    seen.add(sig);

    const name = screenName(probe, { text: decision.control.label }, names);
    names.add(name);
    screens.push({
      name,
      kind: 'llm',
      url: page.url(),
      selector: step.selector,
      text: step.text,
      steps: [step],
      probe,
      digest: digestEvidence(probe),
    });
    log(`  + found by model: ${decision.control.label}`);
    budget -= 1;
  }

  return { screens, skipped };
}
