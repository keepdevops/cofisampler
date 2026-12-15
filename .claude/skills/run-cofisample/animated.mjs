// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Settle on a page that is still moving.
 *
 * `films` walks a static page at --settle 0.5 to stay fast, which cannot say
 * whether settle does its job. fixtures/animated.html can: a button arrives at
 * 1.0s, a control after a skeleton at 1.8s, one fades in, one slides in. So the
 * probe must see MORE as settle grows, and a tour at the real default (1.5s)
 * must still film every beat it planned.
 *
 * The caller passes the driver's helpers rather than this file importing them,
 * because the driver is a script that runs on import.
 */
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

/** [settle, selector that must be present, selector that must not be] */
const EXPECT = [
  [0.5, '#fade-btn', '#late-btn'],        // 1.0s arrival not yet there
  [1.5, '#late-btn', '#details-btn'],     // 1.8s arrival not yet there
  [3.0, '#details-btn', null],
];

export async function animated(d) {
  const url = `http://localhost:${d.port}/animated.html`;
  if (!await d.waitFor(url, 1)) {
    d.bg('python3', ['-m', 'http.server', String(d.port), '--directory', join(d.skillDir, 'fixtures')],
      'animated-fixture');
    if (!await d.waitFor(url)) { d.bad(`animated fixture never answered on :${d.port}`); return false; }
  }
  d.ok(`animated fixture on :${d.port}`);

  const probes = await Promise.all(EXPECT.map(([s]) => d.hc(['probe', '--url', url, '--settle', String(s)])));
  EXPECT.forEach(([s, present, absent], i) => {
    const out = probes[i].out;
    if (probes[i].code !== 0) { d.bad(`probe --settle ${s}: exit ${probes[i].code}`); return; }
    const has = (sel) => out.includes(`"${sel}"`);
    has(present) ? d.ok(`settle ${s}s: sees ${present}`) : d.bad(`settle ${s}s: missing ${present}`);
    if (absent) {
      has(absent) ? d.bad(`settle ${s}s: already sees ${absent} — settle is not waiting`)
                  : d.ok(`settle ${s}s: does not yet see ${absent}`);
    }
  });

  // Default settle, on purpose: this is the path a person gets.
  const dir = join(d.out, 'animated-profile');
  d.rmSync(dir, { recursive: true, force: true });
  const toured = await d.hc(['tour', '--url', url, '--dir', dir, '--name', 'hc-anim', '--writer', 'heuristic']);
  if (toured.code !== 0) { d.bad(`tour: ${toured.out.trim().split('\n').pop()}`); return false; }
  const beatsPath = join(dir, 'beats.json');
  if (!existsSync(beatsPath)) { d.bad(`tour wrote no beats at ${beatsPath}`); return false; }
  const planned = JSON.parse(readFileSync(beatsPath, 'utf8')).beats.length;
  d.ok(`tour at the default settle planned ${planned} beats`);

  d.quickenHolds(beatsPath);
  const cap = await d.hc(['capture', '--profile', dir]);
  let failures = [];
  try {
    failures = JSON.parse(readFileSync(join(dir, 'work', 'timeline.json'), 'utf8')).failures || [];
  } catch (err) { failures = [`no timeline (${err.message})`]; }
  cap.code === 0 && failures.length === 0
    ? d.ok('animated page: captured, no failed beats')
    : d.bad(`animated page: capture exit ${cap.code}, ${failures.length} failed — ${JSON.stringify(failures[0]).slice(0, 160)}`);
  return true;
}
