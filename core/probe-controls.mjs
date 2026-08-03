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
export function collectControls(maxPerKind) {
  // Everything this needs is declared INSIDE the function: the body is
  // serialised into the browser, where module scope does not exist.
  const CAP = maxPerKind || 8;

  // The first NON-EMPTY line, not simply the first. A flex-layout
  // `<label><input/> Clear KV after each run</label>` renders the input as its
  // own line, so innerText starts with a blank one — taking line 0 reports every
  // such checkbox as unlabelled, which is most of them in a modern React app.
  const clean = (s) => (s || '').split('\n').map((l) => l.trim()).find(Boolean)
    ?.replace(/\s+/g, ' ').slice(0, 60) || '';

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };

  const sel = (el) => {
    if (el.id && !/^[0-9]/.test(el.id)) return `#${CSS.escape(el.id)}`;
    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
    if (testid) return `[data-testid="${testid}"]`;
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length < 40) return `[aria-label="${aria}"]`;
    // name alone is SHARED across a radio group — `input[name="freq"]` matches
    // all three options. The value attribute is what distinguishes them.
    if (el.name) {
      const v = el.getAttribute('value');
      const tag = el.tagName.toLowerCase();
      return v ? `${tag}[name="${el.name}"][value="${v}"]` : `${tag}[name="${el.name}"]`;
    }
    const cls = (el.className || '').toString().trim().split(/\s+/)
      .filter((c) => c && !/^(is-|has-)/.test(c) && !/\d{3,}/.test(c))[0];
    if (cls) return `${el.tagName.toLowerCase()}.${cls}`;

    // Positional, as a last resort. A bare `<td><input type=checkbox></td>` in
    // a role matrix has no id, name, class or label — nothing to select it by
    // that distinguishes it from its fourteen siblings. Without this the probe
    // reports it and the planner then silently refuses to film it, because a
    // beat cannot be anchored to `null`.
    //
    // Positional selectors are brittle by nature: they break if the table
    // reorders. That is an acceptable trade for a video, and better than being
    // unable to film a whole class of application.
    const row = el.closest('tr');
    if (row && row.parentElement) {
      const rows = Array.from(row.parentElement.children);
      const n = rows.indexOf(row) + 1;
      const scope = row.closest('table');
      const scopeSel = scope && scope.id ? `#${CSS.escape(scope.id)} ` : '';
      if (n > 0) {
        // The type attribute only narrows an <input>. A <select> reports
        // el.type === "select-one" as a DOM PROPERTY with no matching
        // attribute, so `select[type="select-one"]` matches nothing at all.
        const tag = el.tagName.toLowerCase();
        const narrow = tag === 'input' && el.getAttribute('type')
          ? `[type="${el.getAttribute('type')}"]` : '';
        return `${scopeSel}tr:nth-child(${n}) ${tag}${narrow}`;
      }
    }
    return null;
  };

  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.x), y: Math.round(r.y),
      w: Math.round(r.width), h: Math.round(r.height),
    };
  };

  const disabled = (el) => el.disabled === true
    || el.getAttribute('aria-disabled') === 'true'
    || el.hasAttribute('disabled');

  /**
   * A control's LABEL, which is rarely inside the control itself. A checkbox is
   * an empty box; the words belong to a <label for>, an aria-label, a wrapping
   * label, or the text beside it. Without this every checkbox reports "" and a
   * beat about it can say nothing.
   */
  const labelFor = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clean(aria);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = document.getElementById(by);
      if (t) return clean(t.innerText);
    }
    if (el.id) {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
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

  const base = (el, extra) => ({
    selector: sel(el),
    text: labelFor(el) || null,
    tag: el.tagName.toLowerCase(),
    disabled: disabled(el),
    rect: rectOf(el),
    ...extra,
  });

  const take = (nodes, extra) => {
    const out = [];
    const seen = new Set();
    for (const el of nodes) {
      if (!visible(el)) continue;
      const item = base(el, extra ? extra(el) : {});
      // Position joins the key when there is no selector: fifteen unlabelled
      // checkboxes all key on "null|null" and fourteen of them vanish.
      const key = item.selector || item.text
        ? `${item.selector}|${item.text}`
        : `@${item.rect.x},${item.rect.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= CAP) break;
    }
    return out;
  };

  const q = (s) => {
    try { return Array.from(document.querySelectorAll(s)); } catch { return []; }
  };

  // ── Graph ports ───────────────────────────────────────────────────────────
  const PORTS = [
    '.react-flow__handle',            // React Flow
    '[data-handleid]',
    '.rete-socket', '.socket',        // Rete
    '.litegraph .slot',               // LiteGraph
    '.jtk-endpoint',                  // jsPlumb
    '.drawflow .output', '.drawflow .input',  // Drawflow
    '[class*="port"]', '[class*="handle"]', '[class*="connector"]',
  ].join(',');

  /** Which node a port belongs to, so a connection beat can name both ends. */
  const nodeOf = (el) => {
    const node = el.closest(
      '.react-flow__node, .rete-node, .litegraph .node, .drawflow-node, [data-nodeid], [class*="node"]');
    if (!node) return null;
    return clean(node.innerText) || node.getAttribute('data-nodeid') || null;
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

    selects: take([...q('select'), ...q('[role="combobox"]'), ...q('[role="listbox"]')], (el) => ({
      // NOT run through clean(): an option is a VALUE to select by, not display
      // text. clean() caps at 60 characters, and selecting by a truncated label
      // matches nothing — Agent Smith's model paths are 70+ characters, so
      // every one of them timed out. Shortening for a caption happens later,
      // in plan-controls.mjs, where it cannot break the selection.
      options: Array.from(el.options || []).slice(0, 12)
        .map((o) => (o.label || o.text || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean),
      value: el.value ?? null,
    })),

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
      const r = el.getBoundingClientRect();
      // A port is small and roughly square. Without this, every element whose
      // class merely contains "handle" — panel handles, drag bars — is a port.
      return r.width <= 40 && r.height <= 40 && Math.abs(r.width - r.height) <= 12;
    }), (el) => ({
      node: nodeOf(el),
      side: (() => {
        const cls = (el.className || '').toString();
        if (/\b(output|source|out)\b/i.test(cls)) return 'source';
        if (/\b(input|target|in)\b/i.test(cls)) return 'target';
        const pos = (el.getAttribute('data-handlepos') || '').toLowerCase();
        if (pos === 'right' || pos === 'bottom') return 'source';
        if (pos === 'left' || pos === 'top') return 'target';
        return null;
      })(),
    })),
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
  const usable = ports.filter((p) => p.selector && !p.disabled);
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
