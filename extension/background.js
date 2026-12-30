// inglenook remote: background script.
// - Opens each site in a brand-new tab (closing the others), so no history,
//   sessionStorage or page state carries over between visits.
// - Back: goes back in the tab; when there's nothing to go back to, returns
//   to the card screen.
// - Reaching the card screen wipes browsing data: all cookies, cache,
//   history, form data, downloads, service workers, plus local storage and
//   IndexedDB of every site visited (by host, so extension storage such as
//   uBlock Origin's lists is left alone).
"use strict";

const HOME = "http://127.0.0.1:8080/";
const visitedHosts = new Set();
const lastNavigation = new Map(); // tabId -> timestamp of the last navigation
const navCount = new Map();       // tabId -> site page loads + in-page navigations
// Set when a site was visited since the last wipe. The card screen used to be
// wiped twice per visit (before opening it and again when it loaded), and
// every wipe clears the whole cache, which is slow on the Pi.
let dirty = true;

function isSite(url) {
  return /^https?:/.test(url) && !url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost");
}

function noteNavigation(details) {
  if (details.frameId === 0) lastNavigation.set(details.tabId, Date.now());
  if (!isSite(details.url)) return;
  dirty = true;
  if (details.frameId === 0) navCount.set(details.tabId, (navCount.get(details.tabId) || 0) + 1);
  try { visitedHosts.add(new URL(details.url).hostname); } catch (e) { /* ignore */ }
}
browser.webNavigation.onCommitted.addListener(noteNavigation);
browser.webNavigation.onHistoryStateUpdated.addListener(noteNavigation);

async function wipe(force = false) {
  if (!dirty && !force) return;
  dirty = false;
  const hosts = [...visitedHosts];
  visitedHosts.clear();
  await browser.browsingData.remove({ since: 0 }, {
    cache: true, cookies: true, history: true, formData: true,
    downloads: true, serviceWorkers: true,
  });
  if (hosts.length) {
    // Include the parent domains too (www.example.com -> example.com).
    const all = new Set(hosts);
    for (const h of hosts) {
      const parts = h.split(".");
      for (let i = 1; i < parts.length - 1; i++) all.add(parts.slice(i).join("."));
    }
    await browser.browsingData.remove({ hostnames: [...all] }, { localStorage: true, indexedDB: true });
  }
  console.log(`inglenook: fresh session (cleared data of ${hosts.length} site host(s))`);
}

// Open url in a brand-new tab and close every other tab.
async function openFresh(url) {
  const old = await browser.tabs.query({});
  const tab = await browser.tabs.create({ url, active: true });
  if (isSite(url)) visitStart.add(tab.id);
  const ids = old.map(t => t.id).filter(id => id !== tab.id);
  if (ids.length) await browser.tabs.remove(ids);
  return tab;
}

// Wipe first, then open the card screen: wiping (cache, service workers)
// while the new page loads can cut that load off and leave a blank tab.
// Safety net: if the card screen hasn't finished loading in 5 s, reload it.
async function goHome() {
  await wipe();
  const tab = await openFresh(HOME);
  let loaded = false;
  const done = d => { if (d.tabId === tab.id && d.frameId === 0) loaded = true; };
  browser.webNavigation.onCompleted.addListener(done);
  setTimeout(async () => {
    browser.webNavigation.onCompleted.removeListener(done);
    if (!loaded) {
      try { await browser.tabs.update(tab.id, { url: HOME }); } catch (e) { /* tab gone */ }
    }
  }, 5000);
}

// Back on the first page of a visit goes home at once (the tab has only ever
// shown one page, so there's nothing to go back to). Otherwise go back, and
// if no navigation follows within 700 ms (in-page states the browser had
// already dropped), go home. This used to wait 900 ms on every first page.
async function back(tabId) {
  if ((navCount.get(tabId) || 0) <= 1) return goHome();
  const before = lastNavigation.get(tabId) || 0;
  try { await browser.tabs.goBack(tabId); } catch (e) { return goHome(); }
  setTimeout(() => {
    if ((lastNavigation.get(tabId) || 0) === before) goHome();
  }, 700);
}
browser.tabs.onRemoved.addListener(id => { navCount.delete(id); lastNavigation.delete(id); });


// ---- Per-site rules (from the cards in sites.json) ----------------------
let sitesCache = { at: 0, sites: [] };
async function sites() {
  if (Date.now() - sitesCache.at > 10000) {
    try {
      const r = await fetch(HOME + "sites.json", { cache: "no-store" });
      sitesCache = { at: Date.now(), sites: (await r.json()).sites || [] };
    } catch (e) { /* keep the old copy */ }
  }
  return sitesCache.sites;
}
const bareHost = h => h.toLowerCase().replace(/^www\./, "");
async function rulesFor(url) {
  let host;
  try { host = bareHost(new URL(url).hostname); } catch (e) { return {}; }
  for (const s of await sites()) {
    const hosts = [s.url, ...((s.rules && s.rules.hosts) || [])].map(u => {
      try { return bareHost(new URL(u.includes("://") ? u : "https://" + u).hostname); } catch (e) { return ""; }
    });
    if (hosts.some(h => h && (host === h || host.endsWith("." + h)))) return s.rules || {};
  }
  return {};
}

// Tabs opened from a card: the first site page in them counts as "start of
// the visit" (auto-click happens there once, not again after Back).
const visitStart = new Set();
// A card's own zoom rule (the box-wide Text size setting is gone,
// 2026-12-30: sites stay at 100% unless a card says otherwise).
browser.webNavigation.onCompleted.addListener(async d => {
  if (d.frameId !== 0 || !isSite(d.url)) return;
  const rules = await rulesFor(d.url);
  const zoom = typeof rules.zoom === "number" ? rules.zoom : 1;
  try {
    await browser.tabs.setZoom(d.tabId, Math.min(3, Math.max(0.3, zoom)));
  } catch (e) { /* tab gone */ }
});

// Last known pointer position (pages hide the pointer until it moves).
let pointerPos = null;

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg && msg.type) {
    case "open-site":
      if (typeof msg.url === "string" && /^https?:\/\//.test(msg.url)) return openFresh(msg.url).then(() => true);
      return Promise.resolve(false);
    case "get-rules": {
      const tabId = sender.tab && sender.tab.id;
      const first = visitStart.has(tabId);
      if (!msg.peek) visitStart.delete(tabId);   // lite.js only peeks
      return rulesFor(sender.url).then(rules => ({ rules, first }));
    }
    case "pointer-show":
      // sway hides the pointer on any key, Ctrl included; ask the agent to
      // bring it back (only the extension may call this).
      return fetch(HOME + "api/show-pointer", { method: "POST", headers: { "X-Inglenook": "1" } })
        .then(() => true, () => false);
    case "pointer-get":
      return Promise.resolve(pointerPos);
    case "pointer-set":
      pointerPos = msg.pos;
      return Promise.resolve(true);
    case "back":
      return back(sender.tab.id).then(() => true);
    case "home":
      return goHome().then(() => true);
    case "home-loaded":
      return wipe().then(() => true);   // no-op unless a site was visited
  }
  return Promise.resolve(false);
});

// Start every browser run from a clean state as well.
wipe(true);
