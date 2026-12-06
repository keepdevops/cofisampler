// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * The registry endpoints: what applications exist, and managing that list.
 *
 * Split from server.mjs so that module stays the router and this stays the one
 * place the browser's app list is assembled. It is also where `cofisample apps`
 * and the picker are held to the same story: both read the registry plus
 * profiles sitting in the checkout, and both must agree that forgetting an
 * app never touches its files.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listApps, addApp, removeApp, pruneApps } from '../../data/registry.mjs';
import { summariseApp, PRESET_LENGTHS, currentPreset } from '../../data/app-summary.mjs';
import { scaffoldProfile } from '../../data/scaffold.mjs';
import { probeTarget, driverFromConnect, scaffoldDriver } from '../../compute/driver/probe-target.mjs';
import { tourCommand } from '../cli/tour-command.mjs';
import { agentCommand } from '../cli/agent-command.mjs';
import { describe } from '../../compute/agent/agent-strategy.mjs';
import { parseLlmUrl, parseLlmModel } from '../../compute/llm/config.mjs';
import { parseAppUrl } from '../../data/app-url.mjs';
import { vetOption } from './server-run.mjs';
import { checkProfileName } from '../../data/profile-name.mjs';

/**
 * Every registered application, with what its video amounts to.
 *
 * The summary is what turns a list of names into something you can manage: two
 * entries called "localhost" and "cofiswarm" say nothing about which is a
 * thirty-second teaser and which is a two-minute walkthrough. It is all read
 * from files already on disk, so this costs no capture and no network, and is
 * therefore safe on every page load.
 */
export function appList(root) {
  return listApps({ root }).map((a) => {
    const summary = summariseApp(a.dir);
    return { ...a, ...summary, preset: currentPreset(summary.seconds) };
  });
}

/**
 * Handle a registry request, or decline it.
 *
 * @param ctx { res, json, readBody, q }
 * @returns true when it answered — the router stays a flat chain and this is
 *          one ordinary branch of it.
 */
export async function appsRoute(req, url, ctx) {
  const {
    res, json, readBody, q,
  } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/apps') {
    json(res, 200, appList(ctx.root));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/presets') {
    json(res, 200, PRESET_LENGTHS);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/apps') {
    const body = await readBody(req);
    if (!body.dir) throw new Error('dir is required');
    const dir = resolve(body.dir);
    // Refused rather than registered-and-broken: an entry pointing at something
    // that is not a profile is a row in the picker that fails on every click.
    if (!existsSync(join(dir, 'profile.mjs'))) {
      json(res, 400, { error: `no profile.mjs in ${dir} — that is not a cofisample profile` });
      return true;
    }
    json(res, 200, addApp(dir, body.name || null));
    return true;
  }

  if (req.method === 'DELETE' && url.pathname === '/api/apps') {
    const name = q.get('name');
    if (!name) throw new Error('name is required');
    // Forgetting an app never touches its files. The registry is a list of
    // where things are; removing an entry must not delete someone's work, and
    // the reply says so, because a delete button is frightening without it.
    removeApp(name);
    json(res, 200, { removed: name, filesKept: true });
    return true;
  }

  // Connecting an application CREATES one, so it belongs with the registry.
  if (req.method === 'POST' && url.pathname === '/api/connect') {
    const body = await readBody(req);
    if (!body.url) throw new Error('url is required');
    // Normalised once, here, because five things below read it — the probe,
    // the driver spec, the scaffolded video.url, and the profile NAME, which
    // is `new URL(...).hostname` and comes out empty for a scheme-less host.
    body.url = parseAppUrl(body.url);
    // Before the probe, because this is the one thing that can be wrong without
    // the app being up — and because the name becomes the directory scaffolded
    // below. A typed name used to go straight through, so `profiles/grok
    // movies/` was created and only the first tour's recall() found out.
    if (body.name !== undefined && body.name !== null && body.name !== '') {
      checkProfileName(body.name, 'connect');
    }
    const chosen = driverFromConnect(body);
    // A native app has no hostname worth naming a profile after — 127.0.0.1
    // became the title card "127-0-0-1" over a JSON dump. Look at it already
    // saw the binary (aigui); use that unless the operator typed a name.
    const name = body.name
      || body.probe?.suggestedName
      || new URL(body.url).hostname.replace(/[^a-z0-9]+/gi, '-');
    const dir = resolve(body.dir || join(ctx.root, 'profiles', name));

    // Answered as structured data, not just a message, because the UI can offer
    // the only two useful next moves — open what is there, or overwrite it —
    // and both need the directory. scaffoldProfile still refuses on its own;
    // this is so the refusal arrives with somewhere to go.
    if (!body.force) {
      const clash = ['profile.mjs', 'beats.json'].filter((f) => existsSync(join(dir, f)));
      if (clash.length > 0) {
        json(res, 409, {
          error: `${name} already exists — ${clash.join(' and ')} in ${dir}`,
          exists: true, dir, name, clash,
        });
        return true;
      }
    }

    // The narration voice the picker chose. Vetted against the same table
    // /api/run uses — this one does not spawn, but the values are written into
    // a profile.mjs the operator then runs, so a '-'-leading value must not
    // survive here either. Refuses rather than dropping: a silently ignored
    // choice ships a video in the wrong voice, which is what compute/tts refuses
    // to do everywhere else.
    const narration = {
      provider: body.provider ? vetOption('provider', body.provider) : null,
      voice: body.voice ? vetOption('voice', body.voice) : null,
    };

    // Two ways to connect. `tour` walks the whole application and can fit the
    // result to a length and write its dialogue; without it this stays the
    // original single-screen scaffold, which is still the right answer for a
    // one-page app and costs one page load.
    if (body.tour) {
      const spec = scaffoldDriver(chosen, body.url);
      const flags = {
        url: body.url,
        name,
        driver: chosen,
        ...(spec?.port ? { 'bridge-port': spec.port } : {}),
        target: body.target || undefined,
        writer: body.writer || undefined,
        // Vetted like the voice above: refused, never dropped.
        tone: body.tone ? vetOption('tone', body.tone) : undefined,
        'max-hold': body.maxHold !== undefined && body.maxHold !== null && body.maxHold !== ''
          ? vetOption('max-hold', body.maxHold) : undefined,
        'max-screens': body.maxScreens || undefined,
        'no-follow-buttons': !!body.noFollowButtons,
        deep: body.deep !== false,
        'no-press': !!body.noPress,
        refuse: body.refuse || undefined,
        path: body.path || undefined,
        'path-only': !!body.pathOnly,
        'llm-explore': !!body.llmExplore,
        'llm-path': !!body.llmPath,
        'read-help': !!body.readHelp,
        llm: body.llm || (body.llmUrl ? 'compatible' : undefined),
        'llm-url': body.llmUrl ? parseLlmUrl(body.llmUrl) : undefined,
        'llm-model': body.llmModel ? parseLlmModel(body.llmModel) : undefined,
        settle: body.settle || undefined,
      };

      // Asked for the agent, this walks the app several laps and each one starts
      // from what the last wrote down. Nothing is built here: `capture` needs a
      // browser and ffmpeg, and a page that posted a form must not be left
      // holding an open connection through five renders. The pipeline panel's
      // own agent button is the streaming version — see ui/server/server-run.mjs.
      const laps = body.agent ? { laps: body.laps ?? undefined } : null;
      const looped = laps
        ? await agentCommand({ flags: { ...flags, ...laps }, log: () => {} })
        : null;
      const toured = looped ? looped.toured : await tourCommand({ flags, log: () => {} });

      const scaffolded = scaffoldProfile({
        dir,
        name,
        title: toured.title,
        probe: toured.screens[0].probe,
        proposal: { beats: toured.beats, notes: toured.notes },
        force: !!body.force,
        driver: spec,
        narration,
      });
      json(res, 200, {
        ...addApp(scaffolded.dir, name),
        notes: toured.notes,
        beats: toured.beats.length,
        screens: toured.screens.map((sc) => sc.name),
        seconds: Math.round(toured.seconds),
        // What each lap was worth, so the UI can say whether a third lap found
        // anything the second had not. Absent for a plain tour.
        ...(looped ? {
          laps: looped.laps.map((l) => ({
            lap: l.lap,
            score: l.score,
            breakdown: l.breakdown,
            changed: l.changed,
            // What the loop changed about its own approach after this lap, as a
            // line rather than as flags: a UI reporting "lap 3 found two screens"
            // without saying lap 3 ran differently is crediting the app for what
            // the tactic did.
            ...(l.adapted ? { adapted: describe(l.adapted) } : {}),
          })),
          stopped: looped.stopped,
        } : {}),
      });
      return true;
    }

    const probe = body.probe || await probeTarget(body.url, {});
    const driverName = chosen || driverFromConnect({ ...body, probe });
    const out = scaffoldProfile({
      dir, name, probe, force: !!body.force, driver: scaffoldDriver(driverName, body.url),
      narration,
    });
    json(res, 200, { ...addApp(out.dir, name), notes: out.notes, beats: out.beats.length });
    return true;
  }


  if (req.method === 'POST' && url.pathname === '/api/apps/prune') {
    json(res, 200, { pruned: pruneApps() });
    return true;
  }

  return false;
}
