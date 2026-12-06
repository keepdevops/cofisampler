// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The controls a walkthrough drives that are not buttons.
 *
 * probe.mjs collects buttons, tabs, text inputs, scrollables and landmarks —
 * which is enough to film a page and nowhere near enough to film someone USING
 * one. Real applications are driven by ticking things, choosing between things,
 * picking from a list, and — in the whole class of tools built on node graphs —
 * dragging a wire from one port to another.
 *
 * Each kind here is reported with the same shape probe.mjs uses (selector, text,
 * tag, disabled, rect) plus whatever that kind needs: a checkbox carries its
 * current state, a select carries its options, a graph port carries the node it
 * belongs to so a beat can name both ends of a connection.
 *
 * ── On graph ports ────────────────────────────────────────────────────────
 *
 * There is no standard for these, so this recognises the handful of libraries
 * that most node editors are actually built on (React Flow, Rete, LiteGraph,
 * jsPlumb, Drawflow, Cytoscape) plus the obvious generic attributes. That is
 * pattern-matching, not understanding: an editor built from scratch will not be
 * found, and for that a profile writes a custom `connect` action. What this
 * buys is that the common case needs no per-app code at all.
 */

/* c8 ignore start — executes in the page, not under the test runner */
export function collectControls(
  { maxPerKind, attrs, readerSrc, visibleSrc, disabledSrc, coveredSrc,
    deepQuerySrc, scopeSrc } = {},
) {
  // Everything this needs is declared INSIDE the function: the body is
  // serialised into the browser, where module scope does not exist. WHICH
  // fields the descriptor carries is the exception — that arrives as `attrs`,
  // because it is knowledge shared with compute/plan/refusals.mjs and three collectors
  // retyping it from memory is what let the third-party policy invert.
  const CAP = maxPerKind || 24;
  const ATTRS = attrs;

  // The first NON-EMPTY line, not simply the first. A flex-layout
  // `<label><input/> Clear KV after each run</label>` renders the input as its
  // own line, so innerText starts with a blank one — taking line 0 reports every
  // such checkbox as unlabelled, which is most of them in a modern React app.
  const clean = (s) => (s || '').split('\n').map((l) => l.trim()).find(Boolean)
    ?.replace(/\s+/g, ' ').slice(0, 60) || '';

  // Rebuilt from the source that arrived with the arguments — the definition
  // lives in compute/explore/page-helpers.mjs. Eight copies of this had drifted into three
  // variants, two of them missing the aria-hidden guard entirely.
  const visible = new Function(`return (${visibleSrc})`)();

  // Both from compute/explore/page-helpers.mjs, rebuilt the same way. Every query and
  // every uniqueness proof below goes through deepQueryAll: a Bokeh 3 widget
  // — so every Panel control — lives inside an open shadow root, where
  // `document.querySelectorAll` finds nothing and reports no error.
  const deepQueryAll = new Function(`return (${deepQuerySrc})`)();
  const scopeOf = new Function(`return (${scopeSrc})`)();

  /**
   * A structural path to `el`, from the nearest ancestor carrying an id.
   *
   * Always unique when it resolves, because every step is an nth-child. Ugly to
   * read and brittle if the page reorders — both acceptable for a video, and
   * far better than the alternative, which is not being able to name the
   * element at all. Walks the real DOM, so the `<tbody>` browsers insert into
   * every `<table>` is included; a hand-written `#t tr:nth-child(2)` is not.
   */
  const path = (el) => {
    const parts = [];
    let node = el;
    while (node && node !== document.body && parts.length < 8) {
      const parent = node.parentElement;
      if (!parent) break;
      const n = Array.from(parent.children).indexOf(node) + 1;
      parts.unshift(`${node.tagName.toLowerCase()}:nth-child(${n})`);
      if (parent.id && !/^[0-9]/.test(parent.id)) {
        parts.unshift(`#${CSS.escape(parent.id)}`);
        break;
      }
      node = parent;
    }
    return parts.length ? parts.join(' > ') : null;
  };

  /**
   * A selector that resolves to THIS element and no other.
   *
   * Every strategy is checked against the document before it is returned. That
   * check is the whole point: a selector which is *present* but not *unique*
   * used to be treated as unique, and two different controls would then produce
   * the same key and collapse into one in `take()`. Four graph handles sharing
   * `.react-flow__handle` became one port — and one port is below the two that
   * `pickConnection` needs, so no connection was ever filmed on a node editor.
   * The same bug hid every column but the first of a role matrix.
   */
  const sel = (el) => {
    const uniq = (s) => {
      if (!s) return null;
      let m;
      try { m = deepQueryAll(document, s); } catch { return null; }
      return m.length === 1 && m[0] === el ? s : null;
    };

    // Every strategy that proves unique is reported, not just the first. Which
    // of them will still be true at capture time is decided in Node by
    // compute/explore/selector-rank.mjs — this cannot import it, because the whole body is
    // serialised into the page where module scope does not exist.
    const out = [];
    const add = (how, token, candidate) => {
      const s = uniq(candidate);
      if (s) out.push({ how, token: token ?? null, selector: s });
    };

    if (el.id && !/^[0-9]/.test(el.id)) add('id', el.id, `#${CSS.escape(el.id)}`);

    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) add('testid', testid, `[data-testid="${testid}"]`);

    // The stable name is often one node UP. Gradio labels a radio option
    // `<label data-testid="MiniLLM-radio-label"><input name="radio-8">`: the
    // input carries only the generated name, and taking it cost 6 beats on
    // 2026-08-10. Three levels, because past that the testid names a section
    // rather than this control.
    let up = el.parentElement;
    for (let i = 0; i < 3 && up && up !== document.body; i += 1) {
      const t = up.getAttribute('data-testid') || up.getAttribute('data-test-id');
      if (t) {
        add('ancestor-testid', t, `[data-testid="${t}"] ${el.tagName.toLowerCase()}`);
        break;
      }
      up = up.parentElement;
    }

    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) add('aria', aria, `[aria-label="${aria}"]`);

    // Node editors identify a port by a data attribute and nothing else: every
    // handle in the graph also carries the same class, so the class route below
    // would yield one selector for the entire canvas.
    for (const attr of ['data-handleid', 'data-handle-id', 'data-portid',
      'data-port-id', 'data-socket', 'data-id']) {
      const v = el.getAttribute(attr);
      if (v) add('port-attr', v, `[${attr}="${v}"]`);
    }
    // name alone is SHARED across a radio group — `input[name="freq"]` matches
    // all three options. The value attribute is what distinguishes them.
    if (el.name) {
      const v = el.getAttribute('value');
      const tag = el.tagName.toLowerCase();
      add('name-value', el.name,
        v ? `${tag}[name="${el.name}"][value="${v}"]` : `${tag}[name="${el.name}"]`);
    }
    const cls = (el.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    if (cls) add('class', null, `${el.tagName.toLowerCase()}.${cls}`);

    // A bare `<td><input type=checkbox></td>` in a role matrix has no id, name,
    // class or label to distinguish it from its fourteen siblings.
    add('path', null, path(el));
    return out;
  };

  const rectOf = (el) => {
    // Same guard as `visible`: a page may override this and return undefined.
    // A zero box is honest here — `take` only uses it to key unlabelled
    // controls apart, and a control we cannot measure is better described at
    // the origin than not described at all.
    const r = el.getBoundingClientRect?.() || { x: 0, y: 0, width: 0, height: 0 };
    return {
      x: Math.round(r.x), y: Math.round(r.y),
      w: Math.round(r.width), h: Math.round(r.height),
    };
  };

  // Rebuilt from the source that arrived with the arguments, never written
  // here. This copy asked three of the five questions the shared one asks, and
  // this is the collector every checkbox, radio and select offer comes from —
  // so a control inside a `<fieldset disabled>` was offered as usable.
  const disabled = new Function(`return (${disabledSrc})`)();
  const covered = new Function(`return (${coveredSrc})`)();

  /**
   * A control's LABEL, which is rarely inside the control itself. A checkbox is
   * an empty box; the words belong to a <label for>, an aria-label, a wrapping
   * label, or the text beside it. Without this every checkbox reports "" and a
   * beat about it can say nothing.
   */
  const labelFor = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    // Looked up in the control's OWN tree, not the document. An id inside a
    // shadow root is invisible from outside it, so both of these resolved to
    // null for every widget in a Panel app — and an unlabelled control has
    // nothing to dedupe on, so they then collapse into one another.
    const scope = scopeOf(el);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = scope.getElementById
        ? scope.getElementById(by)
        : scope.querySelector(`#${CSS.escape(by)}`);
      if (t) return clean(t.innerText);
    }
    if (el.id) {
      const lab = scope.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) return clean(lab.innerText);
    }
    const wrapping = el.closest('label');
    if (wrapping) return clean(wrapping.innerText);
    const own = clean(el.innerText);
    if (own) return own;

    // A checkbox in a TABLE is labelled by its ROW, not by anything near it in
    // the DOM. Permission matrices, feature grids and role pickers are all this
    // shape: a bare <input> in the first cell, and the words in the next one.
    // Without this every such control reports "" — and they then collapse into
    // one another, because an unlabelled control has nothing to dedupe on.
    const cell = el.closest('td, th');
    if (cell) {
      const row = cell.parentElement;
      for (const other of row ? row.children : []) {
        if (other === cell) continue;
        const t = clean(other.innerText);
        if (t) return t;
      }
    }

    // Last resort: the text immediately after it, which is how most hand-rolled
    // checkbox rows are written.
    const next = el.nextElementSibling;
    if (next) return clean(next.innerText);
    return '';
  };

  // All of it or none of it. `attrs || []` used to be the fallback here, which
  // is the silent failure this module exists to end: an empty list reads every
  // element as having no structure at all, and no structure reads as "no".
  // disabledSrc is checked here rather than where it is rebuilt, because
  // `new Function` over undefined does not throw — it hands back a `disabled`
  // that is undefined, and the TypeError then arrives per element, mid-probe.
  if (!attrs?.length || !readerSrc || !disabledSrc || !coveredSrc) {
    throw new Error('collectControls: build the arguments with collectorArgs() — '
      + 'attrs, readerSrc, disabledSrc and coveredSrc travel together or the '
      + 'descriptors come back empty');
  }
  // The shared reader, rebuilt from the source that arrived with the arguments.
  // It cannot be imported — this whole body is serialised into a realm with no
  // modules — so it is handed over as text and rebuilt here in one line.
  // `new Function` survives the target site's CSP: Playwright evaluates through
  // the DevTools protocol, which is exempt. `driver.mjs csp` pins that.
  const readControl = new Function(`return (${readerSrc})`)();

  const base = (el, extra) => ({
    selectors: sel(el),
    selector: null,
    disabled: disabled(el),
    covered: covered(el),
    rect: rectOf(el),
    // Every key in the schema, written by the shared reader. Always collected,
    // in every mode: the probe does not know which mode will read it, and a
    // field that is only sometimes there is a field every consumer has to
    // guard — which is the guard nobody wrote, so absent read as "no".
    ...readControl(el, ATTRS, { text: labelFor(el) || null }),
    ...extra,
  });

  const take = (nodes, extra, opts = {}) => {
    const out = [];
    const seen = new Set();
    for (const el of nodes) {
      if (!opts.evenHidden && !visible(el)) continue;
      const item = base(el, extra ? extra(el) : {});
      // Any candidate works as the identity here: every one of them was proved
      // to match exactly one element, so two distinct controls can never share
      // a candidate string. Ranking happens later, in Node, and must not change
      // which controls are considered distinct.
      const first = item.selectors[0]?.selector || null;
      // Position joins the key when there is no selector: fifteen unlabelled
      // checkboxes all key on "null|null" and fourteen of them vanish.
      const key = first || item.text
        ? `${first}|${item.text}`
        : `@${item.rect.x},${item.rect.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= CAP) break;
    }
    return out;
  };

  const q = (s) => {
    try { return deepQueryAll(document, s); } catch { return []; }
  };

  // ── Graph ports ───────────────────────────────────────────────────────────
  // Split in two, because the halves carry different amounts of evidence.
  // A named library class IS a graph port — nothing else ships them. The
  // generic three are a guess: `[class*="handle"]` is also every column-resize
  // grip in a Tabulator table and the thumb of a range slider, and a Panel
  // dashboard duly reported 24 ports, which is two more than pickConnection
  // needs to plan a connection drag across a data table.
  const PORTS_LIB = [
    '.react-flow__handle',            // React Flow
    '[data-handleid]',
    '.rete-socket', '.socket',        // Rete
    '.litegraph .slot',               // LiteGraph
    '.jtk-endpoint',                  // jsPlumb
    '.drawflow .output', '.drawflow .input',  // Drawflow
  ].join(',');
  const PORTS_GUESS = ['[class*="port"]', '[class*="handle"]', '[class*="connector"]'].join(',');
  const PORTS = `${PORTS_LIB},${PORTS_GUESS}`;

  /** Which node a port belongs to, so a connection beat can name both ends. */
  // Handles are often opacity:0 until hover. visible() treats that as hidden.
  const portShown = (el) => {
    const r = el.getBoundingClientRect?.();
    if (!r || r.width < 4 || r.height < 4) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') return false;
    return !el.closest('[aria-hidden="true"], [inert]');
  };

  const nodeOf = (el) => {
    const NODE = '.react-flow__node, .rete-node, .litegraph .node, .drawflow-node, [data-nodeid], [class*="node"]';
    // [class*=node] also matches cf-node__handle / *-node-handle. Start at
    // the parent so the port is not its own node.
    // No \b: class tokens are often foo__handle, and `_` is a word character.
    const start = /handle|port|connector|socket|slot|endpoint/i
      .test(String(el.className || ''))
      ? el.parentElement
      : el;
    const node = start?.closest(NODE);
    if (!node || node === el) return null;
    const named = clean(node.innerText)
      || node.getAttribute('data-nodeid')
      || node.getAttribute('data-id');
    if (named) return named;
    // Icon-only boxes have empty innerText. That is still a node — returning
    // null here dropped every generic [class*=handle] that was not a named
    // library class, and no connection was ever planned.
    const box = node.getBoundingClientRect?.();
    if (box && (box.width || box.height)) {
      return `node@${Math.round(box.left)},${Math.round(box.top)}`;
    }
    return 'node';
  };

  return {
    checkboxes: take([
      ...q('input[type="checkbox"]'),
      ...q('[role="checkbox"]'),
      ...q('[role="switch"]'),
    ], (el) => ({
      checked: el.checked === true || el.getAttribute('aria-checked') === 'true',
      // A switch is filmed the same way but reads differently in a caption.
      kind: el.getAttribute('role') === 'switch' ? 'switch' : 'checkbox',
    })),

    radios: take([...q('input[type="radio"]'), ...q('[role="radio"]')], (el) => ({
      checked: el.checked === true || el.getAttribute('aria-checked') === 'true',
      // The group is what makes radios meaningful: one beat per GROUP, not one
      // per option, or the video ticks five things that undo each other.
      group: el.name || el.closest('[role="radiogroup"]')?.getAttribute('aria-label') || null,
    })),

    selects: take([...q('select'), ...q('[role="combobox"]'), ...q('[role="listbox"]')], (el) => {
      // Option text is NOT run through clean(): an option is a VALUE to select
      // by, and clean() caps at 60 characters. Selecting by a truncated label
      // matches nothing — a model picker's paths are 70+ characters.
      const optionText = (o) => (o.label || o.text || o.textContent || '')
        .replace(/\s+/g, ' ').trim();
      const native = Array.from(el.options || []).map(optionText).filter(Boolean);
      let listed = native;
      if (!listed.length) {
        const id = el.getAttribute('aria-controls');
        const scope = scopeOf(el);
        const box = (id && (scope.getElementById
          ? scope.getElementById(id)
          : scope.querySelector(`#${CSS.escape(id)}`))) || el;
        const seen = new Set();
        listed = [];
        for (const o of deepQueryAll(box, '[role="option"]')) {
          const t = optionText(o);
          if (!t || seen.has(t)) continue;
          seen.add(t);
          listed.push(t);
          if (listed.length >= 12) break;
        }
      }
      return {
        options: listed.slice(0, 12),
        value: el.value
          || el.getAttribute('aria-valuetext')
          || optionText(el.selectedOptions?.[0] || {})
          || null,
      };
    }),

    /**
     * A port's DIRECTION, normalised to source/target.
     *
     * `data-handlepos` is React Flow's POSITION (top|right|bottom|left), not a
     * direction — reading it as one yields side="right", which matches neither
     * branch of pickConnection and quietly demotes it to guessing. The class is
     * the explicit signal when present; position is the fallback, using the
     * convention every node editor draws with: output on the right or bottom,
     * input on the left or top.
     */
    ports: take(q(PORTS).filter((el) => {
      if (!portShown(el)) return false;
      const r = el.getBoundingClientRect?.();
      if (!r) return false;
      // A port is small and roughly square. Without this, every element whose
      // class merely contains "handle" — panel handles, drag bars — is a port.
      if (!(r.width <= 48 && r.height <= 48 && Math.abs(r.width - r.height) <= 24)) return false;
      // And it belongs to a graph. A named library class is proof on its own;
      // a guessed one has to sit inside something node-shaped, or a table's
      // resize grips become a wiring diagram — a beat that drags one column
      // edge onto another and calls it connecting two nodes.
      return el.matches(PORTS_LIB) || nodeOf(el) !== null;
    }), (el) => ({
      node: nodeOf(el),
      side: (() => {
        const cls = (el.className || '').toString();
        if (/\b(output|source|out)\b/i.test(cls)) return 'source';
        if (/\b(input|target|in)\b/i.test(cls)) return 'target';
        const pos = (el.getAttribute('data-handlepos') || '').toLowerCase();
        if (pos === 'right' || pos === 'bottom') return 'source';
        if (pos === 'left' || pos === 'top') return 'target';
        const host = el.parentElement?.closest(
          '.react-flow__node, .rete-node, .litegraph .node, .drawflow-node, [data-nodeid], [class*="node"]');
        if (host && host !== el) {
          const nr = host.getBoundingClientRect();
          const pr = el.getBoundingClientRect();
          return (pr.left + pr.width / 2) >= (nr.left + nr.width / 2) ? 'source' : 'target';
        }
        return null;
      })(),
    }), { evenHidden: true }),
  };
}
/* c8 ignore stop */

/**
 * Two ports worth wiring together, or null.
 *
 * Pure, so the pairing rule is testable without a browser. Prefers a source and
 * a target on DIFFERENT nodes — connecting a node to itself is legal in most
 * editors and demonstrates nothing.
 *
 * @returns { from, to } or null when there is no sensible pair
 */
export function pickConnection(ports = []) {
  const usable = ports.filter((p) => p.selector && !p.disabled && !p.covered);
  if (usable.length < 2) return null;

  const sources = usable.filter((p) => p.side === 'source');
  const targets = usable.filter((p) => p.side === 'target');

  for (const from of sources) {
    const to = targets.find((t) => !t.node || !from.node || t.node !== from.node);
    if (to) return { from, to };
  }

  // No side information: take the first two on different nodes and let the
  // editor reject it if the direction is wrong. Reported either way.
  const [first] = usable;
  const other = usable.find((p) => p !== first && (!p.node || p.node !== first.node));
  return other ? { from: first, to: other } : null;
}
