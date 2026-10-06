// @ts-check
/**
 * How a screen is reached: the beats that get a video there, and whether a
 * reload of its URL would bring it back.
 *
 * Split out of plan-screen.mjs, which is about what a screen is worth filming
 * once the video is on it. Getting there is its own problem — replayed clicks,
 * where they start, what the previous screen left the browser on — and had
 * grown to half of that file.
 */

/**
 * Two URLs that address the same page.
 *
 * Compared as URLs, not as strings, because the two sides come from different
 * places and spell the same address differently: `page.url()` normalises and
 * adds a trailing slash, while the URL a person types on the command line does
 * not. `http://localhost:5180` and `http://localhost:5180/` compared unequal,
 * so a single-page application's screens looked like different pages and each
 * got a `goto` — which reloads the front door and leaves every following beat
 * filming the wrong tab. Measured on a real app: 5 of 19 beats failed, all of
 * them downstream of one of these.
 *
 * The hash is dropped too. A router that keeps its state there is a real case,
 * but a hash route reached by CLICKING is still reached by clicking; the beat
 * that replays the click is right either way, and a goto to `#/` is not.
 */
export function sameUrl(a, b) {
  if (!a || !b) return false;
  try {
    const x = new URL(a);
    const y = new URL(b);
    x.hash = '';
    y.hash = '';
    return x.href.replace(/\/$/, '') === y.href.replace(/\/$/, '');
  } catch {
    return String(a) === String(b);
  }
}

/**
 * Does reloading `screen.url` bring this screen back?
 *
 * Only when that URL is how the screen was reached: the front door, which
 * capture opens, or a screen whose arrival beat is a goto to that address. A
 * screen reached by PRESSING still reports a URL — in a single-page app, the
 * one it was pressed from — and reloading it lands on whatever lives there. A
 * tour of the Cofiswarm workbench reloaded `?layout=coordinator` between two
 * presses on Workspace Prompt, filmed "Choose Coordinator" instead, and the
 * press after it failed with "nothing matches". The arrival above already
 * refuses a goto for these screens; this is the same knowledge, asked by the
 * reload path in plan.mjs.
 *
 * @param {{ url?: string|null }} screen
 * @param {{ index?: number, arrival?: { action?: string, url?: string }|null, homeUrl?: string }} ctx
 */
export function reloadReaches(screen, { index = 0, arrival = null, homeUrl } = {}) {
  if (!screen?.url) return false;
  if (index === 0) return sameUrl(screen.url, homeUrl);
  return arrival?.action === 'goto' && sameUrl(arrival.url, screen.url);
}

/**
 * The navigation beats that bring the video to one screen — none for the
 * screen the tour starts on.
 *
 * Reads and updates `opts.replayed` / `opts.replayedFrom`: where the replay of
 * clicks currently stands, so the next screen can continue from it or must
 * reload first.
 *
 * @param {any} screen   from explore.mjs
 * @param {number} index 0 for home
 * @param {number} weight what this screen's beats are worth when the video is cut
 * @param {any} opts     planTour's shared state
 * @param {string} n     this screen's beat-id prefix
 * @returns {any[]} beats
 */
export function arrivalBeats(screen, index, weight, opts, n) {
  const out = [];
  // Getting there is itself a beat: it shows the navigation, which is half of
  // what a viewer needs to believe they could use the app themselves.
  if (index > 0) {
    // STEPS WIN over a URL. In a single-page application every screen reports
    // the same `url`, so a goto beat does not navigate to it — it reloads and
    // lands back on the front door, and every beat after it films the wrong
    // screen. Whenever the explorer recorded the clicks it took to get here,
    // those clicks are the navigation.
    const recorded = screen.steps?.length ? screen.steps : null;
    const sameUrlAsHome = !screen.url || sameUrl(screen.url, opts.homeUrl);

    if (recorded || screen.kind === 'card' || screen.kind === 'option') {
      // Only the steps this screen adds. They are stored cumulatively from the
      // front door, so replaying all of them for every screen would walk the
      // whole route again per scene.
      const all = recorded || [{ selector: screen.selector, text: screen.text }];

      // Trimming to the NEW steps is only valid along one forward chain, where
      // each screen's steps really are a superset of the last one's. Card
      // branches are SIBLINGS: each returns to the front door and picks its own
      // card, so screen 3's [Hierarchical, Configure Agents] shares nothing with
      // screen 2's [Orchestrator, Configure Agents].
      //
      // Trimming them anyway dropped the card click and left the video pressing
      // "Configure Agents" on a picker where nothing was picked — a button the
      // app quite correctly keeps disabled. Every branch replays in full.
      //
      // Where the clicks START is part of that. A screen reached by a link and
      // then clicks — Setup, then "Next step" — records them from Setup
      // (`stepsFrom`), and they mean nothing anywhere else: replayed from the
      // front door, or picked up wherever the last screen left the browser,
      // "Next step" lands on a page that does not have it. So continuing is
      // only allowed when the replay so far started from the same place.
      const origin = screen.stepsFrom && !sameUrl(screen.stepsFrom, opts.homeUrl)
        ? screen.stepsFrom : null;
      // Nothing replayed yet (undefined) means the browser is on the FRONT
      // DOOR — not "anywhere": read that way, a first screen whose clicks
      // start on another page pressed them on the front door. `null` stays
      // "unknown" (set after a tab switch) and never counts as a match.
      const at = opts.replayedFrom === undefined ? opts.homeUrl : opts.replayedFrom;
      const startedHere = sameUrl(at, origin || opts.homeUrl);
      const continuing = opts.sequential && startedHere;
      const fresh = continuing ? all.slice(opts.replayed ?? 0) : all;
      const steps = fresh.length ? fresh : all.slice(-1);

      // Back to the picker only when this screen branches off the front door.
      // A sequential route continues from where the last screen left off, and
      // sending it home would undo everything it just walked through.
      //
      // And never when the front door IS this screen's URL. In a single-page
      // application "going back to the picker" is a full reload: the nav control
      // was on screen the whole time and did not need one, and the reload throws
      // away every earlier beat's work. Measured on a real React app — a beat
      // had loaded a diagram, and each screen's back-goto reset the editor to
      // empty, so the node editor two beats later had no nodes to connect.
      if (origin && !continuing) {
        // Always a reload when the clicks start somewhere else: they assume
        // that page as it first loads, before anything on it was pressed.
        out.push({
          id: `${n}-back-${index}`,
          chapter: screen.name,
          caption: screen.name,
          action: 'goto',
          url: origin,
          hold: 1.6,
          position: 'bottom',
          // Plumbing, like a press block's `-back-` reload.
          narration: false,
          // Above the clicks it exists for: fit drops the lightest first.
          weight: weight + 3,
        });
      } else if (!origin && !continuing && !sameUrlAsHome) {
        out.push({
          id: `${n}-back-${index}`,
          chapter: screen.name,
          caption: opts.pickerCaption || 'Back to the start.',
          action: 'goto',
          url: opts.homeUrl,
          hold: 1.6,
          position: 'bottom',
          weight: weight + 3,
        });
      }
      opts.replayed = all.length;
      opts.replayedFrom = origin || opts.homeUrl;
      steps.forEach((step, s) => {
        const id = steps.length > 1 ? `${n}-to-${index}-${s + 1}` : `${n}-to-${index}`;
        // A step says how it was taken. The screen's kind describes only the
        // step that ARRIVED, so it decides the last one, and only when that step
        // predates per-step actions — applied to every step, it turned the card
        // and button clicks before a dropdown pick into selectOptions too.
        const last = s === steps.length - 1;
        const pick = step.action
          ? step.action === 'selectOption'
          : last && screen.kind === 'option';
        out.push({
          id,
          chapter: screen.name,
          caption: step.text,
          action: pick ? 'selectOption' : 'click',
          selector: step.selector,
          text: step.text,
          ...(pick ? { option: step.option || step.text } : {}),
          label: step.text,
          // The intermediate clicks are plumbing; only the last one arrives.
          hold: s === steps.length - 1 ? 2.5 : 1.6,
          position: 'bottom',
          weight: weight + 2,
          // Each step of a route only works because the one before it ran. A
          // wizard's "Configure Agents" is disabled until a card is chosen, so
          // dropping the card click to save four seconds leaves a beat that can
          // never succeed. fit.mjs drops the dependants with it.
          ...(s > 0 ? { needs: `${n}-to-${index}-${s}` } : {}),
        });
      });
    } else if (screen.kind === 'tab') {
      // A tab switch on whatever page is up: no longer a known replay point.
      opts.replayedFrom = null;
      out.push({
        id: `${n}-to-${index}`,
        chapter: screen.name,
        caption: `There is more under ${screen.text}.`,
        action: 'tabTo',
        selector: screen.selector || '[role="tab"]',
        text: screen.text,
        hold: 2.5,
        position: 'bottom',
        weight: weight + 2,
      });
    } else if (!sameUrlAsHome) {
      // The browser is now on this page with nothing pressed: a screen whose
      // clicks start HERE can continue from it without reloading.
      opts.replayed = 0;
      opts.replayedFrom = screen.url;
      out.push({
        id: `${n}-to-${index}`,
        chapter: screen.name,
        caption: screen.name,
        action: 'goto',
        url: screen.url,
        hold: 2.5,
        position: 'bottom',
        weight: weight + 2,
      });
    }
  }

  return out;
}
