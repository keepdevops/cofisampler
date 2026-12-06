---
name: to-spec
description: Write the understanding we already reached up as a spec
disable-model-invocation: true
---

---
description: Write the understanding we already reached up as a spec
---

Write up the understanding we reached in this conversation as a spec.

**Do not interview me.** The grilling already happened — synthesise what is
already here. If something genuinely was not settled, write it under Open
questions rather than asking.

Steps:

1. **Explore the repo first**, so the spec is grounded in the code as it is
   rather than as it was described. Name the modules that will change.
2. **Sketch the seams the feature will be tested at**, and check they match what
   I expected. In this repo the seam is almost always a pure function — the
   rules of a refusal, the arithmetic of a fit, the shape of a merge — with the
   browser or the network on the far side of it. If the design has no such seam,
   say so: it means the feature can only be tested by running it, and that is
   worth knowing before it is built.
3. **Write the spec** and save it to `docs/specs/<slug>.md`.

Use this shape:

```markdown
# <title>

## Why
The problem, in the terms someone hitting it would use. What is wrong today.

## User stories
As a <who>, I want <what>, so that <why>.
One per behaviour. These are the spec — the rest is support.

## Behaviour
What it does. What it refuses to do, and how someone opts in.
What it says when it cannot proceed.

## Seams
Where this is tested without a browser, a network or an API key.
What is left that can only be verified by running it.

## Touches
The modules that change, and what each one becomes responsible for.
Anything that must stay out of the engine (`compute/`, `data/`) because it is app-specific.

## Open questions
Only what genuinely was not settled.
```

Keep it short enough to read in one sitting. A spec nobody finishes is a spec
nobody follows.
