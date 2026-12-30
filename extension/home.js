// inglenook remote: runs on the card screen (http://127.0.0.1:8080/).
// Marks the page as running inside the box and passes "open this site"
// requests from the page to the background script (pages can't call
// extension APIs themselves).
"use strict";

document.documentElement.dataset.inglenookExtension = "1";

window.addEventListener("message", e => {
  if (e.source !== window || !e.data || e.data.inglenook !== "open-site") return;
  browser.runtime.sendMessage({ type: "open-site", url: String(e.data.url) });
});

browser.runtime.sendMessage({ type: "home-loaded" });
