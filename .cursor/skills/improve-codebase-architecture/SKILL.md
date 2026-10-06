---
name: improve-codebase-architecture
description: Make a slice of this codebase easier for an agent to work in
disable-model-invocation: true
---

---
description: Make a slice of this codebase easier for an agent to work in
---

Look at the area I name (or the working diff if I name none) and make it easier
to work in — for a person and for an agent, which want the same things here.

Report what you find before changing anything. Then apply the fixes I agree to.

Look for these, in this order:

**1. Knowledge that exists twice.** The worst defect in this codebase's history
was a hand-written copy of the action list in `doctor.mjs` that went stale the
moment new actions were added — `capture` ran them, `doctor` called them unknown.
Find every list, table or set that restates something already derivable, and
derive it instead. `flags.mjs` is the CLI's single source of truth; `builtin.mjs`
is the action set's; `OPTIONS` is the browser's allowlist.

**2. Rules that cannot be tested.** A refusal buried inside a function that needs
a browser is a rule nobody verifies. Find the decision, pull it out as a pure
function taking plain objects, and leave the I/O on the far side. `vetChoice`,
`judgeTarget`, `fitToTarget` and `applyScript` are the shape to aim for.

**3. Silent failure paths.** Anything that catches and continues, drops a value,
clamps a bad input, or falls back to a default without saying so. Every one of
those has produced a wrong video here at some point: a quietly substituted voice,
a stale narration that truncated a render, a length that missed its target
without a word. Make it refuse and name the fix.

**4. Trust without a check.** Stages hand off through `work/`. Anything that
reads a file another stage wrote should verify it belongs to this run before
using it — beat ids, a duration, a `degapped` flag. Find the reads that do not.

**5. Comments that say what, not why.** A comment restating the line below it is
noise. A comment explaining why the obvious version was wrong is the reason
nobody reintroduces it. Delete the first kind; add the second where a guard looks
over-careful without one.

**6. Modules doing two jobs.** Files here are split near ~300 lines, and the
split usually falls out naturally: rules from driving (`explore-nav` from
`explore`), one screen from the whole video (`plan-screen` from `plan`), the
registry from the router (`server-apps` from `server`). If a file needs two
sentences to describe, it is two files.

Two constraints on the work itself:

- **Behaviour must not change.** This is a refactor. If you find a bug, report it
  separately rather than fixing it inside the move.
- **Verify by running, not by reading.** Moving code by line ranges has silently
  dropped a `return` here — valid syntax, passing tests, a handler that reported
  a conflict and then did the work anyway. After any move: `npm test`, and
  exercise the path for real.
