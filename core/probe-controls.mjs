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
  const CAP = maxPerKind || 24;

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
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) <= 0.05) return false;
    // aria-hidden/inert is the author saying this subtree is not for users. A
    // "visually hidden" wrapper clips its children while they keep a full-size
    // box, so they read as visible here and then burn the full 8s actionability
    // budget when something tries to click them. See core/explore-nav.mjs.
    return !el.closest('[aria-hidden="true"], [inert]');
  };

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
      try { m = document.querySelectorAll(s); } catch { return null; }
      return m.length === 1 && m[0] === el ? s : null;
    };

    // Every strategy that proves unique is reported, not just the first. Which
    // of them will still be true at capture time is decided in Node by
    // core/selector-rank.mjs — this cannot import it, because the whole body is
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

  /**
   * What the form around a control collects, if it is in one.
   *
   * The third-party allowlist in core/refusals.mjs rules on this: a button
   * inside a form carrying an email field transmits to a person whatever the
   * button's label says, and the label is the half the site's copywriter
   * controls. Collected for every control because it is two DOM reads, and the
   * alternative is a second probe pass that would have to re-find each element.
   */
  const formTypes = (el) => {
    const form = el.closest('form');
    if (!form) return { inForm: false, formInputTypes: [] };
    const types = new Set();
    for (const i of form.querySelectorAll('input, textarea, select')) {
      const t = i.tagName.toLowerCase() === 'input'
        ? (i.getAttribute('type') || 'text').toLowerCase()
        : i.tagName.toLowerCase();
      types.add(t);
    }
    return { inForm: true, formInputTypes: Array.from(types) };
  };

  const base = (el, extra) => ({
    selectors: sel(el),
    selector: null,
    text: labelFor(el) || null,
    tag: el.tagName.toLowerCase(),
    disabled: disabled(el),
    rect: rectOf(el),
    // Structural identity, for the third-party allowlist in core/refusals.mjs.
    // Always collected, in every mode: the probe does not know which mode will
    // read it, and a field that is only sometimes there is a field every
    // consumer has to guard.
    href: el.getAttribute('href') || null,
    role: el.getAttribute('role') || null,
    // No `|| null` here, deliberately: refusals.mjs tests aria-expanded for
    // PRESENCE, and getAttribute already returns null when it is absent. A
    // fallback to '' would turn "this is a disclosure, currently closed" into
    // "this has no aria-expanded at all".
    ariaExpanded: el.getAttribute('aria-expanded'),
    ariaControls: el.getAttribute('aria-controls') || null,
    type: el.getAttribute('type') || null,
    // rel and aria-label are what make pagination visible. A listings site's
    // next-page control is routinely a bare chevron, so `text` is "›" and no
    // verb list can ever reach it — these two attributes are the only thing
    // that says what it does.
    rel: el.getAttribute('rel') || null,
    ariaLabel: el.getAttribute('aria-label') || null,
    ...formTypes(el),
    ...extra,
  });

  const take = (nodes, extra) => {
    const out = [];
    const seen = new Set();
    for (const el of nodes) {
      if (!visible(el)) continue;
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
        const box = (id && document.getElementById(id)) || el;
        const seen = new Set();
        listed = [];
        for (const o of box.querySelectorAll('[role="option"]')) {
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
      const r = el.getBoundingClientRect();
      // A port is small and roughly square. Without this, every element whose
      // class merely contains "handle" — panel handles, drag bars — is a port.
      return r.width <= 48 && r.height <= 48 && Math.abs(r.width - r.height) <= 24;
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
