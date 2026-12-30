// inglenook: Settings screen. Driven by the TV remote (arrows, OK = Enter,
// Back = Escape) or a keyboard. Talks to the local agent's /api/... (see
// agent/settings_api.py).
"use strict";

const $ = s => document.querySelector(s);
const panel = $("#panel");
const params = new URLSearchParams(location.search);
const SETUP = params.has("setup");   // first start without network
let section = null;

// ---- API -------------------------------------------------------------------
async function api(path, body) {
  const opt = { headers: { "X-Inglenook": "1" } };
  if (body !== undefined) {
    opt.method = "POST";
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  const r = await fetch("/api/" + path, opt);
  return r.json();
}

function toast(text, ms = 3500) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), ms);
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k === "nav") { if (v) { el.dataset.nav = ""; el.tabIndex = 0; } }
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

function bars(signal) {
  const n = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
  return h("span", { class: "bars" }, [1, 2, 3, 4].map(i => h("i", { class: i <= n ? "on" : "", style: `height:${6 + i * 5}px` })));
}

// ---- Focus / remote navigation ---------------------------------------------
function navItems(root = document) {
  const box = $("#osk").hidden ? root : $("#osk");
  return [...box.querySelectorAll("[data-nav]")].filter(el => el.offsetParent !== null);
}
function focus(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}
function move(dir) {
  const cur = document.activeElement;
  const items = navItems();
  if (!items.includes(cur)) return focus(items[0]);
  const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  // Up/Down stay on the same side (menu or section); only Left/Right cross.
  const vertical = dir === "ArrowUp" || dir === "ArrowDown";
  const side = $("#osk").hidden ? (panel.contains(cur) ? panel : $("#menu")) : null;
  let best = null, score = Infinity;
  for (const el of items) {
    if (vertical && side && !side.contains(el)) continue;
    if (el === cur) continue;
    const b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    const along = { ArrowRight: dx, ArrowLeft: -dx, ArrowDown: dy, ArrowUp: -dy }[dir];
    const off = vertical ? Math.abs(dx) : Math.abs(dy);
    if (along <= 2) continue;
    const s = along + off * 2.5;
    if (s < score) { score = s; best = el; }
  }
  if (best) focus(best);
}
// Back goes home from anywhere in Settings (the on-screen keyboard closes
// first). It acts on release, and only for a press that started on this
// page, so the Back press that opened Settings from home doesn't carry on.
let backDown = false;
function back() {
  if (!$("#osk").hidden) return closeKeyboard();
  location.href = "/";
}

document.addEventListener("keydown", e => {
  $("#hint").dataset.last = e.key;
  if (section === "remote") showLastKey(e);
  if (e.key === "Escape") { if (!e.repeat) backDown = true; e.preventDefault(); return; }
  if (e.key === "BrowserHome" || e.key === "GoHome") { location.href = "/"; e.preventDefault(); return; }
  if (!$("#osk").hidden && oskKeydown(e)) return;
  if (e.key.startsWith("Arrow")) { move(e.key); e.preventDefault(); }
  else if (e.key === "Enter" || e.key === " ") {
    if (document.activeElement && document.activeElement.dataset.nav !== undefined) document.activeElement.click();
    e.preventDefault();
  } else if (e.key === "Backspace" && $("#osk").hidden) { back(); e.preventDefault(); }
});
document.addEventListener("keyup", e => {
  if (e.key !== "Escape" || !backDown) return;
  backDown = false;
  back();
});

// Mouse: moving over a menu item, button or list entry highlights it like
// the remote does (real movement only, so a resting pointer can't steal it).
document.addEventListener("mousemove", e => {
  if (!e.movementX && !e.movementY) return;
  const el = e.target.closest("[data-nav]");
  if (el && el !== document.activeElement && navItems().includes(el)) focus(el);
});

// ---- Sections --------------------------------------------------------------
const SECTIONS = {
  wifi: renderWifi, remote: renderRemote,
  sound: renderSound, updates: renderUpdates, about: renderAbout, power: renderPower,
};
function open(name, focusPanel = false) {
  section = name;
  if (name === "updates") updMore = false;
  clearTimeout(updTimer);
  panel.classList.remove("scroll");
  for (const it of document.querySelectorAll("#menu .item")) it.classList.toggle("current", it.dataset.section === name);
  panel.replaceChildren();
  Promise.resolve(SECTIONS[name]()).then(() => {
    if (focusPanel) focus(navItems(panel)[0]);
  });
}
for (const it of document.querySelectorAll("#menu .item")) {
  it.tabIndex = 0;
  it.addEventListener("click", () => open(it.dataset.section, true));
  it.addEventListener("focus", () => { if (section !== it.dataset.section) open(it.dataset.section); });
}

// Internet (cable + Wi-Fi) -----------------------------------------------------
// Shows the parts the box's hardware has: a cable (Ethernet) port, Wi-Fi.
const INTERNET_TEXT = {
  full: "", limited: " · local network only, no internet", portal: " · the network wants a sign-in page",
  none: " · no internet", unknown: "",
};
async function renderWifi(rescan = false) {
  const mine = section;
  panel.replaceChildren(h("h2", {}, SETUP ? "Connect to the internet" : "Internet"),
    h("div", { class: "status" }, "Checking…"));
  let st;
  try { st = await api("network"); } catch (e) { st = null; }
  if (section !== mine) return;
  const status = panel.querySelector(".status");
  if (!st) { status.textContent = "Can't reach the box's settings service."; status.className = "status bad"; return; }

  // Summary line
  const extra = INTERNET_TEXT[st.internet] || "";
  if (st.via === "cable") {
    status.textContent = `Online through the cable${extra}`;
  } else if (st.via === "wifi") {
    status.textContent = `Online through Wi-Fi (${st.wifi.ssid})${extra}`;
  } else {
    status.textContent = "Not connected";
  }
  status.className = "status " + (st.online ? (st.internet === "full" || st.internet === "unknown" ? "ok" : "warn") : "warn");
  if (SETUP && st.online) {
    panel.append(h("div", { class: "row" }, h("div", { class: "btn primary", nav: true, onclick: () => { location.href = "/"; } }, "Continue")));
  }

  // Cable (Ethernet)
  if (st.hasEthernet) {
    const e = st.ethernet;
    const line = e.connected
      ? `Connected${e.speedMbps ? ` · ${e.speedMbps >= 1000 ? e.speedMbps / 1000 + " Gb/s" : e.speedMbps + " Mb/s"}` : ""} · ${e.ip}`
      : e.plugged ? "Cable plugged in, connecting…" : "No cable plugged in";
    panel.append(h("div", { class: "block" },
      h("div", { class: "block-title" }, "Cable"),
      h("div", { class: "status " + (e.connected ? "ok" : "") }, line),
      !e.connected ? h("div", { class: "sub" }, "A network cable from your router gives the most reliable picture. It's used automatically when plugged in.") : null,
      e.connected && st.wifi ? h("div", { class: "sub" }, "Wi-Fi is connected too; the cable is used first.") : null));
  }

  // Wi-Fi
  if (!st.hasWifi) return;
  if (st.needsCountry) {
    const block = h("div", { class: "block" });
    panel.append(block);
    return chooseCountry(block);
  }
  const wifiLine = st.wifi ? `Connected to ${st.wifi.ssid} · ${st.wifi.band} · ${st.wifi.ip}` : st.wifiEnabled ? "Not connected" : "Wi-Fi is off";
  const block = h("div", { class: "block" },
    h("div", { class: "block-title" }, "Wi-Fi"),
    h("div", { class: "status " + (st.wifi ? "ok" : "") }, wifiLine),
    h("div", { class: "row" },
      st.wifiEnabled ? h("div", { class: "btn", nav: true, onclick: () => { section = "wifi"; panel.replaceChildren(); renderWifi(true).then(() => focus(navItems(panel)[0])); } }, "Scan again") : null,
      h("div", { class: "btn", nav: true, onclick: async () => {
        const r = await api("wifi/radio", { on: !st.wifiEnabled });
        toast(r.ok ? (st.wifiEnabled ? "Wi-Fi off" : "Wi-Fi on") : r.message);
        setTimeout(() => open("wifi", true), 1500);
      } }, st.wifiEnabled ? "Turn Wi-Fi off" : "Turn Wi-Fi on"),
      st.wifiCountry && !SETUP ? h("div", { class: "btn", nav: true, onclick: async () => {
        await chooseCountry(block, true);
        focus(navItems(block)[0]);
      } }, `Country: ${st.wifiCountry}`) : null));
  panel.append(block);
  if (!st.wifiEnabled) return;
  const list = h("div", { class: "list" }, h("div", { class: "sub" }, rescan ? "Scanning for networks…" : "Looking for networks…"));
  block.append(list);
  let nets;
  try { nets = await api("wifi/networks" + (rescan ? "?rescan=1" : "")); } catch (e) { nets = []; }
  if (section !== mine) return;
  list.replaceChildren(...(nets.length ? nets.map(n => netRow(n)) : [h("div", { class: "sub" }, "No networks found.")]));
}

// Wi-Fi country (first start, or "Country: XX"): first letter, then country.
// The radio stays off until it's known: it decides the allowed channels.
async function chooseCountry(block, cancel = false) {
  const mine = section;
  let all;
  try { all = await api("wifi/countries"); } catch (e) { all = []; }
  if (section !== mine) return;
  const byLetter = {};
  for (const c of all) {
    const l = c.name.normalize("NFD")[0].toUpperCase();     // Åland Islands -> A
    (byLetter[l] = byLetter[l] || []).push(c);
  }
  const title = h("div", { class: "block-title" }, "Wi-Fi: which country are you in?");
  const letters = () => {
    block.replaceChildren(title,
      h("div", { class: "sub" }, "Wi-Fi rules differ per country. Choose the first letter of yours."),
      h("div", { class: "row letters" }, Object.keys(byLetter).sort().map(l =>
        h("div", { class: "btn", nav: true, onclick: () => countries(l) }, l))),
      cancel ? h("div", { class: "row" }, h("div", { class: "btn", nav: true, onclick: () => open("wifi", true) }, "Cancel")) : "");
  };
  const countries = l => {
    block.replaceChildren(title,
      h("div", { class: "row" }, h("div", { class: "btn", nav: true, onclick: () => {
        letters();
        focus(navItems(block).find(el => el.textContent === l));
      } }, "‹ Another letter")),
      h("div", { class: "cols countries" }, byLetter[l].map(c =>
        h("div", { class: "opt", nav: true, onclick: () => setCountry(c) }, h("span", { class: "name" }, c.name)))));
    focus(block.querySelector(".opt"));
  };
  if (!all.length) block.replaceChildren(title, h("div", { class: "sub" }, "Can't read the list of countries. Use a network cable for now."));
  else letters();
}

async function setCountry(c) {
  toast(`Turning Wi-Fi on for ${c.name}…`, 60000);
  let r;
  try { r = await api("wifi/country", { country: c.code }); } catch (e) { r = { ok: false, message: "Couldn't set the Wi-Fi country." }; }
  toast(r.message);
  if (!r.ok) return;
  section = "wifi";
  await renderWifi(true);          // fresh scan: the radio was off until now
  focus(navItems(panel)[0]);
}

function netRow(n) {
  return h("div", { class: "net", nav: true, onclick: () => chooseNetwork(n) },
    bars(n.signal),
    h("span", { class: "name" }, n.ssid),
    n.inUse ? h("span", { class: "badge ok" }, "Connected") : n.saved ? h("span", { class: "badge" }, "Saved") : null,
    h("span", { class: "meta" }, `${n.secure ? "Locked · " : "Open · "}${n.bands.join(" + ")}`));
}

async function chooseNetwork(n) {
  if (n.inUse) {
    // Offer to forget the current network.
    panel.querySelector(".list").replaceChildren(
      h("div", { class: "sub" }, `${n.ssid} is connected.`),
      h("div", { class: "row" },
        h("div", { class: "btn danger", nav: true, onclick: async () => { toast((await api("wifi/forget", { ssid: n.ssid })).message); open("wifi", true); } }, "Forget this network"),
        h("div", { class: "btn", nav: true, onclick: () => open("wifi", true) }, "Cancel")));
    focus(navItems(panel).find(el => el.textContent === "Cancel"));
    return;
  }
  if (n.secure && !n.saved) {
    openKeyboard(`Password for ${n.ssid}`, pw => connect(n.ssid, pw));
  } else {
    connect(n.ssid, "");
  }
}

async function connect(ssid, password) {
  toast(`Connecting to ${ssid}…`, 60000);
  const r = await api("wifi/connect", { ssid, password });
  toast(r.message);
  if (r.ok && SETUP) { setTimeout(() => { location.href = "/"; }, 2000); return; }
  open("wifi", true);
}

// TV remote ------------------------------------------------------------------
async function renderRemote() {
  const c = await api("cec");
  panel.replaceChildren(h("h2", {}, "TV remote"),
    h("div", { class: "sub" }, "The TV passes its remote's buttons to this box over HDMI (CEC)."),
    h("div", { class: "status " + (c.ok ? "ok" : "bad") }, c.ok ? "Connected to the TV" : "No answer from the TV"),
    h("div", { class: "sub" }, c.detail),
    h("div", { class: "row" }, h("div", { class: "btn", nav: true, onclick: async () => {
      toast("Reconnecting to the TV…", 15000);
      const r = await api("cec/reconnect", {});
      toast(r.message);
      open("remote", true);
    } }, "Reconnect to TV")),
    h("div", { class: "sub" }, "Button test: press any button on your remote (Back goes home)."),
    h("div", { class: "big", id: "lastkey" }, "—"));
}
const KEY_NAMES = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Enter: "OK",
  Escape: "Back", BrowserHome: "Home", MediaPlay: "Play / Pause", MediaPause: "Pause", MediaStop: "Stop",
  MediaFastForward: "Fast forward", MediaRewind: "Rewind", MediaTrackNext: "Next", MediaTrackPrevious: "Previous" };
function showLastKey(e) {
  const el = $("#lastkey");
  if (el) el.textContent = KEY_NAMES[e.key] || e.key;
}

// Sound ----------------------------------------------------------------------
function renderSound() {
  panel.replaceChildren(h("h2", {}, "Sound"),
    h("div", { class: "sub" }, "Sound goes to the TV over HDMI. Use the TV remote for volume."),
    h("div", { class: "row" }, h("div", { class: "btn primary", nav: true, onclick: playTone }, "Play test sound")));
}
function playTone() {
  const ctx = new AudioContext();
  const notes = [523.25, 659.25, 783.99];
  notes.forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.35);
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + i * 0.35 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.35 + 0.33);
    o.connect(g).connect(ctx.destination);
    o.start(ctx.currentTime + i * 0.35);
    o.stop(ctx.currentTime + i * 0.35 + 0.35);
  });
  toast("Playing test sound…", 1500);
}

// Updates --------------------------------------------------------------------
// inglenook updates (from the update source, signed by its publisher) and system
// updates (Raspberry Pi OS). Nothing installs unless chosen here (or the
// viewer switched on the automatic options). Previous inglenook versions stay
// installed for going back. All work happens in inglenook-update (root); this
// page only asks and shows its progress.
let updTimer = null;
// Two views, both fitting on the screen without scrolling (the old single
// page hid the whole System part below the panel's edge): the main view has
// what viewers need (status, Check now, Install, the automatic switches);
// "More options…" holds the rare things (older versions, undoing a system
// update, the update source).
let updMore = false;
const yesNo = on => on ? "On" : "Off";
async function renderUpdates() {
  const mine = section;
  clearTimeout(updTimer);
  let st;
  try { st = await api("update"); } catch (e) { st = null; }
  if (section !== mine) return;
  const keepFocus = document.activeElement && panel.contains(document.activeElement) ? document.activeElement.textContent : null;
  if (!st) { panel.replaceChildren(h("h2", {}, "Updates"), h("div", { class: "status bad" }, "Can't reach the box's settings service.")); return; }
  const n = st.inglenook || {}, sy = st.system || {}, src = st.source || {}, job = st.job || {};
  const running = job.status === "running";
  const ask = async body => {
    const r = await api("update", body);
    toast(r.message);
    setTimeout(() => renderUpdates(), 800);
  };
  const twice = (label, confirm, fn, cls = "") => {       // press OK twice for big steps
    let armed = false;
    return h("div", { class: "btn " + cls, nav: true, onclick: e => {
      if (!armed) { armed = true; e.currentTarget.textContent = confirm; return; }
      fn();
    } }, label);
  };
  const btn = (label, onclick, cls = "") => h("div", { class: "btn " + cls, nav: true, onclick }, label);
  const view = fresh => { updMore = fresh; renderUpdates().then(() => focus(navItems(panel)[0])); };
  const kids = [h("h2", {}, updMore ? "Updates · more options" : "Updates")];

  if (running || job.status === "failed") {
    kids.push(h("div", { class: "status " + (running ? "warn" : "bad") },
      running ? (job.message || "Working…") : `Last update task failed: ${job.message || ""}`));
    if (running) kids.push(h("div", { class: "sub" }, "You can keep using the box. The TV may go blank for a moment when inglenook restarts."));
  }
  const latest = n.latest;

  if (!updMore) {
    const inglenookLine = n.error ? n.error
      : n.available && latest && n.latestFailed ? `inglenook ${latest.version} didn't start on this box, so it went back to ${n.current}`
      : n.available && latest ? `inglenook ${latest.version} is available`
      : latest ? "inglenook is up to date" : "inglenook: not checked yet";
    const sysLine = sy.error ? sy.error
      : sy.checkedAt === undefined ? "System: not checked yet"
      : sy.upgradable ? `${sy.upgradable} system updates${sy.security ? ` (${sy.security} security)` : ""}`
      : "The system is up to date";
    kids.push(
      h("div", { class: "status " + (n.available ? "warn" : n.error ? "bad" : "ok") }, inglenookLine),
      n.available && latest && latest.notes ? h("div", { class: "sub" }, latest.notes) : null,
      h("div", { class: "status " + (sy.security ? "warn" : sy.error ? "bad" : sy.upgradable ? "" : "ok") },
        sysLine + (sy.checkedAt ? ` · checked ${sy.checkedAt}` : "")),
      sy.rebootRequired ? h("div", { class: "status warn" }, "Restart the box to finish the last system update.") : null,
      running ? null : h("div", { class: "row" },
        btn("Check now", async () => { toast((await api("update/check", {})).message); setTimeout(renderUpdates, 1500); }),
        n.available && latest ? twice(n.latestFailed ? `Try inglenook ${latest.version} again` : `Install inglenook ${latest.version}`, "Press OK again to install", () => ask({ action: "install", version: latest.version }), n.latestFailed ? "" : "primary") : null,
        sy.upgradable ? twice("Install system updates", "Takes minutes · press OK again", () => ask({ action: "system-install" }), "primary") : null,
        sy.rebootRequired ? btn("Restart…", () => open("power", true)) : null),
      running ? null : h("div", { class: "block" },
        h("div", { class: "block-title" }, "Install automatically"),
        h("div", { class: "row" },
          btn(`inglenook updates: ${yesNo(src.autoInstall)}`, () => ask({ action: "auto-install", on: !src.autoInstall }), src.autoInstall ? "on" : ""),
          btn(`Security updates: ${yesNo(sy.autoSecurity)}`, () => ask({ action: "auto-security", on: !sy.autoSecurity }), sy.autoSecurity ? "on" : ""))),
      running ? null : h("div", { class: "row" }, btn("More options…", () => view(true))));
  } else {
    kids.push(h("div", { class: "row" }, btn("‹ Back to Updates", () => view(false))));
    // Earlier inglenook versions (kept for going back).
    const others = (n.installed || []).filter(v => v !== n.current);
    kids.push(h("div", { class: "block" },
      h("div", { class: "block-title" }, "Go back to an earlier inglenook"),
      h("div", { class: "sub" }, `Running ${n.current || "?"}.` + (others.length ? "" : " No earlier versions on this box.")),
      others.length && !running ? h("div", { class: "row" }, others.map(v => twice(`Use ${v}${v === n.previous ? " (previous)" : ""}${(n.failed || []).includes(v) ? " (didn't start)" : ""}`, `Press OK again to switch to ${v}`, () => ask({ action: "activate", version: v })))) : null));
    if (sy.undoable && !running) {
      kids.push(h("div", { class: "block" },
        h("div", { class: "block-title" }, "Undo the last system update"),
        h("div", { class: "row" }, twice("Undo last system update", "Press OK again to undo", () => ask({ action: "system-undo" })))));
    }
    // Update source.
    const pend = st.pendingSource;
    const sb = h("div", { class: "block" },
      h("div", { class: "block-title" }, "Update source"),
      h("div", { class: "sub" }, src.url ? src.url : "Not set. Ask whoever set up this box for the address."),
      src.fingerprint ? h("div", { class: "sub" }, `Publisher key: ${src.fingerprint}`) : null);
    if (pend && !running) {
      sb.append(h("div", { class: "status warn" }, `Found inglenook ${pend.latestVersion} at ${pend.url}`),
        h("div", { class: "sub" }, `Publisher key: ${pend.fingerprint}. Only trust it if it matches what the publisher shows.`),
        h("div", { class: "row" },
          twice("Trust this source", "Press OK again to trust it", () => ask({ action: "trust-source", url: pend.url, fingerprint: pend.fingerprint }), "primary"),
          btn("Cancel", () => ask({ action: "reset-source" }))));
    } else if (!running) {
      sb.append(h("div", { class: "row" },
        btn("Change source…", () => openKeyboard("Update source address (https://…)", url => {
          if (url.trim()) ask({ action: "probe-source", url: url.trim() });
        }, { secret: false, action: "Look up", initial: src.url || "https://" })),
        src.default && src.url !== src.default ? twice("Use the default source", "Press OK again to reset", () => ask({ action: "reset-source" })) : null));
    }
    kids.push(sb);
  }

  panel.replaceChildren(...kids.filter(Boolean));
  if (keepFocus) focus(navItems(panel).find(el => el.textContent === keepFocus) || navItems(panel)[0]);
  if (running) updTimer = setTimeout(() => { if (section === "updates") renderUpdates(); }, 2000);
}

// About ----------------------------------------------------------------------
async function renderAbout() {
  const a = await api("about");
  const rows = [
    ["Box name", a.hostname], ["Network", a.network], ["IP address", a.ip || "—"],
    ["Software", a.version], ["System", a.os], ["Firefox", a.firefox],
    ["uBlock Origin", a.ublock], ["Remote extension", a.remoteExtension],
    ["Storage free", `${a.storageFreeGB} of ${a.storageTotalGB} GB`], ["Memory free", `${a.memoryFreeMB} MB`],
    ["Temperature", `${a.temperatureC} °C`], ["Running for", `${a.uptimeHours} hours`],
  ];
  panel.replaceChildren(h("h2", {}, "About this box"),
    h("div", { class: "facts" }, rows.flatMap(([k, v]) => [h("div", { class: "k" }, k), h("div", {}, String(v || "—"))])));
}

// Restart & power ------------------------------------------------------------
function renderPower() {
  let armed = null;
  const act = (action, label) => h("div", { class: "btn" + (action === "poweroff" ? " danger" : ""), nav: true, onclick: async e => {
    if (armed !== action) {       // press twice to confirm
      armed = action;
      e.currentTarget.textContent = `Press OK again to ${label.toLowerCase()}`;
      return;
    }
    const r = await api("power", { action });
    toast(r.message, 10000);
  } }, label);
  panel.replaceChildren(h("h2", {}, "Restart & power"),
    h("div", { class: "sub" }, "Restarting takes about a minute. After powering off, unplug and plug in the box to start it again."),
    h("div", { class: "row" }, act("restart", "Restart"), act("poweroff", "Power off")));
}

// ---- On-screen keyboard ----------------------------------------------------
const LAYERS = {
  lower: ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"],
  upper: ["1234567890", "QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"],
  symbols: ["!@#$%^&*()", "-_=+[]{}\\|", ";:'\",.<>/?", "`~€£¥§°"],
};
let osk = null;
function openKeyboard(title, done, opts = {}) {
  // opts: secret (default true: dots, Show/Hide key), action (button label),
  // initial (starting text).
  const secret = opts.secret !== false;
  osk = { text: opts.initial || "", layer: "lower", show: !secret, secret,
          action: opts.action || "Connect", done, back: document.activeElement };
  $("#osk-title").textContent = title;
  $("#osk").hidden = false;
  drawKeyboard();
  focus(navItems()[10]);   // "q"
}
function closeKeyboard() {
  $("#osk").hidden = true;
  const b = osk && osk.back;
  osk = null;
  if (b && document.contains(b)) focus(b); else focus(navItems(panel)[0]);
}
function drawKeyboard() {
  $("#osk-text").textContent = osk.show ? osk.text : "\u2022".repeat(osk.text.length);
  const keys = $("#osk-keys");
  const before = [...keys.querySelectorAll(".key")].indexOf(document.activeElement);
  const key = (label, act, cls = "") => {
    const k = h("div", { class: "key " + cls, nav: true, onclick: act }, label);
    k.dataset.k = label;
    return k;
  };
  const type = c => { osk.text += c; if (osk.layer === "upper") osk.layer = "lower"; drawKeyboard(); };
  const rows = LAYERS[osk.layer].map(r => h("div", { class: "osk-row" }, [...r].map(c => key(c, () => type(c)))));
  rows.push(h("div", { class: "osk-row" },
    key("Shift", () => { osk.layer = osk.layer === "upper" ? "lower" : "upper"; drawKeyboard(); }, "wide" + (osk.layer === "upper" ? " on" : "")),
    key(osk.layer === "symbols" ? "abc" : "#+=", () => { osk.layer = osk.layer === "symbols" ? "lower" : "symbols"; drawKeyboard(); }, "wide"),
    key("Space", () => type(" "), "xwide"),
    key("Delete", () => { osk.text = osk.text.slice(0, -1); drawKeyboard(); }, "wide"),
    osk.secret ? key(osk.show ? "Hide" : "Show", () => { osk.show = !osk.show; drawKeyboard(); }, "wide") : null,
    key(osk.action, () => { const t = osk.text, d = osk.done; closeKeyboard(); d(t); }, "wide primary")));
  keys.replaceChildren(...rows);
  // Keep the highlight on the same spot after redrawing (layers share a shape).
  const all = [...keys.querySelectorAll(".key")];
  if (before >= 0) focus(all[Math.min(before, all.length - 1)]);
}
// A real keyboard can type straight into the on-screen keyboard.
// (Remote buttons are arrows/OK/Back, never printable.) Returns true if handled.
function oskKeydown(e) {
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
    osk.text += e.key; drawKeyboard(); e.preventDefault(); return true;
  }
  if (e.key === "Backspace") { osk.text = osk.text.slice(0, -1); drawKeyboard(); e.preventDefault(); return true; }
  return false;
}

// ---- Start -----------------------------------------------------------------
const first = params.get("section") || (SETUP ? "wifi" : "wifi");
open(first);
focus(SETUP ? null : $(`#menu [data-section="${first}"]`));
if (SETUP) { $("#title").textContent = "Welcome"; setTimeout(() => focus(navItems(panel)[0] || $("#menu .item")), 2500); }
