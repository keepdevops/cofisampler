/** Apps the picker can actually open. Missing ones are not videoable. */
export function listedApps(apps) {
  return (apps || []).filter((a) => a.exists);
}
