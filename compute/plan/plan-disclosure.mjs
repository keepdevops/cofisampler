// @ts-check
// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
import { operable } from '../explore/descriptor.mjs';
import { mayOperate } from './refusals.mjs';

/**
 * The press that has to come BEFORE a press on a control inside a menu.
 *
 * The probe reads whatever is on the page, and the explorer leaves menus open:
 * it probed a Workspace screen with the ⟲ Prompt History dropdown expanded, so
 * the sessions inside it were planned as presses like any other button. In
 * capture the menu was closed — a planned reload had closed it — and the beat
 * failed with "nothing matches button.cf-sessions__item". A control that
 * exists, one press away.
 *
 * `behind` is written by readControl in the page: the label and aria-controls
 * of the expanded disclosure the control sits inside. Matched here against the
 * same probe's controls, and matched STRICTLY — exactly one expanded control,
 * by aria-controls or by label. The wrong toggle closes the menu we want, so a
 * guess fails worse than a refusal.
 *
 * The opener is vetted like any press. Pressing a refused control in order to
 * reach a permitted one is pressing the refused control.
 *
 * @param {any} control             the press being planned
 * @param {any[]} all               every control the same probe saw, unfiltered
 * @param {{ refuse?: string[], kind?: string }} [opts]
 * @returns {{ opener: any, refused?: undefined } | { opener: null, refused: string }}
 */
export function openerFor(control, all = [], { refuse = [], kind = 'own-app' } = {}) {
  const behind = control?.behind;
  if (!behind) return { opener: null };
  const name = control.text || control.selector;
  const menu = behind.text || behind.ariaControls || 'an unlabelled control';
  const refusal = (why) => ({
    opener: null,
    refused: `not pressed: "${name}" is behind a menu opened by "${menu}", and ${why}`,
  });

  const matches = all.filter((b) => b !== control && b.ariaExpanded === 'true' && (
    (behind.ariaControls && b.ariaControls === behind.ariaControls)
    || (behind.text && b.text === behind.text)));
  if (matches.length === 0) {
    return refusal('the probe saw nothing open that opens it');
  }
  if (matches.length > 1) {
    return refusal(`${matches.length} open controls answer to it — pressing the wrong one would close the menu`);
  }
  const [opener] = matches;
  if (!operable(opener)) return refusal('that control cannot be pressed (disabled or covered)');
  const verdict = mayOperate(opener, { refuse, kind });
  // Same stop as pickButtons: an opener cofisample cannot read is a broken
  // collector, never a quiet skip.
  if (verdict.unknown) throw new Error(`plan: ${verdict.reason}`);
  if (!verdict.ok) return refusal(`that control is refused: ${verdict.reason}`);
  return { opener };
}
