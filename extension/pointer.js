// inglenook remote: "locate pointer" on every page (cards and sites).
// sway hides the pointer while keys are pressed and when the mouse is idle
// (see /etc/inglenook/sway.conf). Ctrl shows it again (via the agent) and
// plays a shrinking ring around it so you can find it.
"use strict";

(() => {
  // The pointer doesn't move between pages, so the background script keeps
  // its last known position for pages that haven't seen it move yet.
  let pos = null;
  browser.runtime.sendMessage({ type: "pointer-get" }).then(p => { if (p && !pos) pos = p; }, () => {});

  window.addEventListener("mousemove", e => {
    // Firefox also fires synthetic moves after scrolling/layout changes;
    // those have no movement, so they don't count.
    if (!e.movementX && !e.movementY) return;
    pos = { x: e.clientX, y: e.clientY };
    browser.runtime.sendMessage({ type: "pointer-set", pos }).catch(() => {});
  }, true);

  function locate() {
    const p = pos || { x: innerWidth / 2, y: innerHeight / 2 };
    const ring = document.createElement("div");
    ring.className = "inglenook-locate";
    ring.style.left = p.x + "px";
    ring.style.top = p.y + "px";
    (document.body || document.documentElement).appendChild(ring);
    ring.addEventListener("animationend", () => ring.remove());
  }

  window.addEventListener("keydown", e => {
    if (e.key === "Control" && !e.repeat) {
      browser.runtime.sendMessage({ type: "pointer-show" }).catch(() => {});
      locate();
    }
  }, true);
})();
