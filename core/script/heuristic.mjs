/**
 * The offline writer: dialogue from the page's own words, no API key.
 *
 * This is not a language model and does not pretend to be one. What it does is
 * the thing the old hardcoded captions never did — quote the application.
 * "This is the part that matters." becomes "Everything lives under Projects."
 * because the probe saw a nav item called Projects.
 *
 * It is the default for a reason: it is free, offline, deterministic, and its
 * output is checkable by eye against the evidence it was given. The cloud
 * writer produces better prose; this one produces prose you can trust without
 * reading the app yourself.
 *
 * Every line falls back to the beat's existing caption when the evidence has
 * nothing to say, so a page that reveals little is left alone rather than
 * given confident sentences about nothing.
 */

export const name = 'heuristic';

export function available() {
  return true;    // nothing to configure and nothing to fail
}

export function unavailableReason() {
  return 'always available';
}

/** Trim to a whole word, so a caption never ends mid-syllable. */
function clip(text, max) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[,;:.\s]+$/, '');
}

/** A sentence, however the source punctuated it. */
const sentence = (text) => {
  const s = String(text).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // An ellipsis already ends the sentence — appending a full stop after one
  // gives "amount….", which a TTS engine reads as a stumble.
  return /[.!?…]["')\]]?$/.test(s) ? s : `${s}.`;
};

/** The first of several candidates that actually has content. */
const first = (...xs) => xs.find((x) => typeof x === 'string' && x.trim().length > 0) || null;

/**
 * What to call this application in prose. Prefers the brand over the document
 * title, because a title is regularly "Dashboard · Acme" and no one says that.
 */
function productName(d, fallback) {
  if (d.brand) return clip(d.brand, 32);

  // Titles are commonly "Page — Product" or "Product | Page". Neither half is
  // reliably the product, but the shortest one almost never is the page — and
  // a compound title beats the h1, which inside an application names the SCREEN
  // ("Projects") far more often than the product.
  const parts = String(d.title || '').split(/\s+[|·—––-]\s+/)
    .map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    // Shortest wins, and on a tie the LAST one does: "Page · Product" is the
    // overwhelmingly common ordering, so when the halves are the same length
    // the trailing half is the better bet.
    const best = parts
      .map((text, i) => ({ text, i }))
      .sort((a, b) => (a.text.length - b.text.length) || (b.i - a.i))[0];
    return clip(best.text, 32);
  }

  // logoAlt before h1: inside an application the h1 names the SCREEN
  // ("Choose Coordinator") far more often than the product.
  const raw = first(d.logoAlt, d.h1?.[0], d.headings?.[0], d.title, fallback);
  return raw ? clip(raw, 32) : null;
}

/** The one sentence that best says what this app is for. */
function pitch(d) {
  return first(d.description, d.lede, d.emptyState);
}

/**
 * Write one beat.
 *
 * @returns { caption?, narration?, typeText? } — only the fields evidence
 *          supports. An empty object means "leave this beat alone", which
 *          applyScript reports rather than silently skipping.
 */
function writeBeat(beat, d, ctx) {
  const { product, headings, isFirst, isLast } = ctx;

  if (beat.action === 'hold' && (isFirst || isLast)) {
    const what = pitch(d);
    // The caption is left alone when the beat already has one: on a title plate
    // the headline is the chapter and the caption is the tagline beneath it, and
    // replacing that with the product name prints the same word twice.
    const caption = beat.currentCaption ? null : product;
    return {
      ...(caption ? { caption: clip(caption, 52) } : {}),
      // The opening card carries the pitch; the closing one stays silent, so
      // the video ends on the picture instead of trailing off mid-sentence.
      narration: isLast ? false : (what && product
        ? sentence(`${product}. ${clip(what, 180)}`)
        : (what ? sentence(clip(what, 200)) : false)),
    };
  }

  if (beat.action === 'hover') {
    const topic = first(headings[0], d.nav?.[0]);
    if (!topic) return {};
    // This screen's OWN sentence, when it has one. Across a multi-screen tour
    // the positional fallback repeats — "the heart of X" on every screen reads
    // as a template, which is exactly what this writer exists to stop being.
    const what = pitch(d);
    return {
      caption: clip(topic, 52),
      narration: what
        ? sentence(clip(what, 180))
        : sentence(`This is ${clip(topic, 60)}${product ? `, inside ${product}` : ''}`),
    };
  }

  if (beat.action === 'click') {
    const what = beat.target || d.buttons?.[0];
    if (!what) return {};
    return {
      caption: clip(`One click: ${what}.`, 52),
      narration: sentence(`${clip(what, 40)} — one click, and it is done`),
    };
  }

  if (beat.action === 'tabTo') {
    const where = beat.target || d.tabs?.[0];
    if (!where) return {};
    return {
      caption: clip(`And under ${where}?`, 52),
      narration: sentence(`There is more under ${clip(where, 40)}`),
    };
  }

  if (beat.action === 'type') {
    const prompt = d.placeholders?.[0];
    if (!prompt) return {};
    // The app's own placeholder is a better demo query than a greeting: it is
    // literally the input its authors expect it to handle. The verb and the
    // trailing ellipsis belong to the placeholder, though, not to the query —
    // "Search invoices…" is an instruction; "invoices" is what a person types.
    // "Search invoices by client" → "invoices by client" reads as a query.
    // "Ask the coordinator team anything" → "the coordinator team anything"
    // does not: a determiner after the verb means the rest is a sentence
    // fragment, not something a person would type into a box.
    const stripped = prompt.replace(/^(search|type|ask|enter|find)\b[\s.…:]*/i, '').trim();
    const query = /^(the|a|an|your|our|it|me|us)\b/i.test(stripped)
      ? prompt.replace(/[\s.…]+$/, '').trim()
      : stripped.replace(/[\s.…]+$/, '').trim();
    return {
      typeText: clip(query || prompt, 60),
      caption: clip(prompt, 52),
      narration: sentence(`Ask it directly — ${clip(prompt, 80)}`),
    };
  }

  if (beat.action === 'scroll') {
    const topic = first(headings[1], headings[0]);
    return {
      caption: topic ? clip(topic, 52) : 'The whole picture.',
      narration: sentence(topic
        ? `${clip(topic, 60)}, end to end`
        : `Everything ${product || 'it'} does, end to end`),
    };
  }

  return {};
}

/**
 * Fit a spoken line into a word budget.
 *
 * Drops whole sentences from the end first: "Ledgerly. Close your books without
 * a spreadsheet." losing its second sentence is still a sentence, whereas the
 * same line cut at the eighth word is a fragment. Only when even the first
 * sentence overruns does it clip, because at that point there is no version
 * that both fits and reads.
 *
 * @returns the fitted line, or '' when the budget cannot hold anything
 */
export function toBudget(text, words) {
  const count = (s) => s.split(/\s+/).filter(Boolean).length;
  if (!Number.isFinite(words) || words <= 0) return '';
  if (count(text) <= words) return text;

  const sentences = String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [text];
  let kept = '';
  for (const s of sentences) {
    if (count(kept + s) > words) break;
    kept += s;
  }
  kept = kept.trim();
  if (kept) return kept;

  // Even one sentence is too long — clip on a word, and mark it as clipped so
  // it does not read as a sentence that simply stopped.
  const clipped = text.split(/\s+/).slice(0, Math.max(1, words)).join(' ')
    .replace(/[,;:.\s]+$/, '');
  return `${clipped}…`;
}

/**
 * Write a script.
 *
 * @param opts { digest, plan, name } — a plan entry may carry `words`, the
 *        budget for that beat's spoken line
 * @returns { lines } in the shape applyScript expects
 */
export async function write(opts = {}) {
  const d = opts.digest || {};
  const plan = opts.plan || [];
  const headings = (d.headings || []).filter((h) => h && h.length >= 3);
  const product = productName(d, opts.name);

  // Per-screen evidence when a tour supplied it, the whole-app digest otherwise.
  // The PRODUCT name stays global — it is the same product on every screen —
  // but the headings a beat talks about must come from the screen it is on.
  const perScreen = opts.digests || {};
  const lines = [];
  // A tour's home screen supplies the pitch to the opening card AND to the
  // first screen's beat, which lands as the same sentence twice, five seconds
  // apart. Saying a line once is the floor for sounding written.
  const said = new Set();

  plan.forEach((beat, i) => {
    const local = perScreen[beat.chapter] || d;
    const localHeadings = local === d
      ? headings
      : (local.headings || []).filter((h) => h && h.length >= 3);

    const patch = writeBeat(beat, local, {
      product,
      headings: localHeadings,
      isFirst: i === 0,
      isLast: i === plan.length - 1,
    });

    if (typeof patch.narration === 'string') {
      // Containment, not equality. The opening card says "Ledgerly. Close your
      // books without a spreadsheet." and the first screen says "Close your
      // books without a spreadsheet." — different strings, same sentence, and
      // an equality check hears them as two lines.
      const key = patch.narration.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ')
        .replace(/\s+/g, ' ').trim();
      const echo = [...said].some((prior) => prior.includes(key) || key.includes(prior));
      // Dropping it is right rather than paraphrasing: with no narration the
      // beat speaks its caption (see subtitles.mjs spokenText), which is the
      // screen's name — short, accurate, and not a repeat.
      if (echo) delete patch.narration;
      else said.add(key);
    }
    // A beat's window sets how much can be said in it. Trimming to whole
    // sentences first keeps the line a line; only a budget too small for even
    // one sentence falls back to clipping mid-thought.
    if (typeof patch.narration === 'string' && Number.isFinite(Number(beat.words))) {
      patch.narration = toBudget(patch.narration, Number(beat.words));
      if (!patch.narration) delete patch.narration;
    }
    if (Object.keys(patch).length > 0) lines.push({ id: beat.id, ...patch });
  });
  return { lines };
}
