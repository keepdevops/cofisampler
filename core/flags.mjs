/**
 * The single source of truth for what the CLI accepts.
 *
 * Every command, every flag, whether it takes a value, whether it is required,
 * and its one-line help — declared once, here. Parsing (core/args.mjs) and help
 * text (usage/commandHelp below) both read this table, so a flag cannot exist in
 * the parser but be missing from --help, or be documented but not accepted.
 *
 * Flag fields:
 *   type      'string' (default) | 'number' | 'boolean'
 *   required  refuse to run the command without it
 *   arg       value placeholder shown in help ('URL', 'DIR', 'N', …)
 *   doc       one line, shown by `cofisample <command> --help`
 *   group     (command-level) which section of `cofisample help` it appears under
 */

// The sections of `cofisample help`, in the order a newcomer needs them. The
// grouping is hand-ordered on purpose: alphabetical output buries `init`, which
// is the one command someone with no profile yet actually needs.
export const GROUPS = [
  ['pipeline', 'Pipeline (need a profile)'],
  ['connect', 'Connect an application (need a --url)'],
  ['auth', 'Behind a login'],
];

// Flags shared by every stage of the pipeline, spelled once.
const PROFILE = { arg: 'DIR', doc: 'profile directory or .mjs file (default: cwd)' };
const WORK = { arg: 'DIR', doc: 'override the work directory' };
// Which kind of application is being driven. Shared, because a profile toured
// with one driver must be captured with the same one — see core/driver/.
const DRIVER = { arg: 'D', doc: 'how to drive the app: cdp (a browser), imgui (native, bridged), ax (native, macOS accessibility), auto' };
// The ax driver's way of naming its target — a macOS bundle identifier. Shared
// between probe and init, the same way DRIVER is, since both connect a target.
const BUNDLE_ID = { arg: 'ID', doc: 'macOS bundle identifier for --driver ax' };
// The override: an explicit pid beats a bundleId, and is the only way to reach
// an app with no bundle id at all (a plain swiftc binary, for one). Shared
// across probe/init/tour for the same reason BUNDLE_ID is.
const PID = { type: 'number', arg: 'N', doc: 'process id for --driver ax — beats --bundle-id, for an app with no bundle id' };
// A local llama-server (or any OpenAI-shaped /v1) instead of exporting
// COFISAMPLE_LLM_URL in the shell that started cofisample. Shared because tour,
// init and script all reach the same engine.
const LLM_URL = { arg: 'URL', doc: 'OpenAI-compatible base URL, e.g. http://127.0.0.1:8080/v1' };
const LLM_MODEL = { arg: 'M', doc: 'model that server serves — a name or a .gguf path' };
const LLM_ENGINE = {
  arg: 'E',
  doc: 'LLM engine: compatible (local/any OpenAI API), anthropic, openai, ollama, llama-server, matrix-safe, auto',
};

export const COMMANDS = {
  // ── Pipeline ───────────────────────────────────────────────────────────────
  doctor: {
    group: 'pipeline',
    summary: 'validate the profile and the toolchain without recording',
    flags: {
      profile: PROFILE,
      url: { type: 'url', arg: 'URL', doc: "override the profile's video.url" },
      driver: DRIVER,
      'bridge-port': { type: 'number', arg: 'N', doc: 'ImGui bridge port (default: the profile\'s)' },
      'no-serve': { type: 'boolean', doc: "do not try to start the profile's app" },
      llm: { ...LLM_ENGINE, doc: `${LLM_ENGINE.doc} — checked only when this or --llm-url is given` },
      'llm-url': LLM_URL,
      'llm-model': LLM_MODEL,
    },
  },
  capture: {
    group: 'pipeline',
    summary: 'record the app → work/base.webm, work/timeline.json',
    flags: {
      profile: PROFILE,
      url: { type: 'url', arg: 'URL', doc: "override the profile's video.url" },
      work: WORK,
      only: { arg: 'a,b', doc: 'run just these beat ids' },
      'keep-open': { type: 'boolean', doc: 'leave the browser open when done' },
      driver: DRIVER,
      repair: { type: 'boolean', doc: 're-anchor or drop beats that failed, then record again' },
      'no-serve': { type: 'boolean', doc: "do not start the profile's app; attach to a running one" },
      laps: { type: 'number', arg: 'N', doc: 'how many recordings a repair may spend (default 3)' },
    },
  },
  degap: {
    group: 'pipeline',
    summary: 'cut recorded dead air and re-time every beat onto the shorter cut',
    flags: {
      profile: PROFILE,
      work: WORK,
      'dry-run': { type: 'boolean', doc: 'print the cut without writing' },
    },
  },
  overlay: {
    group: 'pipeline',
    summary: 'render caption/ring layers + the ffmpeg filter script',
    flags: {
      profile: PROFILE,
      work: WORK,
      presenter: { arg: 'FILE', doc: 'webcam clip to composite into a corner' },
      'presenter-corner': { arg: 'C', doc: 'default corner: top-left, top-right, bottom-left, bottom-right' },
      'no-presenter': { type: 'boolean', doc: 'composite without the presenter clip' },
    },
  },
  narrate: {
    group: 'pipeline',
    summary: 'speak the captions → work/narration.m4a, dist/hero.srt + hero.vtt',
    flags: {
      profile: PROFILE,
      work: WORK,
      dist: { arg: 'DIR', doc: 'override the dist directory' },
      provider: { arg: 'P', doc: 'voice engine: say, local, cloud, or auto' },
      voice: { arg: 'V', doc: 'provider-specific voice name or id' },
      rate: { type: 'number', arg: 'N', doc: 'words per minute (default 170)' },
      'max-tempo': { type: 'number', arg: 'N', doc: 'most a line may be sped up to fit (default 1.35)' },
      // Only consulted when the presenter clip is the voice; a synthesised
      // narration already knows its own words and needs no transcriber.
      asr: { arg: 'P', doc: 'transcriber for a presenter voice: local, cloud, auto, none' },
      'asr-model': { arg: 'FILE', doc: 'transcription model (default ~/.cofisample/models/ggml-base.en.bin)' },
      'dry-run': { type: 'boolean', doc: 'print the lines and their room, synthesise nothing' },
    },
  },
  script: {
    group: 'pipeline',
    summary: "re-read the app and rewrite each beat's caption and narration",
    flags: {
      profile: PROFILE,
      url: { type: 'url', arg: 'URL', doc: "override the profile's video.url" },
      writer: { arg: 'W', doc: 'dialogue writer: heuristic, cloud, or auto' },
      tone: { arg: 'T', doc: 'sales pitch for this run: dry, benefit, problem, punchy (overrides narration.style)' },
      llm: LLM_ENGINE,
      'llm-url': LLM_URL,
      'llm-model': LLM_MODEL,
      settle: { type: 'number', arg: 'N', doc: 'seconds to let the app render first (default 1.5)' },
      'dry-run': { type: 'boolean', doc: 'print the rewrite without saving it' },
      'from-take': { type: 'boolean', doc: 'rewrite from what the last capture filmed (work/effects.json), no re-probe' },
      overwrite: { type: 'boolean', doc: 'with --from-take: also replace lines a person edited' },
      'overwrite-beats': { arg: 'IDS', doc: 'with --from-take: replace these beats\' lines even if hand-edited (comma-separated)' },
    },
  },
  voiceover: {
    group: 'pipeline',
    summary: 'draft narration beat-by-beat with short/mid/long dialogue memory',
    flags: {
      profile: PROFILE,
      url: { type: 'url', arg: 'URL', doc: "override the profile's video.url" },
      writer: { arg: 'W', doc: 'dialogue writer: heuristic, cloud, or auto' },
      llm: LLM_ENGINE,
      'llm-url': LLM_URL,
      'llm-model': LLM_MODEL,
      settle: { type: 'number', arg: 'N', doc: 'seconds to let the app render first (default 1.5)' },
      'dry-run': { type: 'boolean', doc: 'print lines; do not remember or save' },
      speak: { type: 'boolean', doc: 'note that TTS preview is via narrate after --save' },
      save: { type: 'boolean', doc: 'write accepted narrations into beats.json (keeps .bak)' },
    },
  },
  fit: {
    group: 'pipeline',
    summary: 'make an existing video longer or shorter, without re-recording',
    flags: {
      profile: PROFILE,
      target: { required: true, arg: 'LEN', doc: 'how long it should be: 45, 1:30, 2m' },
      'dry-run': { type: 'boolean', doc: 'print the re-cut without saving it' },
    },
  },
  present: {
    group: 'pipeline',
    summary: 'play the finished cut fullscreen and record you narrating it',
    flags: {
      profile: PROFILE,
      work: WORK,
      dist: { arg: 'DIR', doc: 'where the cut to narrate to lives' },
      video: { arg: 'FILE', doc: 'the video to play back (default dist/hero.mp4)' },
      out: { arg: 'FILE', doc: "where to write the take (default the profile's presenter.source)" },
      camera: { arg: 'N|NAME', doc: 'capture device index or name fragment' },
      mic: { arg: 'N|NAME', doc: 'audio device index or name fragment' },
      countdown: { type: 'number', arg: 'N', doc: 'seconds before playback starts (default 3)' },
      takes: { type: 'number', arg: 'N', doc: 'runs at it R allows in one session (default 3)' },
      'camera-size': { arg: 'WxH', doc: 'capture resolution (default 1280x720)' },
      devices: { type: 'boolean', doc: 'list capture devices and exit' },
      // The check runs before every take by default; a muted mic records perfect
      // silence and exits zero, so the only sign of it is a take you have to give again.
      check: { type: 'boolean', doc: 'sample the camera and mic, report, and exit' },
      'no-check': { type: 'boolean', doc: 'record without checking the camera and mic first' },
      'no-prompter': { type: 'boolean', doc: 'hide the on-screen script during the take' },
    },
  },
  render: {
    group: 'pipeline',
    summary: 'composite and encode → dist/hero.mp4, hero.webm, poster.jpg',
    flags: {
      profile: PROFILE,
      work: WORK,
      dist: { arg: 'DIR', doc: 'override the dist directory' },
      audio: { arg: 'FILE', doc: 'audio track to mux (default work/narration.m4a if present)', forward: true },
      'no-audio': { type: 'boolean', doc: 'render silent even if a narration track exists', forward: true },
      // forward: passed straight through to core/render.sh by cli.mjs's
      // render(), so the two argv lists cannot drift apart.
      offset: { type: 'number', arg: 'N', doc: 'shift every caption by N seconds', forward: true },
      loop: { type: 'boolean', doc: 'trim the outro for a seamless loop', forward: true },
      'no-av1': { type: 'boolean', doc: 'skip the AV1 pass', forward: true },
      // Judging a re-voiced narration only needs the mp4; WebM and AV1 are the
      // publishing cuts `build` makes. Skipping them is most of what makes a
      // re-voice seconds instead of minutes.
      'mp4-only': { type: 'boolean', doc: 'encode only hero.mp4 (skip WebM and AV1)', forward: true },
      'av1-crf': { type: 'number', arg: 'N', doc: 'AV1 quality (lower is bigger)', forward: true },
      'av1-preset': { type: 'number', arg: 'N', doc: 'AV1 speed/size tradeoff', forward: true },
    },
  },
  revoice: {
    group: 'pipeline',
    summary: 'swap the narration voice and re-render — no re-capture',
    flags: {
      profile: PROFILE,
      work: WORK,
      dist: { arg: 'DIR', doc: 'override the dist directory' },
      provider: { arg: 'P', doc: 'voice engine: say, local, cloud, or auto' },
      voice: { arg: 'V', doc: 'provider-specific voice name or id' },
      rate: { type: 'number', arg: 'N', doc: 'words per minute (default 170)' },
      // Off by default: trying a voice should cost nothing you have to undo.
      save: { type: 'boolean', doc: "write this voice into the profile's narration block" },
      // mp4 only by default — see core/render.sh's --mp4-only.
      all: { type: 'boolean', doc: 'render every cut (WebM and AV1 too), not just the mp4' },
    },
  },
  build: {
    group: 'pipeline',
    summary: 'capture → degap → overlay → narrate → render',
    // flags filled in below: build runs the stages, so it takes their union.
  },
  serve: {
    group: 'pipeline',
    summary: 'preview server that honours HTTP Range (needed for seeking)',
    flags: {
      dist: { arg: 'DIR', doc: 'directory holding the rendered video' },
      port: { type: 'number', arg: 'N', doc: 'listen here instead of 4173' },
    },
  },

  // ── Connecting an application ──────────────────────────────────────────────
  // These take a --url, not a --profile: they exist to CREATE one.
  init: {
    group: 'connect',
    summary: 'probe a running app and scaffold a working profile',
    flags: {
      // Same relaxation as `probe`: a native window has no URL. cli.mjs refuses
      // a URL-less init for the browser driver, where it does mean something.
      url: { type: 'url', arg: 'URL', doc: 'the running app, e.g. http://localhost:3000' },
      driver: DRIVER,
      'bridge-port': { type: 'number', arg: 'N', doc: 'ImGui bridge port (default $COFISAMPLE_BRIDGE_PORT)' },
      'bundle-id': BUNDLE_ID,
      pid: PID,
      name: { arg: 'N', doc: "profile name (default: the url's hostname)" },
      dir: { arg: 'D', doc: 'where to write it (default: profiles/<name>)' },
      force: { type: 'boolean', doc: 'overwrite an existing profile' },
      settle: { type: 'number', arg: 'N', doc: 'seconds to let the app render first (default 1.5)' },
      // Reuses the probe init already ran, so writing the dialogue costs no
      // second visit to the app.
      writer: { arg: 'W', doc: 'write the dialogue too: heuristic, cloud, or auto' },
      llm: LLM_ENGINE,
      'llm-url': LLM_URL,
      'llm-model': LLM_MODEL,
      // A site we do not own. Inverts the press policy to an allowlist and
      // relaxes startup/fingerprint, which assume an app you can boot.
      'third-party': { type: 'boolean', doc: 'a public site you do not own: press only what changes the view' },
      'theme-tokens': { arg: 'FILE', doc: 'CSS/JSON design tokens to style captions from' },
      'storage-state': { arg: 'FILE', doc: 'a session saved by login, for apps behind auth' },
    },
  },
  tour: {
    group: 'connect',
    summary: 'walk the whole app and scaffold a video of it, at a length you pick',
    flags: {
      // Not required: a native app has no URL, and the ax and imgui drivers find
      // their application by bundle id, pid or bridge port instead.
      // tour-command.mjs refuses a URL-less tour for the BROWSER driver, where
      // its absence does mean something — the same relaxation `probe` and `init`
      // took when the first native driver landed.
      url: { type: 'url', arg: 'URL', doc: 'the running app, e.g. http://localhost:3000' },
      driver: DRIVER,
      'bundle-id': BUNDLE_ID,
      pid: PID,
      target: { arg: 'LEN', doc: 'how long the video should be: 45, 1:30, 2m' },
      name: { arg: 'N', doc: "profile name (default: the url's hostname)" },
      dir: { arg: 'D', doc: 'where to write it (default: profiles/<name>)' },
      writer: { arg: 'W', doc: 'write the dialogue too: heuristic, cloud, or auto' },
      tone: { arg: 'T', doc: 'sales pitch for this run: dry, benefit, problem, punchy (overrides narration.style)' },
      'max-screens': { type: 'number', arg: 'N', doc: 'how many screens to visit (default: from --target, else 12)' },
      'max-hold': { type: 'number', arg: 'S', doc: 'longest a beat may be held to reach --target, in seconds (default 3.5; a sales pitch wants 6–7)' },
      // Pressing is ON by default: a hero video exists to show what a product
      // does, and what it does lives behind its buttons. See core/plan.mjs.
      'no-press': { type: 'boolean', doc: 'do not press any button (film navigation only)' },
      'follow-buttons': { type: 'boolean', doc: 'deprecated — button grids are explored by default' },
      'no-follow-buttons': { type: 'boolean', doc: 'do not treat grids of buttons as navigation' },
      // Kept so existing commands and saved web-UI runs keep working. Pressing
      // is the default now, so passing it changes nothing.
      'allow-click': { type: 'boolean', doc: 'deprecated — cofisample presses buttons by default' },
      llm: LLM_ENGINE,
      'llm-url': LLM_URL,
      'llm-model': LLM_MODEL,
      'llm-explore': { type: 'boolean', doc: 'let the model find screens the patterns missed' },
      deep: { type: 'boolean', doc: "follow the app's flow forward, not just out from the home screen" },
      'no-deep': { type: 'boolean', doc: 'stay at the front door even when --target is long' },
      'explore-all-cards': { type: 'boolean', doc: 'visit every card in a picker grid, not just one (a chapter per card, a longer walk)' },
      'read-help': { type: 'boolean', doc: "read the app's own Help/Docs page for what it says it does" },
      refuse: { arg: 'A,B', doc: 'labels to leave alone, e.g. "Reindex everything"' },
      allow: { arg: 'A,B', doc: 'deprecated — cofisample presses by default; use --refuse to hold something back' },
      path: { arg: 'A,B,C', doc: 'walk this exact route of control labels, in order' },
      'path-only': { type: 'boolean', doc: 'film only the --path route, skipping discovery' },
      force: { type: 'boolean', doc: 'overwrite an existing profile' },
      films: { arg: 'A,B', doc: 'cut several films from one walk: hero, walkthrough, pitch, social, spotlight, howto, or all' },
      'from-map': { arg: 'FILE', doc: 'cut --films from a saved walk (profiles/<app>.map.json) without the app running' },
      aim: { arg: 'SCREEN', doc: 'with --films spotlight/howto: the screen to aim at (default: the busiest / longest route)' },
      settle: { type: 'number', arg: 'N', doc: 'seconds to let each screen render (default 1.5)' },
      // A site we do not own. Inverts the press policy to an allowlist and
      // relaxes startup/fingerprint, which assume an app you can boot.
      'third-party': { type: 'boolean', doc: 'a public site you do not own: press only what changes the view' },
      'theme-tokens': { arg: 'FILE', doc: 'CSS/JSON design tokens to style captions from' },
      'storage-state': { arg: 'FILE', doc: 'a session saved by login, for apps behind auth' },
    },
  },
  agent: {
    group: 'connect',
    summary: 'tour it again and again, each lap starting from what the last one learned',
    // flags filled in below: a lap IS a tour, so it takes tour's flags plus the
    // three that are about the loop. Spelled once, for the reason `build` is.
  },
  unlearn: {
    group: 'connect',
    summary: 'wipe lessons and the last video, so the next walk starts empty',
    flags: { profile: PROFILE },
  },
  probe: {
    group: 'connect',
    summary: 'report the handles cofisample can drive on that page',
    flags: {
      // Not required any more: a native app has no URL, and the imgui driver
      // finds its target through the bridge port instead.
      url: { type: 'url', arg: 'URL', doc: 'the running app, e.g. http://localhost:3000' },
      driver: DRIVER,
      'bridge-port': { type: 'number', arg: 'N', doc: 'ImGui bridge port (default $COFISAMPLE_BRIDGE_PORT)' },
      'bundle-id': BUNDLE_ID,
      pid: PID,
      settle: { type: 'number', arg: 'N', doc: 'seconds to let the app render first (default 1.5)' },
      'storage-state': { arg: 'FILE', doc: 'a session saved by login, for apps behind auth' },
      // Here it dismisses a consent wall and nothing else — probe never
      // presses. Without it, probing a walled site reads what is UNDER the
      // overlay, so the command used to debug a tour disagreed with the tour.
      'third-party': { type: 'boolean', doc: 'a public site you do not own: dismiss its consent wall before reading' },
    },
  },
  apps: {
    group: 'connect',
    summary: 'list registered applications and profiles on disk',
    flags: {
      add: { arg: 'DIR', doc: 'register the profile in DIR' },
      rm: { arg: 'NAME', doc: 'forget a registered application' },
      prune: { type: 'boolean', doc: 'drop entries whose directory is gone' },
      json: { type: 'boolean', doc: 'machine-readable output' },
      name: { arg: 'N', doc: 'name to register --add under' },
    },
  },
  web: {
    group: 'connect',
    summary: 'browser UI — visual element picker, beat editor',
    flags: { port: { type: 'number', arg: 'N', doc: 'listen here instead of 4180' } },
  },

  // ── Behind a login ─────────────────────────────────────────────────────────
  login: {
    group: 'auth',
    summary: 'open a browser, sign in by hand, save the session',
    flags: {
      profile: PROFILE,
      url: { type: 'url', arg: 'URL', doc: 'the page to sign in on' },
      out: { arg: 'FILE', doc: 'where to write the session (default <profile>/auth.json)' },
    },
  },
  startup: {
    // Prints the profile's human startup steps. Used by the wizard, not typed.
    summary: "print the profile's manual startup steps",
    flags: { profile: PROFILE },
  },
};

// build runs the pipeline stages, so it takes the union of their flags.
COMMANDS.build.flags = {
  ...COMMANDS.capture.flags, ...COMMANDS.degap.flags,
  ...COMMANDS.overlay.flags, ...COMMANDS.narrate.flags, ...COMMANDS.render.flags,
};

// One lap of the agent is one tour, so it accepts every flag a tour does rather
// than a hand-copied subset that would drift the first time tour gained one.
COMMANDS.agent.flags = {
  ...COMMANDS.tour.flags,
  // A profile that already exists names the app to loop against — the web UI
  // reaches `agent` this way, because server-run.mjs always sends --profile.
  profile: PROFILE,
  laps: { type: 'number', arg: 'N', doc: 'how many times to walk the app (default 3, most 5)' },
  // Opt-in: capture needs a browser and render needs ffmpeg, and every lap's
  // screens, flows and lessons are written without either.
  build: { type: 'boolean', doc: 'also capture and render each lap (needs a browser and ffmpeg)' },
  prefer: { type: 'boolean', doc: 'lock this lap\'s path-beam graph after it is scored' },
  'prefer-attempt': {
    arg: 'ID',
    doc: 'lock a remembered attempt (12-hex id) before this run films',
  },
  // Opt-in. The model only ranks graphKeys the probe already produced; dispose
  // still drops invalid keys, refusals and lost attempts. Not --llm-explore —
  // that flag finds screens, and agent-strategy must not turn this one on.
  'llm-path': {
    type: 'boolean',
    doc: 'let llama-server rank path-beam graphs (or --llm / --llm-url); code still validates every key',
  },
  // `agent --films`: films that improve lap by lap (core/films-agent.mjs).
  budget: { arg: 'D', doc: 'with --films: stop after this long — 90s, 30m, 1h (checked between steps)' },
  variants: { type: 'number', arg: 'N', doc: 'with --films: scripts written per film per pass, across the team (default: one per writer)' },
  narrations: { type: 'number', arg: 'N', doc: 'with --films: most model calls this run may spend on dialogue — writers, editor and checker (default 24)' },
  team: { arg: 'SPEC', doc: 'with --films: writer=engine[:model],…,editor=…,checker=… (default: every local model writes, the first edits)' },
};

export const COMMAND_NAMES = Object.keys(COMMANDS);

/**
 * render flags that core/render.sh understands, so cli.mjs's render() builds its
 * bash argv from this table instead of a second hand-written list.
 * --work/--dist are excluded: they are always sent, with profile defaults.
 */
export const RENDER_FORWARD = Object.entries(COMMANDS.render.flags)
  .filter(([, f]) => f.forward)
  .map(([name, f]) => ({ name, boolean: f.type === 'boolean' }));

/** Flags of one command, plus --help, which is accepted everywhere. */
export function flagsOf(command) {
  const spec = COMMANDS[command];
  return spec ? { ...spec.flags, help: { type: 'boolean', doc: 'this' } } : null;
}

/**
 * Is this flag a boolean anywhere? Needed before the command is known, because
 * tokenizing has to decide whether `--loop capture` consumes "capture" as a
 * value. Flag names are consistent across commands, so a global answer is safe.
 */
export function isBooleanFlagName(name) {
  if (name === 'help') return true;
  for (const spec of Object.values(COMMANDS)) {
    const f = spec.flags?.[name];
    if (f) return f.type === 'boolean';
  }
  return false;
}

/** Every command that accepts a flag by this name — for "did you mean" errors. */
export function commandsAccepting(name) {
  return COMMAND_NAMES.filter((c) => COMMANDS[c].flags?.[name]);
}

/** `cofisample help` — one line per command, grouped. */
export function usage(log) {
  log('cofisample <command> [options]');
  for (const [group, title] of GROUPS) {
    log('');
    log(`  ${title}:`);
    for (const name of COMMAND_NAMES.filter((c) => COMMANDS[c].group === group)) {
      log(`    ${name.padEnd(8)} ${COMMANDS[name].summary}`);
    }
  }
  log('');
  log('  Interactive:');
  log('    ./scripts/cofisample ui          terminal wizard');
  log('    ./scripts/cofisample web         browser UI on :4180');
  log('');
  log('  cofisample <command> --help   the flags that command takes');
  log('  See cofisample/README.md for the profile contract.');
}

/** `cofisample <command> --help` — the flags of one command. */
export function commandHelp(command, log) {
  const spec = COMMANDS[command];
  log(`cofisample ${command} — ${spec.summary}`);
  log('');
  const flags = spec.flags || {};
  const names = Object.keys(flags).sort();
  if (names.length === 0) {
    log('  takes no flags');
    return;
  }
  const left = names.map((n) => `--${n}${flags[n].arg ? ` ${flags[n].arg}` : ''}`);
  const width = Math.max(...left.map((s) => s.length));
  names.forEach((n, i) => {
    const req = flags[n].required ? ' (required)' : '';
    log(`  ${left[i].padEnd(width)}  ${flags[n].doc}${req}`);
  });
}
