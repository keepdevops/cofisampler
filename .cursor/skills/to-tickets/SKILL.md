---
name: to-tickets
description: Break a spec into vertical slices with blocking relationships
disable-model-invocation: true
---

---
description: Break a spec into vertical slices with blocking relationships
---

Break this work into tickets.

1. **Gather context** — this conversation, or the spec I point you at.
2. **Explore the code base** before slicing, so the tickets describe real
   modules rather than imagined ones.
3. **Draft vertical slices.**

Each ticket is a **tracer bullet**: a thin slice cutting through every
integration layer, not a horizontal slice of one layer. In cofisample that means a
ticket usually touches a probe or a planner, a pure rule, the CLI flag table, and
a test — and ends with something you can run. "Add the collector" is a horizontal
slice and a bad ticket; "tour recognises checkboxes and films one" is a vertical
one.

Order them so the **unknown unknowns surface first**. The riskiest assumption
should be in ticket one, not ticket six. If the design rests on "the app will let
us click that", the ticket that clicks it goes first.

For each ticket give:

- **Title** — the behaviour, in a line
- **Why** — what it unblocks or de-risks
- **Done when** — observable, not "the code is written". Prefer a command
  someone can run and a result they can see
- **Touches** — the modules
- **Blocked by** — ticket numbers, or nothing

State the blocking relationships explicitly, and keep as many tickets unblocked
as the design honestly allows — parallel agents can only pick up what nothing
blocks.

Flag any ticket that cannot be verified by `npm test` alone, since this repo's
suite does not execute `ui/web/*.js` or anything inside `page.evaluate`. Say what
would have to be run by hand or driven in a browser.

Write them to `docs/tickets/<slug>.md` unless I say otherwise.
