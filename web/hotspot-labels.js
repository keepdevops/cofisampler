/**
 * The text beside each hotspot, and where it goes.
 *
 * Two things made labels unreadable, and they are independent:
 *
 *  1. The label was capped only when it came from the control's TEXT. Anything
 *     unlabelled fell back to its selector uncapped, and a generated
 *     `nth-child` path is 61 characters.
 *  2. Nested elements share a top-left, so `header ⊃ h1` and
 *     `main ⊃ section ⊃ button` put two or three labels on the same pixel.
 *
 * The geometry lives here, apart from the DOM, because that is the half worth
 * testing — and it must be PREDICTED, since whether a label fits has to be
 * decided before anything is put in the document.
 */

/**
 * Predicted width of a rendered label, in CSS px. Measured against the real
 * `.hotlabel` typography — see the test, which carries the numbers.
 */
const CHAR_PX = 6.02;
const PAD_PX = 8;
/** East Asian Wide and Fullwidth, which no monospace face renders at one column. */
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

export function labelWidth(text) {
  let cols = 0;
  for (const ch of String(text ?? '')) cols += WIDE.test(ch) ? 2 : 1;
  return cols * CHAR_PX + PAD_PX;
}

/** Longest label worth showing. Beyond this a name is not read, only obscured. */
const MAX_CHARS = 24;

const clip = (s) => (s.length > MAX_CHARS ? `${s.slice(0, MAX_CHARS - 1)}…` : s);

/**
 * What to call a control.
 *
 * Its own words when it has any. Otherwise the LAST segment of its selector:
 * the ancestry is already visible in the picture, and `title` keeps the full
 * path for anyone who wants it.
 */
export function labelText(item) {
  const words = (item?.text || '').trim();
  if (words) return clip(words.split('\n')[0]);
  const sel = (item?.selector || '').trim();
  if (sel) return clip(sel.split('>').pop().trim());
  const tag = (item?.tag || '').trim();
  return tag ? clip(tag) : null;
}

/** Rendered height of a label: 10px text at line-height 1.4. */
export const LABEL_H = 14;
/** The gap between a label and the box it names. */
export const LABEL_GAP = 4;

const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right
  || a.bottom <= b.top || a.top >= b.bottom);

/**
 * Decide which labels are drawn and where.
 *
 * @param {{box:{left,top,width,height}, text:string|null}[]} entries
 * @param {{width:number,height:number}} frame - the laid-out screenshot, CSS px
 * @returns {{text,left,top,visible}[]} parallel to `entries`.
 *
 * Smallest control wins a contested spot: a button inside a `<section>` is the
 * more useful thing to name, and ranking by area rather than document order is
 * what stops a page-sized landmark claiming the corner every time.
 */
export function placeLabels(entries, frame) {
  const fw = frame?.width, fh = frame?.height;
  // An unknown frame cannot be fitted against — refuse rather than guess one.
  const known = Number.isFinite(fw) && Number.isFinite(fh) && fw > 0 && fh > 0;
  const out = entries.map((e) => ({ text: e.text, left: 0, top: 0, visible: false }));
  const order = entries
    .map((e, i) => ({ e, i, area: (e.box?.width || 0) * (e.box?.height || 0) }))
    // Deterministic: two equally sized boxes must not swap between redraws, so
    // area is only the first key and position settles the rest.
    .sort((a, b) => a.area - b.area
      || (a.e.box?.top || 0) - (b.e.box?.top || 0)
      || (a.e.box?.left || 0) - (b.e.box?.left || 0)
      || a.i - b.i);

  const taken = [];
  for (const { e, i } of order) {
    if (!e.text || !e.box || !known) continue;
    const w = labelWidth(e.text);
    // Above the box, unless there is no room above.
    const above = e.box.top - LABEL_GAP - LABEL_H;
    const top = above >= 0 ? above : e.box.top + e.box.height + LABEL_GAP;
    const left = Math.max(0, Math.min(e.box.left, fw - w));
    const rect = { left, top, right: left + w, bottom: top + LABEL_H };
    // Below the frame is no better than on top of the form.
    if (rect.bottom > fh) continue;
    if (taken.some((t) => overlaps(rect, t))) continue;
    taken.push(rect);
    out[i] = { text: e.text, left, top, visible: true };
  }
  return out;
}
