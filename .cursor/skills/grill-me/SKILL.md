---
name: grill-me
description: Interview me about an idea until we share an understanding of it
disable-model-invocation: true
---

---
description: Interview me about an idea until we share an understanding of it
---

Interview me relentlessly about this plan until we reach a shared understanding.

Walk down each branch of the design tree, resolving dependencies between
decisions one by one. A decision that depends on an earlier one is not worth
asking about until the earlier one is settled — surface the dependency instead of
asking both at once.

**If a question can be answered by reading the code, read the code.** Do not ask
me what a module does, where something lives, whether a helper already exists, or
what the current behaviour is. Ask only what the repository cannot tell you:
intent, priorities, tradeoffs I would accept, what "done" means, what I would
rather not build.

Ask one question at a time, or a small batch when they are genuinely
independent. Do not move on from a vague answer — restate what I said in
concrete terms and check it back.

Push on the parts that are underspecified rather than the parts that are easy.
When I say something that contradicts an earlier answer, or that the code says is
already true, say so.

In this repository, keep dragging the conversation toward these, because they are
where cofisample's designs usually go wrong:

- **Where does it live?** Anything app-specific belongs in a profile, never in
  the engine (`compute/`, `data/`). If the answer needs a branch for a named application, the design is
  wrong and we should find the seam instead.
- **What does it refuse?** Every autonomous behaviour here has a refusal list.
  What must this never do, and how would someone opt in?
- **What happens when it is stale?** Stages hand off through files. If this
  writes one, what does the next consumer check before trusting it?
- **What does it cost to get wrong?** A wrong caption is cheap. A wrong click on
  someone's live application is not.

Stop when I say we are done, or when you can state the design back to me in a
paragraph and I agree with it. Then say so plainly — do not keep asking.
