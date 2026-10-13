// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Sound and caption-track controls for the viewer.
 *
 * Split out of player.js, which was already at its size limit — and this is a
 * clean seam: it is the only part of the player that touches video.muted or
 * video.textTracks, and the only part with anything to do when a video has no
 * audio at all (which, until `cofisample narrate` existed, was every video).
 *
 * Two defaults that are deliberate rather than incidental:
 *
 *   Start UNMUTED when the video has sound. This player never autoplays —
 *   playback only ever begins from a user gesture (player.js's play()), so the
 *   browser policy that blocks unmuted autoplay does not apply. Muting by
 *   default here would defend against a problem this page does not have, at the
 *   cost of narration nobody hears unless they find the button. If a page ever
 *   does gain autoplay, mute it there, at the point that needs it.
 *
 *   Start with captions OFF. The <track> text duplicates the burned-in cards,
 *   so showing both stacks two copies of every line on top of each other. The
 *   track exists for people who need it and for machines that read it.
 */

(() => {
  /**
   * Wire the mute and CC buttons to a video element.
   *
   * @param opts { video, muteBtn, ccBtn, say }  say(message, kind) reports to
   *        the viewer's status line — a control that silently does nothing is
   *        the failure mode this player is written to avoid.
   * @returns { apply(content) }  call whenever the manifest is (re)resolved.
   */
  function attach(opts) {
    const { video, muteBtn, ccBtn } = opts;
    const say = opts.say || (() => {});

    function paintMute() {
      muteBtn.setAttribute('aria-pressed', String(video.muted));
      muteBtn.textContent = video.muted ? '🔇' : '🔊';
      muteBtn.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute');
    }

    muteBtn.addEventListener('click', () => {
      video.muted = !video.muted;
      paintMute();
      say(video.muted ? 'muted' : 'sound on');
    });

    ccBtn.addEventListener('click', () => {
      const tracks = Array.from(video.textTracks);
      if (tracks.length === 0) {
        say('no caption track loaded', 'error');
        return;
      }
      const on = tracks[0].mode !== 'showing';
      for (const t of tracks) t.mode = on ? 'showing' : 'disabled';
      ccBtn.setAttribute('aria-pressed', String(on));
      say(on ? 'captions on' : 'captions off');
    });

    /**
     * Show each control only if it controls something. An unmute button over a
     * silent video, or a CC button with no track behind it, is a control that
     * does nothing when pressed.
     */
    function apply(content) {
      // Audible when there is anything to hear. A silent video stays muted so
      // the element's state matches what the (hidden) control would claim.
      video.muted = content.audio !== true;
      paintMute();
      muteBtn.hidden = content.audio !== true;

      const hasCaptions = (content.captions || []).length > 0;
      ccBtn.hidden = !hasCaptions;
      if (hasCaptions) {
        for (const t of video.textTracks) t.mode = 'disabled';
        ccBtn.setAttribute('aria-pressed', 'false');
      }
    }

    return { apply };
  }

  /**
   * Append a <track> per caption the manifest lists. Called from applySources
   * because tracks must be in the DOM before video.load() for the browser to
   * pick them up.
   */
  function appendTracks(video, captions) {
    for (const c of captions || []) {
      if (!c || !c.src) continue;
      const node = document.createElement('track');
      node.kind = 'captions';
      node.src = c.src;
      node.srclang = c.srclang || 'en';
      node.label = c.label || 'Captions';
      video.appendChild(node);
    }
  }

  window.cofisampleAudio = { attach, appendTracks };
})();
