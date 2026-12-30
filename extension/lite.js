// inglenook remote: "lite mode" for websites, loaded at document_start (before the
// page's own scripts) on every site.
//
// The Pi 4 can't afford some modern web effects. Measured on Vivarium
// (2026-12-29, frames per second drawn by the page): as is 1.3-1.7; with its
// muted background trailer stopped 2.3-2.4; plus no frosted-glass blur 3.0;
// plus no falling-snow canvases (site rule) 10. So on every site:
//
//   - backdrop-filter (frosted glass) is switched off: pages keep working,
//     they just lose the blur behind panels;
//   - a muted video that starts by itself (background trailers, previews) is
//     stopped and unloaded. Anything started by the viewer (OK/Enter, a
//     click, a media key within the last 3 s; arrows don't count) plays normally, and videos
//     that autoplay with sound (live TV) aren't touched.
//     A card can opt out with the rule "allowBackgroundVideo": true.
"use strict";

(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { backdrop-filter: none !important; }";
  (document.head || document.documentElement).appendChild(style);

  let allow = false;
  let lastUserAction = 0;
  const acted = () => { lastUserAction = Date.now(); };
  // OK, Space and media keys start things; arrows only move around. TV-style
  // sites play a muted preview of whatever gets focus, and an arrow press
  // used to count as "the viewer started it" (seen on Vivarium 2026-12-29:
  // its hero trailer started on the first Down).
  window.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " " || e.key.startsWith("Media")) acted();
  }, true);
  window.addEventListener("mousedown", acted, true);
  window.addEventListener("pointerdown", acted, true);

  function stop(v) {
    if (allow || !v.muted || v.dataset.inglenookUserVideo) return;
    if (Date.now() - lastUserAction < 3000) { v.dataset.inglenookUserVideo = "1"; return; }
    v.pause();
    v.removeAttribute("src");
    for (const s of v.querySelectorAll("source")) s.remove();
    try { v.load(); } catch (e) { /* ignore */ }
    v.dataset.inglenookStopped = "1";
  }
  // "play" doesn't bubble, so listen in the capture phase.
  document.addEventListener("play", e => { if (e.target instanceof HTMLVideoElement) stop(e.target); }, true);
  document.addEventListener("playing", e => { if (e.target instanceof HTMLVideoElement) stop(e.target); }, true);

  browser.runtime.sendMessage({ type: "get-rules", peek: true }).then(r => {
    allow = !!(r && r.rules && r.rules.allowBackgroundVideo);
    if (!allow) for (const v of document.querySelectorAll("video")) if (!v.paused) stop(v);
  }, () => {});
})();
