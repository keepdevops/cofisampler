// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Short / mid / long-term memory for captions and narration.
 *
 * Sibling to learned-cycle.mjs: tour recall stays UI-only; script and voiceover
 * call this module. Lexical only — same retrieve stack as knowledge/, no
 * embeddings. Spec: docs/superpowers/specs/2026-09-10-dialogue-memory-rag-design.md
 */

import { bareLabel } from '../plan/refusals.mjs';
import { tokenise } from '../../data/knowledge/retrieve.mjs';
import {
  loadLearned, saveLearned, loadAllLearned, loadPatternsDoc, savePatternsDoc,
} from '../../data/learned-store.mjs';

export const PHRASE_CAP = 200;
export const CLAIM_CAP = 80;
export const AVOID_LIMIT = 24;
export const STOCK_BAN_LIMIT = 40;

const ASSERT_RE = /\b(opens?|shows?|starts?|runs?|creates?|deploys?|connects?|saves?|launches?|sends?|builds?|writes?|reads?|lists?|adds?|removes?|edits?|sets?|gets?|lives?|holds?|keeps?)\b/i;
const TRANSITION_RE = /^(next|back|then|now|here|there|continue|again)[,.]?\s/i;

/** Normalised compare/dedupe key shared with retrieval tokenisation. */
export function phraseKey(text) {
  return tokenise(bareLabel(String(text ?? ''))).join(' ');
}

export function createWorkingSet() {
  return { said: new Set(), claims: new Set(), lines: [] };
}

/**
 * Record a line into the in-run working set (RAM only).
 * @returns ws
 */
export function noteLine(ws, { text, kind, beatId, screen } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw || !ws) return ws;
  const key = phraseKey(raw);
  if (!key) return ws;
  ws.said.add(key);
  if (kind === 'claim') ws.claims.add(key);
  ws.lines.push({
    text: raw,
    kind: kind || 'narration',
    beatId: beatId || null,
    screen: screen || null,
  });
  return ws;
}

/**
 * True when `text` contains or is contained by a prior said line (or high
 * trigram overlap). Same spirit as heuristic.mjs's in-pass said Set.
 */
export function echoes(ws, text) {
  const key = phraseKey(text);
  if (!key || !ws?.said?.size) return false;
  if (ws.said.has(key)) return true;
  for (const prior of ws.said) {
    if (prior.includes(key) || key.includes(prior)) return true;
    if (trigramOverlap(prior, key) >= 0.72) return true;
  }
  return false;
}

function grams3(s) {
  const flat = phraseKey(s).replace(/\s+/g, '');
  const out = new Set();
  for (let i = 0; i + 3 <= flat.length; i++) out.add(flat.slice(i, i + 3));
  return out;
}

function trigramOverlap(a, b) {
  const A = grams3(a);
  const B = grams3(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const g of A) if (B.has(g)) hit += 1;
  return hit / Math.max(A.size, B.size);
}

/**
 * Soft check: null, or { against } when the line negates a known claim.
 * Caller may rewrite once then allow — wrong blocks are worse than misses.
 */
export function contradict(ws, text, pack = {}) {
  const key = phraseKey(text);
  if (!key) return null;
  const pool = [
    ...[...(ws?.claims || [])],
    ...(pack.claims || []).map(phraseKey).filter(Boolean),
  ];
  const neg = /\b(never|not|doesn't|does not|cannot|can't|won't|no longer)\b/i.test(String(text));
  if (!neg) return null;
  for (const claim of pool) {
    if (!claim) continue;
    // Share content words beyond stopwords — "deploy starts swarm" vs "deploy never starts"
    const ct = new Set(claim.split(' ').filter((w) => w.length > 2));
    const tt = key.split(' ').filter((w) => w.length > 2);
    const shared = tt.filter((w) => ct.has(w)).length;
    if (shared >= 2) return { against: claim };
  }
  return null;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function runIdNow() {
  return new Date().toISOString();
}

function evict(map, cap) {
  while (Object.keys(map).length > cap) {
    const entries = Object.entries(map).sort((a, b) => {
      const da = String(a[1].lastUsed || '');
      const db = String(b[1].lastUsed || '');
      if (da !== db) return da < db ? -1 : 1;
      return (a[1].uses || 0) - (b[1].uses || 0);
    });
    delete map[entries[0][0]];
  }
}

/** Mutate store: upsert a phrase by normalised key. */
export function observePhrase(store, o = {}) {
  const text = String(o.text ?? '').trim();
  const key = phraseKey(text);
  if (!key) return store;
  if (!store.phrases || typeof store.phrases !== 'object') store.phrases = {};
  const at = o.at || today();
  const prev = store.phrases[key];
  store.phrases[key] = {
    text: prev?.text || text,
    kind: o.kind === 'caption' ? 'caption' : (o.kind === 'claim' ? 'claim' : 'narration'),
    beatId: o.beatId ?? prev?.beatId ?? null,
    screen: o.screen ?? prev?.screen ?? null,
    runId: o.runId || prev?.runId || runIdNow(),
    uses: (prev?.uses || 0) + 1,
    lastUsed: at,
  };
  evict(store.phrases, PHRASE_CAP);
  return store;
}

export function observeClaim(store, o = {}) {
  const text = String(o.text ?? '').trim();
  const key = phraseKey(text);
  if (!key) return store;
  if (!store.claims || typeof store.claims !== 'object') store.claims = {};
  const at = o.at || today();
  const prev = store.claims[key];
  store.claims[key] = {
    text: prev?.text || text,
    source: o.source || prev?.source || 'narration',
    screen: o.screen ?? prev?.screen ?? null,
    runId: o.runId || prev?.runId || runIdNow(),
    uses: (prev?.uses || 0) + 1,
    lastUsed: at,
  };
  evict(store.claims, CLAIM_CAP);
  return store;
}

/**
 * Deterministic claim extraction. Unsure → null (phrase only).
 * @returns {{ text, source }} | null
 */
export function maybeClaim(text, digest = {}, stockBan = []) {
  const raw = String(text ?? '').trim();
  if (!raw || TRANSITION_RE.test(raw)) return null;
  const key = phraseKey(raw);
  if (!key) return null;
  for (const stem of stockBan) {
    if (stem && key.includes(phraseKey(stem))) return null;
  }
  if (!ASSERT_RE.test(raw)) return null;

  const tokens = new Set();
  for (const b of digest.buttons || []) {
    const label = typeof b === 'string' ? b : b?.text;
    for (const t of tokenise(label)) tokens.add(t);
  }
  for (const h of digest.headings || []) for (const t of tokenise(h)) tokens.add(t);
  for (const t of digest.tabs || []) for (const w of tokenise(t)) tokens.add(w);

  const helpList = Array.isArray(digest.help)
    ? digest.help
    : Object.entries(digest.help || {}).map(([label, text]) => ({ label, text }));
  for (const h of helpList) {
    for (const t of tokenise(h?.label)) tokens.add(t);
  }
  const words = key.split(' ');
  const hitToken = words.some((w) => w.length > 2 && tokens.has(w));
  if (!hitToken) return null;

  let source = 'narration';
  for (const h of helpList) {
    if (h?.text && trigramOverlap(raw, h.text) >= 0.35) {
      source = 'help';
      break;
    }
  }
  if (source !== 'help') {
    for (const h of digest.headings || []) {
      if (words.some((w) => tokenise(h).includes(w) && w.length > 3)) {
        source = 'heading';
        break;
      }
    }
  }
  return { text: raw, source };
}

function rankPhrases(phrases = {}) {
  return Object.values(phrases)
    .filter((p) => p?.text)
    .sort((a, b) => {
      const kindScore = (p) => (p.kind === 'narration' ? 2 : 1);
      const score = (p) => (p.uses || 1) * (1 + (p.lastUsed || '').length * 0.01) + kindScore(p);
      return score(b) - score(a);
    });
}

/**
 * Mid/long pack for writers. Does not write disk.
 * @returns {{ avoid: string[], claims: string[], stockBan: string[] }}
 */
export function recallDialogue(name, opts = {}) {
  const store = loadLearned(name, opts);
  const doc = loadPatternsDoc(opts);
  // A take never counts its own script against itself. Without this, undoing a
  // `script --from-take` and running it again lost every line it had written —
  // the first run remembered them, and the writer then avoided its own words.
  // Lines from OTHER scripts still count: that is what the memory is for.
  const own = (r) => !!opts.exceptRun && r?.runId === opts.exceptRun;
  const phrases = Object.fromEntries(
    Object.entries(store.phrases || {}).filter(([, r]) => !own(r)));
  const avoid = rankPhrases(phrases)
    .slice(0, opts.limit ?? AVOID_LIMIT)
    .map((p) => p.text);
  const claims = Object.values(store.claims || {})
    .filter((c) => c?.text && !own(c))
    .sort((a, b) => String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')))
    .map((c) => c.text);
  const stockBan = (doc.dialogueStock || [])
    .slice()
    .sort((a, b) => (b.uses || 0) - (a.uses || 0))
    .slice(0, STOCK_BAN_LIMIT)
    .map((s) => s.stem)
    .filter(Boolean);
  return { avoid, claims, stockBan };
}

/**
 * Persist accepted lines. Throws on bad profile name / I/O (fail loudly).
 */
export function rememberDialogue(name, lines = [], opts = {}) {
  const store = loadLearned(name, opts);
  const digest = opts.digest || {};
  const pack = recallDialogue(name, opts);
  const at = today();
  // The take's run id when there is one, so recall can tell this take's own
  // script from earlier ones; otherwise the moment it was remembered.
  const rid = opts.runId || runIdNow();
  let added = 0;
  const notes = [];

  for (const line of lines) {
    const text = String(line?.text ?? '').trim();
    if (!text) continue;
    const kind = line.kind === 'caption' ? 'caption' : 'narration';
    const before = Object.keys(store.phrases || {}).length;
    observePhrase(store, {
      text, kind, beatId: line.beatId, screen: line.screen, at, runId: rid,
    });
    if (Object.keys(store.phrases).length > before
        || store.phrases[phraseKey(text)]?.uses === 1) added += 1;
    else if (store.phrases[phraseKey(text)]) {
      // bump counts as remember activity
    }

    const claim = maybeClaim(text, digest, pack.stockBan);
    if (claim) {
      observeClaim(store, {
        text: claim.text,
        source: claim.source,
        screen: line.screen,
        at,
        runId: rid,
      });
    }
  }

  saveLearned(store, opts);

  const all = loadAllLearned(opts);
  const stock = deriveDialoguePatterns(all, { minApps: opts.minApps });
  const doc = loadPatternsDoc(opts);
  savePatternsDoc({ patterns: doc.patterns, dialogueStock: stock }, opts);

  return { store, added, notes };
}

/** Clear phrases + claims only; leave tour UI lessons intact. */
export function forgetDialogue(name, opts = {}) {
  const store = loadLearned(name, opts);
  store.phrases = {};
  store.claims = {};
  saveLearned(store, opts);
  return store;
}

/**
 * Cross-app stock stems from phrase n-grams.
 * @param stores  learned stores
 * @param opts { minApps = 3 }
 */
export function deriveDialoguePatterns(stores = [], opts = {}) {
  const minApps = Number.isFinite(opts.minApps) ? opts.minApps : 3;
  const byStem = new Map(); // stem → { apps: Set, uses }

  for (const store of stores) {
    const app = store?.app || '?';
    for (const rec of Object.values(store?.phrases || {})) {
      const words = phraseKey(rec?.text).split(' ').filter(Boolean);
      for (let n = 3; n <= 5; n++) {
        for (let i = 0; i + n <= words.length; i++) {
          const stem = words.slice(i, i + n).join(' ');
          if (!stem) continue;
          // Skip pure UI unigrams glued — keep multi-word marketing mush
          let entry = byStem.get(stem);
          if (!entry) {
            entry = { apps: new Set(), uses: 0 };
            byStem.set(stem, entry);
          }
          entry.apps.add(app);
          entry.uses += rec.uses || 1;
        }
      }
    }
  }

  return [...byStem.entries()]
    .filter(([, v]) => v.apps.size >= minApps)
    .map(([stem, v]) => ({
      stem,
      apps: v.apps.size,
      uses: v.uses,
    }))
    .sort((a, b) => b.uses - a.uses || a.stem.localeCompare(b.stem))
    .slice(0, STOCK_BAN_LIMIT);
}

/**
 * After apply: strip narrations that echo earlier lines in this video.
 * Returns { beats, notes }.
 */
export function stripEchoNarration(beats = []) {
  const ws = createWorkingSet();
  const notes = [];
  const out = beats.map((b) => {
    const next = { ...b };
    const caption = typeof next.caption === 'string' && next.caption.trim() ? next.caption : null;
    if (typeof next.narration === 'string' && next.narration.trim()) {
      // Checked against EARLIER beats only, and before this beat's own caption
      // is noted. Noting the caption first made every narration that expands
      // its caption — "Deploy" → "Deploy pushes the build to staging." — read
      // as an echo, because echoes() treats containment as repetition. That is
      // the pattern the writers are asked for, and it was being thrown away.
      if (echoes(ws, next.narration)) {
        notes.push(`${next.id}: narration echoed an earlier line — dropped (caption remains)`);
        delete next.narration;
      } else if (caption && phraseKey(next.narration) === phraseKey(caption)) {
        // Saying the caption aloud adds nothing: spokenText already falls back
        // to the caption when there is no narration.
        notes.push(`${next.id}: narration only restates its caption — dropped (caption remains)`);
        delete next.narration;
      } else {
        noteLine(ws, {
          text: next.narration, kind: 'narration', beatId: next.id, screen: next.chapter,
        });
      }
    }
    if (caption) {
      noteLine(ws, { text: caption, kind: 'caption', beatId: next.id, screen: next.chapter });
    }
    return next;
  });
  return { beats: out, notes, lines: ws.lines };
}
