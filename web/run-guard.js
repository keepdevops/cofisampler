/**
 * Which pipeline buttons must not run against a stale beats.json.
 *
 * capture / overlay / fit / build / agent all read or rewrite beats.json.
 * The panel can be holding a newer caption; a warning that then does the work
 * anyway is how people shipped a video of the previous save. agent is here
 * because Walk / Forget now overwrite the file at the chosen length.
 */
const NEEDS_SAVED = new Set(['capture', 'build', 'overlay', 'fit', 'agent']);

export function dirtyBlocks(stage, dirty) {
  return !!dirty && NEEDS_SAVED.has(stage);
}
