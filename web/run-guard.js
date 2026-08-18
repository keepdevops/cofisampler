/**
 * Which pipeline buttons must not run against a stale beats.json.
 *
 * capture / overlay / fit / build all read the file on disk. The panel can be
 * holding a newer caption; a warning that then does the work anyway is how
 * people shipped a video of the previous save.
 */
const NEEDS_SAVED = new Set(['capture', 'build', 'overlay', 'fit']);

export function dirtyBlocks(stage, dirty) {
  return !!dirty && NEEDS_SAVED.has(stage);
}
