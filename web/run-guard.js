// @ts-check
/**
 * Which pipeline buttons must not run against a stale beats.json.
 *
 * capture / overlay / fit / build / degap / narrate / render all read beats
 * or the take. The panel can be holding a newer caption; a warning that then
 * does the work anyway is how people shipped a video of the previous save.
 *
 * Make video saves first, then runs. Walk / Forget overwrite the file, so
 * those still stop until the editor is saved or discarded on purpose.
 */
const SAVE_THEN = new Set([
  'capture', 'build', 'overlay', 'fit', 'degap', 'narrate', 'render',
  // Saved first so an edit on screen counts as hand-edited and survives.
  'script',
]);
const BLOCK = new Set(['agent']);
const NEEDS_TAKE = new Set(['degap', 'overlay', 'narrate', 'render']);

export function dirtyBlocks(stage, dirty) {
  return dirtyAction(stage, dirty) !== 'ok';
}

/** `ok` | `save` | `block` */
export function dirtyAction(stage, dirty) {
  if (!dirty) return 'ok';
  if (SAVE_THEN.has(stage)) return 'save';
  if (BLOCK.has(stage)) return 'block';
  return 'ok';
}

export function needsTake(stage) {
  return NEEDS_TAKE.has(stage);
}
