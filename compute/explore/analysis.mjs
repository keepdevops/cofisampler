// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * What a site amounts to, in prose, from the walk that was going to happen anyway.
 *
 * `exploreApp` probes every screen it visits and the planner throws all of it
 * away once the beats exist. For a competitor teardown that discarded material
 * is worth as much as the footage — the screens, what the site calls its own
 * areas, the vocabulary it searches by — and it costs no extra navigation.
 *
 * The most useful section is the last one, and it exists as a side effect
 * rather than as a feature. Third-party mode has to identify every control that
 * would reach a person in order NOT to press it, and that set, written out, is
 * a map of the site's conversion surface. The refusal IS the analysis.
 *
 * Pure: data in, markdown out, no filesystem — so every case is testable, in
 * the same shape as fit.mjs and refusals.mjs.
 *
 * Nothing here knows what kind of business a site is. The sections are shaped
 * by what a probe finds — buttons, tabs, inputs, selects — exactly as every
 * other rule in the engine is, and for the reason stated at the top of
 * compute/plan/refusals.mjs: an industry's vocabulary in a general rule is a branch for
 * a named app wearing a disguise.
 */

import { mayOperate } from '../plan/refusals.mjs';
import { workBoost } from '../plan/refusals-score.mjs';
import { effectWords } from '../pipeline/effect.mjs';

/** Nothing found is said out loud, so "empty" and "broken" cannot look alike. */
const NONE = '— none —';

const lines = (items) => (items.length ? items.join('\n') : NONE);

/**
 * A control's label, or an honest stand-in — never a blank bullet.
 *
 * aria-label second, because a search box's words live there far more often
 * than in its text, and "(unlabelled)" tells a reader nothing about what a site
 * searches by — which is most of why the vocabulary section exists.
 */
const label = (c) => String(c?.text || '').trim()
  || String(c?.ariaLabel || '').trim()
  || '(unlabelled)';

/**
 * A cell that cannot break the row it sits in.
 *
 * Titles really do contain pipes — "Homes for sale in Austin, TX | Fixture
 * Listings" split its row and shifted every column after it.
 */
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Has at least one letter or digit: a chevron is not the name of an area. */
const named = (s) => /[\p{L}\p{N}]/u.test(String(s || ''));

function screenTable(screens) {
  if (!screens.length) return NONE;
  const rows = screens.map((s) => {
    const p = s.probe || {};
    return `| ${cell(s.name || '(unnamed)')} | ${cell(p.title)} | ${cell(p.url)} |`;
  });
  return ['| Screen | Title | URL |', '|---|---|---|', ...rows].join('\n');
}

/** The site's own words for its areas — tabs first, then nav-shaped buttons. */
function navigation(screens) {
  const seen = new Set();
  for (const s of screens) {
    for (const t of s.probe?.tabs || []) {
      const name = label(t);
      // A pagination chevron is a control, not an area of the site. It earns
      // its place in the beats; it tells a reader nothing here.
      if (name !== '(unlabelled)' && named(name)) seen.add(name);
    }
  }
  return lines([...seen].map((n) => `- ${n}`));
}

/**
 * The highest-scoring control on each screen — REPORTED, not pressed.
 *
 * Deliberately independent of whether the tour was allowed to press it: on a
 * third-party site the CTA is usually the one thing that is refused, and that
 * is precisely what a reader wants to know about a competitor.
 */
function primaryCta(screens) {
  const out = [];
  for (const s of screens) {
    const buttons = (s.probe?.buttons || []).filter((b) => !b.disabled);
    if (!buttons.length) continue;
    const best = [...buttons].sort((a, b) => workBoost(b.text || '') - workBoost(a.text || ''))[0];
    out.push(`- **${s.name || '(unnamed)'}** — ${label(best)}`);
  }
  return lines(out);
}

/** What the site lets you ask it: free text, options, and toggles. */
function vocabulary(screens) {
  const out = [];
  for (const s of screens) {
    const p = s.probe || {};
    for (const i of p.inputs || []) out.push(`- text — ${label(i)}`);
    for (const sel of p.selects || []) {
      const options = (sel.options || []).filter(Boolean);
      out.push(`- select — ${label(sel)}${options.length ? `: ${options.join(', ')}` : ''}`);
    }
    for (const c of p.checkboxes || []) out.push(`- toggle — ${label(c)}`);
    for (const r of p.radios || []) out.push(`- choice — ${label(r)}`);
  }
  return lines(out);
}

/**
 * Every control the policy would not operate, with the reason it gave.
 *
 * Asked of `mayOperate` rather than recorded during the walk, so this reports
 * the CURRENT policy over the controls actually seen. A reason that no longer
 * matches the code would be worse than no section at all.
 */
function conversionSurface(screens, policy) {
  const out = [];
  const seen = new Set();
  for (const s of screens) {
    for (const b of s.probe?.buttons || []) {
      const verdict = mayOperate(b, policy);
      if (verdict.ok) continue;
      const key = `${s.name}|${label(b)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`- **${label(b)}** (${s.name || '(unnamed)'}) — ${verdict.reason}`);
    }
  }
  return lines(out);
}

/** What the app was seen to do. Empty is said, so "none" and "broken" differ. */
function capabilityTable(capabilities = []) {
  if (!capabilities.length) {
    return '_None recorded yet — navigation appears after a tour, payoff effects after '
      + '`cofisample script --from-take`._';
  }
  return ['| Where | Does | Effect |', '|---|---|---|',
    ...capabilities.map((c) => {
      // The thing first, then the modifiers it was seen with: "launch swarm (agent)".
      const does = [c.verb, c.noun ?? (c.object || null)].filter(Boolean).join(' ')
        + (c.variants?.length ? ` (${c.variants.join(', ')})` : '');
      return `| ${c.where || '—'} | ${does} | ${effectWords(c.effect)} |`;
    }),
  ].join('\n');
}

/**
 * @param opts { name, url, screens, skipped, policy, capabilities }
 * @returns markdown
 */
export function analysisMarkdown({ name, url, screens = [], skipped = [], policy = {}, capabilities = [] } = {}) {
  const kind = policy.kind || 'own-app';
  return `# ${name || 'site'} — what the walk found

- **Entry:** ${url || '(none)'}
- **Screens toured:** ${screens.length}
- **Press policy:** ${kind}${kind === 'third-party'
    ? ' — only controls that provably change the view were operated' : ''}

## Screens

${screenTable(screens)}

## Navigation

${navigation(screens)}

## Capabilities

${capabilityTable(capabilities)}

## Primary call to action

Reported from what the probe saw. Naming one here does not mean it was pressed —
on a site we do not own it is usually the control that was refused.

${primaryCta(screens)}

## Search and filter vocabulary

${vocabulary(screens)}

## Conversion surface — refused, and why

${conversionSurface(screens, policy)}

## Not visited

${lines([...new Set(skipped || [])].map((s) => `- ${s}`))}
`;
}
