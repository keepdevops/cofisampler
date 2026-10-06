// @ts-check
/**
 * The connect dialog is three screens, not one long one.
 *
 * Which panel a step means is decided here, apart from the DOM, because
 * "exactly one panel is visible" is the property worth pinning.
 */

/** Every screen of the dialog, in the order they are walked. */
export const PANELS = {
  probe: '#probeform',
  capture: '#capturestep',
  setup: '#setupstep',
};

/**
 * The step to fall back to. The URL form, not the capture: it is the only one
 * meaningful with no probe behind it, and every other step is reachable from it.
 */
export const DEFAULT_STEP = 'probe';

/**
 * @param {string} step
 * @returns {Object<string, boolean>} panel name → whether it is visible.
 */
export function panelVisibility(step) {
  // hasOwnProperty, not `in`: `'constructor' in PANELS` is true on an object
  // literal, so `in` would accept a step that has no panel and hide all three.
  const chosen = Object.prototype.hasOwnProperty.call(PANELS, step) ? step : DEFAULT_STEP;
  /** @type {Record<string, boolean>} */
  const out = {};
  for (const name of Object.keys(PANELS)) out[name] = name === chosen;
  return out;
}

/**
 * Show one step and hide the rest.
 *
 * `find` is a parameter rather than a hard-wired `document.querySelector` so
 * the sequencing below can be driven without a browser — it is the half that
 * has an ordering contract, and the half a DOM would otherwise hide.
 *
 * `onShow` fires AFTER the panel is visible, which matters: the capture step
 * measures the laid-out width of its screenshot to place hotspots, and a hidden
 * panel measures zero. Drawing before the step is shown produces an empty frame.
 *
 * @returns {string} the step actually shown, which may be the fallback.
 * @param {string} step
 * @param {{ find?: (sel: string) => any, onShow?: (shown: string) => void }} [o]
 */
export function showStep(step, { find = (sel) => document.querySelector(sel), onShow } = {}) {
  const visible = panelVisibility(step);
  for (const [name, sel] of Object.entries(PANELS)) {
    const node = find(sel);
    if (node) node.hidden = !visible[name];
  }
  const shown = Object.keys(visible).find((name) => visible[name]);
  onShow?.(shown);
  return shown;
}
