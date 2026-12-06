---
name: tdd
description: Drive the change test-first, from the refusals inward
disable-model-invocation: true
---

---
description: Drive the change test-first, from the refusals inward
---

Build this test-first.

1. **Write the failing test before the code.** Run it and show me it fails for
   the reason you intended — a test that passes before the feature exists is
   testing nothing.
2. **Write the smallest code that passes it.**
3. **Run the whole suite**, not just the new file. `npm test`.
4. Repeat.

Start with the **refusals**, not the happy path. In this repo the valuable tests
are the ones that pin what cofisample will not do: a control it will not press, a
selector a writer cannot set, a length it will not silently miss, a stale file it
will not trust. A rule you cannot test is a rule you do not have.

Then the arithmetic, then the merge, then the happy path.

Test at the pure seam. `vetChoice`, `fitToTarget`, `applyScript`, `beatSeconds`,
`summariseApp` and their neighbours take plain objects and return plain objects
precisely so a browser, an API key and a network are never needed to know whether
the rule holds. If a test needs any of those three, the seam is in the wrong
place — move it before writing the test.

Name tests as sentences about behaviour, the way the existing ones read:
`'a leading emoji cannot sneak a label past the refusal rules'`, not
`'test bareLabel'`. When a test exists because something actually broke, say so
in a comment — that sentence is why nobody deletes it later.

Do not weaken a failing assertion to make it pass. If a test is wrong, say which
one and why, and change it deliberately.

Finish by stating what the suite does **not** cover for this change — anything in
`ui/web/*.js`, anything inside `page.evaluate`, anything needing a live app — and
run that part for real before calling it done.
