// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/** Apps the picker can actually open. Missing ones are not videoable. */
export function listedApps(apps) {
  return (apps || []).filter((a) => a.exists);
}

/**
 * Which directory the picker should open, if any.
 *
 * No preference is a blank slate — not the first name alphabetically, which
 * used to dump every reload onto whichever app sorted first (often "aigui").
 * `?app=` is the only way to land on one without choosing.
 */
export function resolvePick(apps, want) {
  const listed = listedApps(apps);
  if (!want) return null;
  const norm = (p) => String(p || '').replace(/\/+$/, '');
  const hit = listed.find((a) => a.dir === want)
    || listed.find((a) => a.name === want)
    || listed.find((a) => norm(a.dir) === norm(want));
  return hit ? hit.dir : null;
}
