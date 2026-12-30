// inglenook remote: TV-remote navigation on websites.
// Works with the minimal remote (arrows, OK, Back); Home and the media keys
// are shortcuts when the TV forwards them. The box maps the TV remote to
// keys: arrows, OK = Enter, Back = Escape, Home/Menu = BrowserHome, media
// buttons = Media* keys.
//   Arrows  move a visible focus ring to the nearest clickable thing in
//           that direction, scrolling the page or a sideways row to reach
//           it (just scroll when there's none); Left/Right inside a text
//           box move the cursor instead.
//   OK      clicks the focused thing (play/pause on a full-screen video).
//   Back    leaves full screen, else goes back a page, else to the cards;
//           held for ~0.8 s: straight to the cards.
//   Home    straight to the cards.
//   Play/Pause/Stop/Rewind/Fast-forward: the video on the page.
//
// Sites with their own TV-remote navigation (card rule "siteRemote") get
// the keys first: arrows, OK, media keys and Back go to the page, and the
// box only acts on the ones the page leaves alone. Home and a held Back
// always belong to the box.
"use strict";

const CANDIDATES = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
  "video[controls]", "[role=button]", "[role=link]", "[role=menuitem]", "[role=tab]", "[role=option]",
  "[role=checkbox]", "[onclick]", "[tabindex]:not([tabindex='-1'])", "[contenteditable=true]",
].join(",");
const FOCUS_CLASS = "inglenook-focus";
let current = null;
let siteRemote = null;   // card rule: true, or a CSS selector that must match

// Rect tests first (one layout pass), the costly style checks only for what
// passes. Things up to one screen above or below count too, so Down reaches
// the next row instead of scrolling blindly.
function onScreen(r) {
  return r.width >= 4 && r.height >= 4 &&
    r.bottom >= 0 && r.right >= 0 && r.top <= innerHeight && r.left <= innerWidth;
}
function nearScreen(r) {
  return r.width >= 4 && r.height >= 4 &&
    r.bottom >= -innerHeight && r.top <= 2 * innerHeight && r.right >= 0 && r.left <= 2 * innerWidth;
}
// Hidden ones out, including things inside a transparent or hidden parent:
// carousels stack all their slides in one place and fade out all but one,
// and a slide's buttons have opacity 1 themselves (measured on Vivarium: 8
// stacked hero slides, each with Play/Add/Details, and a second, faded-out
// copy of its Top 10 list).
function shown(el) {
  if (el.disabled) return false;
  return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
}
function visible(el) { return onScreen(el.getBoundingClientRect()) && shown(el); }

// Can el (at rect r, off screen) be scrolled into view? Not when a parent
// that doesn't scroll on that axis cuts it off (a carousel track moved
// sideways with overflow: hidden).
function reachable(el, r, styles) {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    let s = styles.get(p);
    if (!s) { s = getComputedStyle(p); styles.set(p, s); }
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const pr = p.getBoundingClientRect();
    if ((r.right <= pr.left || r.left >= pr.right) && !/(auto|scroll)/.test(s.overflowX)) return false;
    if ((r.bottom <= pr.top || r.top >= pr.bottom) && !/(auto|scroll)/.test(s.overflowY)) return false;
  }
  return true;
}

// Candidates with their rectangles. Measured on the Pi 4: the old version
// ran a 16-part closest() and getComputedStyle on every clickable element of
// the page, off screen too (thousands on big sites), per press.
function candidates() {
  const list = [];
  const styles = new Map();
  for (const el of document.querySelectorAll(CANDIDATES)) {
    const r = el.getBoundingClientRect();
    if (!nearScreen(r)) continue;
    // Skip things nested inside another candidate (e.g. a span inside a link).
    if (el.parentElement && el.parentElement.closest(CANDIDATES)) continue;
    if (!shown(el)) continue;
    if (!onScreen(r) && !reachable(el, r, styles)) continue;
    list.push({ el, r });
  }
  return list;
}

function center(r) { return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }

// Nearest candidate in a direction: distance along the direction plus a
// penalty for sideways offset. Two things at the same spot (a duplicate
// left behind by a carousel) are never a "move".
function next(dir) {
  const cr = current && current.isConnected && shown(current) ? current.getBoundingClientRect() : null;
  const from = cr && onScreen(cr) ? center(cr)
    : { x: dir === "ArrowLeft" ? innerWidth : dir === "ArrowRight" ? 0 : innerWidth / 2,
        y: dir === "ArrowUp" ? innerHeight : dir === "ArrowDown" ? 0 : innerHeight / 2 };
  let best = null, bestScore = Infinity;
  for (const { el, r } of candidates()) {
    if (el === current) continue;
    const c = center(r);
    const dx = c.x - from.x, dy = c.y - from.y;
    let along, side;
    if (dir === "ArrowRight") { along = dx; side = Math.abs(dy); }
    else if (dir === "ArrowLeft") { along = -dx; side = Math.abs(dy); }
    else if (dir === "ArrowDown") { along = dy; side = Math.abs(dx); }
    else { along = -dy; side = Math.abs(dx); }
    if (along <= 2) continue;
    const score = along + side * 2.5;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

// The element that scrolls for el on an axis: its nearest scrollable
// parent, else the page.
function scrollerFor(el, axis) {
  for (let p = el && el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (axis === "x" ? /(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 1
                     : /(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return document.scrollingElement || document.documentElement;
}
// Instant, never smooth: a smooth scroll repaints the page for ~300 ms on the
// Pi, the next press measures it halfway, and on Vivarium the smooth
// window.scrollBy didn't move the page at all.
function scrollStep(dir) {
  const axis = dir === "ArrowLeft" || dir === "ArrowRight" ? "x" : "y";
  const sc = scrollerFor(current && current.isConnected ? current : null, axis);
  const page = sc === document.scrollingElement || sc === document.documentElement;
  const size = axis === "x" ? (page ? innerWidth : sc.clientWidth) : (page ? innerHeight : sc.clientHeight);
  const sign = dir === "ArrowDown" || dir === "ArrowRight" ? 1 : -1;
  const before = axis === "x" ? sc.scrollLeft : sc.scrollTop;
  sc.scrollBy({ [axis === "x" ? "left" : "top"]: sign * size * 0.6, behavior: "instant" });
  return (axis === "x" ? sc.scrollLeft : sc.scrollTop) !== before;
}

function setFocus(el, scroll = true) {
  if (current) current.classList.remove(FOCUS_CLASS);
  current = el;
  watch(el);
  if (!el) return;
  el.classList.add(FOCUS_CLASS);
  if (!el.matches("a[href],button,input,select,textarea,[tabindex]")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  if (scroll) reveal(el);
  spot = { r: el.getBoundingClientRect(), x: scrollX, y: scrollY };
}

// scrollIntoView, then finish the job by hand if el is still cut off: for
// an inline link wrapped around block content (Sinya's episode cards) the
// browser goes by the link's own, empty line box and doesn't scroll at all.
function reveal(el) {
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  const r = el.getBoundingClientRect(), m = 24;
  let dy = 0;
  if (r.bottom > innerHeight) dy = Math.min(r.bottom - innerHeight + m, r.top - m);
  else if (r.top < 0) dy = r.top - m;
  if (dy) scrollerFor(el, "y").scrollBy({ top: dy, behavior: "instant" });
}

// Carousels move the focused thing away by themselves (seen on Sinya: the
// hero slides along every few seconds, taking the focused Play off screen;
// the ring vanished, the next Down started from the top and OK would have
// played the slide nobody can see). When the focused element leaves the
// screen while the page hasn't scrolled, the ring moves to the same kind of
// thing now standing in its place (the new slide's Play).
let spot = null;
function rehome(target) {
  if (target !== current || !spot || !current.isConnected) return;
  if (onScreen(current.getBoundingClientRect())) return;                          // came back
  if (Math.abs(scrollX - spot.x) > 1 || Math.abs(scrollY - spot.y) > 1) return;   // the page scrolled
  const was = center(spot.r), tag = current.tagName;
  const cls = current.className.replace(FOCUS_CLASS, "").trim();
  let best = null, bestD = 160;
  for (const { el, r } of candidates()) {
    if (!onScreen(r)) continue;
    const c = center(r);
    const d = Math.hypot(c.x - was.x, c.y - was.y) +
      (el.tagName === tag && el.className.replace(FOCUS_CLASS, "").trim() === cls ? 0 : 80);
    if (d < bestD) { bestD = d; best = el; }
  }
  if (best) setFocus(best, false);
}
// Checked again once the slide has finished moving: while it moves, the
// new one isn't in place yet.
const spotWatch = new IntersectionObserver(entries => {
  const e = entries[entries.length - 1];
  if (e.isIntersecting) return;
  for (const ms of [0, 600, 1500, 3000]) setTimeout(() => rehome(e.target), ms);
});
function watch(el) {
  spotWatch.disconnect();
  if (el) spotWatch.observe(el);
}

function isTextField(el) {
  return el && (el.isContentEditable || el.matches("textarea, input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]):not([type=range])"));
}

function fullscreenVideo() {
  const f = document.fullscreenElement;
  if (!f) return null;
  return f.matches("video") ? f : f.querySelector("video");
}

// The video the media keys act on: full screen, else playing, else the
// largest visible one.
function mediaTarget() {
  const fs = fullscreenVideo();
  if (fs) return fs;
  const vids = [...document.querySelectorAll("video")].filter(v => v.readyState > 0);
  return vids.find(v => !v.paused) ||
    vids.filter(visible).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
}
const MEDIA = {
  // A combined Play/Pause button arrives as "MediaPlay" (measured on the
  // box), and many remotes only have that one button: Play toggles.
  MediaPlayPause: v => (v.paused ? v.play() : v.pause()),
  MediaPlay: v => (v.paused ? v.play() : v.pause()),
  MediaPause: v => v.pause(),
  MediaStop: v => v.pause(),
  MediaFastForward: v => { v.currentTime += 10; },
  MediaRewind: v => { v.currentTime -= 10; },
  MediaTrackNext: v => { v.currentTime += 30; },
  MediaTrackPrevious: v => { v.currentTime -= 30; },
};

function siteDrives() {
  if (!siteRemote) return false;
  if (siteRemote === true) return true;
  try { return !!document.querySelector(siteRemote); } catch (e) { return false; }
}

// Back acts on release: short press = back, held ~0.8 s = home. Both happen
// on release, never while the button is still held: Escape is Firefox's
// "stop loading" key, so a held Back would abort the next page's load.
// When the site drives, the page sees the press first; if it takes it
// (closes a menu: preventDefault, or stops it), the box does nothing.
let backDown = 0, backHome = null, backTaken = false;
function backPressed() {
  if (document.fullscreenElement) document.exitFullscreen();
  else browser.runtime.sendMessage({ type: "back" });
}
window.addEventListener("keyup", e => {
  if (e.key !== "Escape" || !backDown) return;
  clearTimeout(backHome);
  const held = backDown === -1;
  backDown = 0;
  if (backTaken && !held) return;   // the page's press: its release is the page's too
  if (held) browser.runtime.sendMessage({ type: "home" });
  else backPressed();
  e.preventDefault(); e.stopImmediatePropagation();
}, true);

// Everything but Back and Home: arrows, OK, media keys.
function handleKey(e) {
  if (MEDIA[e.key]) {
    const v = mediaTarget();
    if (v) {
      Promise.resolve(MEDIA[e.key](v)).catch(() => {});
      e.preventDefault(); e.stopImmediatePropagation();
    }
    return;
  }
  const video = fullscreenVideo();
  if (video) {
    if (e.key === "Enter") { video.paused ? video.play() : video.pause(); }
    else if (e.key === "ArrowRight") { video.currentTime += 10; }
    else if (e.key === "ArrowLeft") { video.currentTime -= 10; }
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
    return;
  }
  if (!e.key.startsWith("Arrow")) {
    if (e.key === "Enter" && current && document.activeElement === current &&
        !current.matches("a[href],button,input,select,textarea,summary")) {
      current.click();
      e.preventDefault(); e.stopImmediatePropagation();
    }
    return;
  }
  if (isTextField(document.activeElement) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
  e.preventDefault(); e.stopImmediatePropagation();
  // A held arrow repeats ~30 times a second; handling each one queued up
  // work on the Pi and the ring kept moving after the button was released.
  // Repeats are dropped until the previous move has been drawn.
  if (e.repeat && movePending) return;
  movePending = true;
  requestAnimationFrame(() => requestAnimationFrame(() => { movePending = false; }));
  let el = next(e.key);
  // Nothing that way on screen: scroll (the row sideways, or the page) and
  // look again, so the end of a row or page is never a dead end.
  if (!el && scrollStep(e.key)) el = next(e.key);
  if (el) setFocus(el);
}
let movePending = false;

window.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (e.repeat || backDown) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    backDown = Date.now();
    backTaken = false;
    backHome = setTimeout(() => { backDown = -1; }, 800);   // held: home on release
    if (siteDrives()) { backTaken = true; return; }          // the page looks first (see below)
    e.preventDefault(); e.stopImmediatePropagation();
    return;
  }
  if (e.key === "BrowserHome" || e.key === "GoHome") {
    browser.runtime.sendMessage({ type: "home" });
    e.preventDefault(); e.stopImmediatePropagation();
    return;
  }
  if (siteDrives()) return;   // the page first; leftovers below
  handleKey(e);
}, true);

// Bubble phase on window, after the page's own handlers: what a driving
// site left alone. A key the page stopped never arrives here.
window.addEventListener("keydown", e => {
  if (!siteDrives()) return;
  if (e.key === "Escape") {
    if (!e.defaultPrevented) { backTaken = false; e.preventDefault(); }
    return;
  }
  if (!e.defaultPrevented) handleKey(e);
});

// ---- Per-site rules from the card (sites.json "rules") -------------------
//   hide:      ["css selector", ...]        hidden on every page of the site
//   css:       "extra CSS"
//   focus:     "css selector"               where the ring starts
//   autoClick: [{ selector?, text?, within?, always? }]
//              clicks the first visible match (selector and/or exact button
//              text), once at the start of a visit unless always is true;
//              waits up to within ms (default 8000) for it to appear.
//   zoom:      1.5                          (applied by the background script)
//   allowBackgroundVideo: true              let muted videos autoplay (lite.js)
//   siteRemote: true | "css selector"       the site has its own TV-remote
//              navigation: it gets the keys first (see the top). With a
//              selector, only while that matches (e.g. the site's TV mode
//              is on), so the box takes over again if it isn't.
function findClickable(rule) {
  const sel = rule.selector || "a, button, [role=button], input[type=button], input[type=submit]";
  const want = rule.text && rule.text.trim().toLowerCase();
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el)) continue;
    if (want && el.textContent.trim().toLowerCase() !== want && (el.getAttribute("aria-label") || "").toLowerCase() !== want) continue;
    return el;
  }
  return null;
}
function whenPresent(find, within, then) {
  const t0 = Date.now();
  const tick = () => {
    const el = find();
    if (el) then(el);
    else if (Date.now() - t0 < within) setTimeout(tick, 250);
  };
  tick();
}
browser.runtime.sendMessage({ type: "get-rules" }).then(({ rules, first }) => {
  if (!rules) return;
  if (rules.siteRemote === true || (typeof rules.siteRemote === "string" && rules.siteRemote)) siteRemote = rules.siteRemote;
  let css = rules.css || "";
  if (Array.isArray(rules.hide) && rules.hide.length) css += `\n${rules.hide.join(", ")} { display: none !important; }`;
  if (css) {
    const st = document.createElement("style");
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }
  for (const rule of rules.autoClick || []) {
    if (!first && !rule.always) continue;
    whenPresent(() => findClickable(rule), rule.within || 8000, el => el.click());
  }
  // The first visible match: carousels keep hidden copies earlier in the page.
  if (rules.focus) whenPresent(() => [...document.querySelectorAll(rules.focus)].find(visible) || null, 8000, setFocus);
}, () => {});

// The ring belongs to the remote/keyboard: a mouse click hides it, and it
// only follows focus changes the page makes after a key press (e.g. a menu
// opening), never ones caused by the mouse.
let lastInput = "key";
window.addEventListener("keydown", () => { lastInput = "key"; }, true);
window.addEventListener("mousedown", () => {
  lastInput = "mouse";
  if (current) current.classList.remove(FOCUS_CLASS);
}, true);
document.addEventListener("focusin", e => {
  if (lastInput !== "key") return;
  if (e.target !== current && e.target instanceof Element && e.target.matches(CANDIDATES)) {
    if (current) current.classList.remove(FOCUS_CLASS);
    current = e.target;
    current.classList.add(FOCUS_CLASS);
  }
}, true);
