/**
 * cofisample profile: coficube — cofidiagrams, PlantUML → Mermaid.
 *
 * Hand-authored after an autonomous tour failed 5 of 19 beats. The tour was not
 * wrong about the controls; it was wrong about the ORDER. Two preconditions
 * this app has and a probe cannot see:
 *
 *   1. The Fix / Convert panel's `as` / `Mode` / `To` selects only exist while
 *      the editor holds real code. The tour typed "Hello from cofisample" into the
 *      editor first, which emptied the panel, so three beats planned against
 *      controls that were genuinely there at probe time could only ever fail.
 *   2. A conversion needs its diagram type chosen — that is what the `Example`
 *      select does, and it is what loads the code in the first place.
 *
 * So: choose the example, THEN open the panel, THEN convert. Every beat after
 * the first says so with `needs`, so a `--target` cut cannot drop the step that
 * establishes the state and keep the ones that depend on it.
 */
export default {
  name: 'coficube',
  beats: './beats.json',
  ready: '#root',
  work: 'work',
  dist: 'dist',
  startup: ['start cofidiagrams and wait for http://localhost:5180 to answer'],
  fingerprint: { title: 'cofidiagrams — Coficube', ready: '#root', nav: [] },
};
