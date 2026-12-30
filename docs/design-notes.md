# inglenook design notes

inglenook is a launcher for websites on a TV: a home screen of cards, each
opening a site in Firefox, driven with the TV's own remote. Every visit starts
with an empty browser session, so there are no logins.

This page is the project's working log: what was decided, measured and tried,
by date. Start with "The box today"; the dated sections explain why.
Publishing is in [releasing.md](releasing.md).

## The box today

```
TV remote ──HDMI-CEC──> kernel CEC keys ──> sway (kiosk) ──> Firefox, full screen
                                                               ├─ uBlock Origin
                                                               └─ inglenook remote (extension/)
                                                                        │
inglenook-agent (user tv, 127.0.0.1:8080 only) <────────────────────────┘
  ├─ home screen and Settings (site/)
  └─ settings API: Wi-Fi, TV link, updates, power
        │ polkit: only the listed actions
        v
NetworkManager, systemd, inglenook-update, inglenook-wifi-country (root)
```

| Part | Where | Notes |
|---|---|---|
| Base system | Raspberry Pi OS Lite, 64-bit, on a Pi 4 | |
| Home screen, Settings | `site/` | cards come from `site/sites.json` |
| Remote control on websites, wipe after each visit, per-site rules | `extension/` | |
| Local service | `agent/` | runs without privileges; root work goes through systemd units |
| System files | `rootfs/` | copied to `/` by the updater |
| Updates and rollback | `rootfs/usr/local/bin/inglenook-update` | signed; versions side by side |
| SD-card image | `image/` | built by GitHub Actions |

## Firefox + uBlock Origin (2026-12-29, current)

Decision: real browser with full uBlock Origin → **Firefox** (Raspberry
Pi's build, 162) in the **cage** kiosk compositor; WPE/cog and the
home-made filter converter (`tools/build-adblock.py`, deleted
2026-12-30) are dropped. Measurements on the test Pi:
- WebKit content filters: 124k converted EasyList/EasyPrivacy rules made
  every cog start take 22-26 s (cog recompiles on every start); Peter
  Lowe's list + generic hiding cost 0.6 s.
- uBlock Origin 1.78.2 (signed xpi from addons.mozilla.org, hash checked)
  is force-installed from `/opt/inglenook/firefox/ublock-origin.xpi` by
  `/etc/firefox/policies/policies.json` (also private windows; all other
  extensions blocked; no first-run/telemetry/Pocket/password prompts).
- A brand-new profile per start took ~66 s (profile creation + uBO
  downloading/compiling its lists). A prepared **template profile**
  (`inglenook-build-profile`: headless Firefox, uBO lists ready, browsing
  data removed) copied before each start (0.19 s) brings it to **~13 s**,
  which is Firefox's own cold start; uBO's `suspendUntilListsAreLoaded`
  makes no difference.
- `devtools.console.stdout.content` did not reliably put page console
  output in the journal; timing is measured by the agent logging
  `GET /sites.json`.

Next: keep Firefox running (private browsing) and make the fresh session
instant with **our own extension**: wipe cookies, site storage, cache and
history via the `browsingData` API when the card screen is reached; also
remote navigation (arrow-key spatial navigation, Back = history back,
Home = cards). Full restart from the template stays for boot.

### Own extension "inglenook remote" (2026-12-29)

`extension/` (id `remote@inglenook.tv`, MV2): card screen asks it to
open a site in a **brand-new tab** (others closed); **Back** = history back,
or the card screen when there's nothing to go back to; reaching the card
screen **wipes** cookies, cache, history, form data, downloads, service
workers and the visited sites' localStorage/IndexedDB (by host, so uBlock
Origin's own storage stays). On websites: arrows move a yellow focus ring
to the nearest clickable element (spatial navigation), OK clicks, Back
leaves full screen first; on a full-screen video OK = play/pause,
Left/Right = -/+10 s.

- **Signing:** this Firefox build has `MOZ_REQUIRE_SIGNING: true` (normal
  installs must be Mozilla-signed; `xpinstall.signatures.required` is
  ignored) but `MOZ_UNSIGNED_SYSTEM_SCOPE: true`: unsigned extensions are
  allowed in the system folder
  `/usr/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/`
  (how Debian ships extension packages). Needs `extensions.enabledScopes=13`
  and `extensions.autoDisableScopes=3` (`/etc/firefox/inglenook.js`) and
  `"installation_mode": "allowed"` for its id in the policy.
- Rebuild the template (`inglenook-build-profile`) after changing
  extensions.
- **Tested** with `tools/sendkeys.py` (virtual keyboard via uinput, same
  path as the remote): Right×3 + OK opened Wikipedia (13 cookies), Back
  returned to the cards and **all cookies were gone**.
- **Learned icons were tried and removed** (2026-12-29): the
  box only shows sites its owner chooses, so every card has a **static icon** in
  `site/icons/` (fetched with `fetch-icons.py` where a site allows it,
  otherwise added by hand). Extension bumped to 0.3.0 so the box replaces
  0.2.0.

### Site rules, pointer, sway (2026-12-29)

- **Pluto TV** card opens `https://pluto.tv/us/home/` directly (its "Watch
  Now" button is only a link to that page; inspected in a browser).
- **Per-site rules** in `sites.json` (`rules` on a card): `hide`, `css`,
  `focus`, `autoClick` [{selector?, text?, within?, always?}] (once at the
  start of a visit), `zoom`, `hosts`; later `allowBackgroundVideo` and
  `siteRemote` (see "Vivarium with the remote"). Applied by the extension (0.5.0):
  background matches the page host to a card, `remote.js` applies them.
- **Pointer:** under Wayland, Firefox only updates the pointer image on
  mouse movement, so CSS `cursor: none` can't hide it on key presses, and
  cage has no option for it. The kiosk now runs **sway** instead of cage
  (`/etc/inglenook/sway.conf`: no bars/borders/key bindings, Firefox full
  screen, `seat * hide_cursor when-typing enable` + `hide_cursor 3000`).
  **Ctrl** plays a yellow ring at the pointer's last known position
  (extension `pointer.js`). Verifying the pointer with `grim -c` + a uinput
  test mouse was inconclusive; check on the TV.

### Remote buttons: the minimal-remote rule (2026-12-29)

The box must work on **every** TV remote. Baseline = a barebones Apple TV
(Siri) remote: clickpad (arrows + OK), Back, Home, Play/Pause, volume/mute,
power. Rule: **everything works with arrows, OK and Back alone**; Home and
the media buttons are shortcuts (TVs don't all forward them over CEC);
volume, mute and power stay with the TV.

| Button | CEC code(s) | Key on the box | Does |
|---|---|---|---|
| Arrows | 0x01-0x04 | Arrow keys | move (cards, websites) |
| OK | 0x00 Select | Enter | open / click |
| Back | 0x0D Exit/Return | Escape | short: leave full screen / back a page / cards; **held ~0.8 s: cards** (Home fallback) |
| Home / Menu | 0x09 Root Menu | BrowserHome | cards (fresh session) |
| Play, Play/Pause | 0x44, 0x60, 0x61 | MediaPlay (measured; also for 0x61) | play/pause toggle |
| Pause | 0x46 | MediaPause | pause |
| Stop | 0x45, 0x64 | MediaStop | pause |
| Rewind / Fast-fwd | 0x48 / 0x49 | MediaRewind / MediaFastForward | -10 s / +10 s |

Key names measured in Firefox on the box with `sendkeys.py` and a
temporary key-test page. Tested: short Back returns one page, held Back
goes to the cards; Home returns to the cards.

### Settings menu (2026-12-29)

Gear card after the site cards opens `/settings.html` (remote-driven: menu
left, section right; Up/Down stay on their side, Left/Right cross; Back:
section → menu → cards). No network at start-up → the card screen opens
`/settings.html?setup=1` (Wi-Fi first, "Continue" once online).

| Section | Backend (agent `settings_api.py`, polkit-allowed for user tv) |
|---|---|
| Internet | Shows what the hardware has. **Cable** (if an Ethernet port exists): plugged in / connected, speed, IP; used first when connected (NetworkManager default). **Wi-Fi** (if present): `nmcli` status, scan (cached; "Scan again" = fresh), connect with on-screen keyboard (8-63 chars), forget, radio on/off. Summary line with real internet reachability (`nmcli general` CONNECTIVITY: full/limited/portal/none) |
| ~~Text size~~ | Removed 2026-12-30 (100% is right, the option was clutter), with the agent's `/api/settings` and `settings.json`; sites stay at 100% unless a card has a `zoom` rule |
| ~~Time zone~~ | Removed 2026-12-30 (viewers shouldn't have to pick one), with the agent's `/api/timezones` and set-timezone code and the polkit permission. Boxes stay in **UTC** (`timezone: Etc/UTC` in the cloud-init user-data). The header clock, date and "Good morning/…" greeting went too (same day: keep the box simple, no clock, connection status or greeting), so nothing on screen depends on the time zone |
| TV remote | inglenook-cec status from the journal; "Reconnect to TV" restarts inglenook-cec; button test |
| Sound | Web Audio test tone (HDMI) |
| About | hostname, version (`/opt/inglenook/VERSION`), OS, Firefox, uBO, extension, IP, storage, memory, temperature, uptime |
| Restart & power | `systemctl reboot/poweroff` (press OK twice) |

- Polkit: `/etc/polkit-1/rules.d/50-inglenook.rules` allows only user tv and
  only: NetworkManager wifi.scan / network-control / settings.modify.* /
  enable-disable-wifi, login1 reboot/power-off (timedate1.set-timezone
  until 2026-12-30), and
  restarting inglenook-cec.service (other units stay refused; tested).
- API guard: all `/api/...` need `X-Inglenook: 1`; POSTs only from our own
  origin; bodies ≤ 4 KB, never logged; commands run without a shell.
- **Fixed on the way:** going home while Back was still held aborted the
  card screen's load (Escape = Firefox "stop"): held Back now goes home on
  release; wipe happens before the card screen opens; a 5 s reload safety
  net stays. Measured: cards back 0.9-1.9 s after release, 4/4 rounds.
- Tested on the box with virtual keys + screenshots: gear card, Wi-Fi list
  and status, keyboard open/type/cancel (no connection made), About, TV
  remote status, text size 125% visibly larger. **Not yet tested:** the
  offline first-start flow, actually joining/forgetting a network, time
  zone change, restart/power off via the menu.

- Cards show **icon + name only** (no subtitles; 2026-12-29).

## Name, restyle, performance (2026-12-29, evening)

**Name:** the project is **inglenook** (lowercase; site and domain
`inglenook.tv`). It was briefly called "nook", dropped because Nook is a
Barnes & Noble e-reader trademark and unsearchable. Names in use:
services `inglenook-agent`/`inglenook-cec`/`inglenook-kiosk`, `/opt/inglenook`, `/var/lib/inglenook`,
`/etc/inglenook`, `/run/inglenook`, `/etc/firefox/inglenook.js`, polkit `50-inglenook.rules`,
keymap `inglenook-cec.toml`, extension "inglenook remote" id `remote@inglenook.tv`
(1.0.0), API header `X-Inglenook`, CEC OSD name "inglenook", user tv's full name,
SSH key `~/.ssh/inglenook`, test box hostname `inglenook-test`.

**Install:** `tools/deploy-box.sh <ip> [key] [--no-profile]` copies the
checkout to a box and installs it, rebuilds the profile template, restarts
the services. ~2 min. Used for the test box; replaced by the image later.

**Look:** warm "lamp-lit room" theme in `site/theme.css` (shared by the
card screen and Settings): dark warm background with a static glow, amber
accent `#f6b94c`, wordmark "inglenook" in URW Gothic (installed on Raspberry Pi
OS via the URW base35 fonts) with an arch mark, text in Nimbus Sans, key-cap
hints. Cards show icon on the card and the name under it. Rule for the Pi:
animate only transform and opacity (focus = scale + an amber ring fading
in); never animate shadows, blur or gradients. The website focus ring and
the Ctrl pointer ring are amber too.

**Performance findings (measured on the test Pi):**

| Problem | Fix | Before → after |
|---|---|---|
| **Firefox drew everything on the CPU** (Mesa llvmpipe; `gfxtest glx -w` said `llvmpipe`). sway advertises `card1` (vc4, display only, no render node) as the main device; Mesa finds no GPU behind it. Over 33 min llvmpipe + WebRender had used ~16 min CPU and the Pi showed throttling (`get_throttled` 0xe0000). | `WLR_RENDER_DRM_DEVICE=/dev/dri/renderD128` in `inglenook-kiosk.service`: sway renders on V3D and advertises it; Firefox gets `V3D 4.2.14.0`, no llvmpipe threads | 10 card moves: 5.2 s CPU → 1.2-1.4 s |
| Arrow keys on websites: `remote.js` ran a 16-part `closest()` and `getComputedStyle` on every clickable element, off screen too; held arrows queued work | Rect test first, style only for on-screen elements, rects measured once; key repeats dropped until the last move is drawn; instant scroll into view | 8 arrows on Wikipedia: 3.0-6.4 s CPU → 1.3 s |
| Back on a site's first page waited a fixed 900 ms, then wiped; the card screen wiped **again** when it loaded | First page known from the tab's navigation count → home at once; wipe only when a site was visited since the last one | card screen requested ~0.8-1.0 s after Back (was 0.9-1.9 s after release, plus the 900 ms) |
| Every site page made the agent run `timedatectl` (settings read for zoom, 5 s cache) | 60 s cache, refreshed when the card screen loads | |
| Wi-Fi power save was **on** again (the conf from earlier wasn't in the repo) | `rootfs/etc/NetworkManager/conf.d/inglenook-wifi.conf` (`wifi.powersave = 2`); deploy also turns it off live | `iw … get power_save`: off |

Not verified on the box: that cookies are gone after Back with the
single-wipe change (the kiosk browses privately, so cookies never reach
`cookies.sqlite` and can't be counted from disk; needs a check from inside
Firefox). Moving the box to Ethernet or 5 GHz is still the main lever for
video smoothness.

### Jitter and sound (2026-12-29, late)

- **Card jitter was real, not the TV.** Frame times measured on the box
  (a temporary rAF probe on the card screen, reported through the agent
  log): during any focus animation frames took 30-80 ms (60 Hz = 16.7),
  for scale, a 10 px lift, the ring fade, with or without the background
  glow. Firefox redraws the whole 1080p screen for every animation frame
  and the Pi 4 can't do that in 16 ms. Neither
  `gfx.webrender.compositor.force-enabled` nor `layout.frame_rate=30`
  helped. Fix: **no animations** on remote-driven focus (cards and
  Settings); a move now costs 1-3 slightly long frames instead of 6-10.
  Rule recorded in `theme.css`. The display itself is 1920x1080@60 and
  sway doesn't allow tearing; if the TV still smears motion, its picture
  processing (motion smoothing; try the TV's Game mode) is the next
  thing to check.
- **No sound:** PipeWire (WirePlumber) had made the Pi's analog headphone
  jack the default output, so Firefox played into the jack; outputs also
  started at 40%. `rootfs/etc/wireplumber/wireplumber.conf.d/inglenook-audio.conf`
  disables the jack (HDMI is the only output) and starts outputs at 100%
  (the TV remote sets the volume). Verified: Settings → Sound → "Play test
  sound" puts the HDMI device (`/proc/asound/card1/pcm0p/sub0/status`) in
  RUNNING. `deploy-box.sh` restarts tv's WirePlumber.
- Note: the card screen can come from Firefox's cache when no site was
  visited since the kiosk started; `deploy-box.sh` restarts the kiosk, so
  a deploy always shows the new site.
- **Wrong-direction moves on the cards** (logged raw CEC keys + what the
  page did): the TV delivered every key correctly. The card screen
  treated the cards as one list, so Right at a row's end wrapped to the
  next row and Down with nothing below jumped to the last card (Settings);
  and the TV reports even a tap as held 0.2-0.35 s, so a slightly long
  press hit sway's repeat (600 ms, 25/s) and jumped 2-3 cards. Now: grid
  moves (Left/Right stay in the row, Down onto a shorter row lands on its
  nearest card) and the remote's repeat in `sway.conf` is 800 ms / 5 per
  second (the keyboard keeps the default).
- **The TV showed old frames (ring "one step behind", tearing): fixed.**
  Raw key logs and the page's own log agreed on every press, and sway's
  buffer (grim) always showed the right card, but the TV didn't.
  `sway -d` showed why: since sway renders on V3D, it kept trying to put
  Firefox's full-screen buffer straight on the display ("direct
  scan-out"); those buffers use V3D's tiled layout (modifier
  0x700000000000006) that vc4 can't scan out: "Failed to import buffer
  for scan-out" 46 times in ~20 s, "Direct scan-out enabled/disabled"
  flipping 33 times, frames lost on the way to the TV. Fix:
  `WLR_SCENE_DISABLE_DIRECT_SCANOUT=1` in `inglenook-kiosk.service` (sway
  composites every frame into its own LINEAR buffers). After: 0 import
  failures, card moves 0-1 long frames. A 160 ms lift animation still
  stutters (5-8 long frames), so focus stays instant.
- **Kiosk start failed on every restart (fixed):** Firefox runs in the
  login session (PAMName), outside the unit's cgroup, so the old Firefox
  was still shutting down and wrote `extensions.json` into the new profile
  while it was being copied ("cp: ... File exists"); Restart= rescued it
  1 s later. The unit now stops leftover Firefox and waits up to 5 s
  before resetting the profile: 0 failures in 5 restarts.
- **Rows on the card screen** (2026-12-29): the main sites go
  on top, the example sites (Internet Archive, NASA+, Pluto TV, Wikipedia)
  in a second row titled "Examples". `sites.json` stays a flat list;
  a card's optional `"row": "<title>"` puts it in a named row (rows in
  order of first appearance, more than 4 cards wrap). Moves are per row:
  Up/Down land on the same column or the row's last card. The Settings
  card sits at the end of the top row until the Settings entry point is
  decided (proposal: a gear in the top-right corner, reached with Up).
- **Back toggles home and Settings** (2026-12-29, chosen over
  a gear reached with Up). Home: Back opens Settings. Settings: Back goes
  home from anywhere (the on-screen keyboard closes first); the remote's
  Home button also goes home. Both pages act on Back's **release, and
  only for a press that started on that page**, so the Back that returns
  from a site, or a held Back, never carries on into Settings (tested:
  short and 1.2 s held Back on Internet Archive land on the cards; a
  1.5 s hold on the cards flips once). A chip in each header showed it
  (`[Back] ⚙ Settings` / `[Back] ⌂ Home`) until 2026-12-30, when it was
  dropped: the key hints along the bottom already say it
  ("Back Settings" / "Back Home"), and two places explaining keys looked
  odd. The
  Settings card is gone from the grid. On websites Back is unchanged
  (back a page, else home).
- **Vivarium card icon:** the plain leaf, `vivarium.st/logo.png` (the site
  shows seasonal variants such as `season/xmas/logo-12.png` with a Santa
  hat). The site sits behind an Anubis bot check, so it was taken from the
  box browser's cache after a normal visit, not fetched by a script
  (`site/icons/vivarium.png`, 576x576).
- **Vivarium ran at ~2 fps** (measured in the page with a temporary
  frame-rate probe in the extension, staged on one visit): as is
  1.3-1.7 fps; muted 1920x1080 background trailer stopped 2.3-2.4;
  plus no `backdrop-filter` 3.0; plus no full-screen `filter: blur(64px)`
  layer 2.7; plus no falling-snow canvases 7.2; all three 10.0-10.2. Fix:
  - **lite mode on every site** (`extension/lite.js`, document_start):
    `backdrop-filter` off everywhere; a **muted video that starts by
    itself** is stopped and unloaded unless the viewer acted (OK, click,
    media key) in the last 3 s. Videos with sound (live TV) are left
    alone; a card can opt out with `"allowBackgroundVideo": true`.
  - **Vivarium rule** in `sites.json`: hide the snow canvases
    (`[class*="__sky"] canvas`, `canvas[class*="__drift"]`) and drop the
    `__layer` blur.
  - Result on the box: 5.7-5.9 fps (from 1.3-1.7), trailer stopped, video
    decoder closed. The Pi was at 82-84 °C and throttling during the
    test; a heatsink/fan case is the next lever, then maybe a 720p output
    option.
- **Mouse hover** highlights cards and Settings items (real movement only;
  a resting pointer never takes focus from the remote).
- Agent serves the site by path (`directory=`), not from its working
  directory, so replacing `/opt/inglenook/site` can't break it.

## Vivarium with the remote (2026-12-29, late night)

Tried on the test box with virtual remote keys, screenshots and a
temporary in-page probe (key-to-paint time and frame rate, reported
through the agent's request log since content-script console output
doesn't reach the journal).

**What was wrong** (Vivarium's normal desktop layout):
- The first Down focused the hero's **muted background trailer** (a
  1920x886 `<video>`, so no visible ring; OK would have toggled it), and
  that arrow press counted as "the viewer acted" in lite mode, so the
  trailer was let through and played.
- The hero carousel stacks 8 slides in one place and fades out all but
  one; their Play/Add/Details buttons have opacity 1 themselves, so the
  ring landed on invisible buttons. Same for a faded-out second copy of
  the Top 10 list.
- Down at the bottom of the screen didn't scroll: the smooth
  `window.scrollBy` left `scrollY` unchanged on this site. Rows scroll
  sideways (`overflow-x: auto`), and Right at the end of the visible part
  was a dead end.
- **Speed:** 160-830 ms from key press to the ring being drawn; the idle
  page drew 4-7 fps. Besides the snow and blur already handled: ~40
  animated Christmas-light bulbs with drop shadows, 8 stacked logo
  drop-shadows, SVG filters on the Top 10 numerals, a full-screen canvas
  whose class name has no readable part (so the snow rule missed it).

**Vivarium's own TV mode.** Its CSS has `html[data-tv="1"]` rules and its
loader turns that on for TV browsers by user agent (Fire TV `AFT…`,
Tizen, webOS, Android TV/Chromecast/BRAVIA), or when the URL has
`?tv=1` (or the path `/tv`); the choice is kept in its localStorage,
which the box wipes after each visit. TV mode has its own remote
navigation (focus moves with arrows, rows scroll, an expanded sidebar on
Left, an on-screen keyboard for search with a "type with your phone" QR
code), big text, no seasonal effects, and sets `data-perf="1"`.
Measured on the box: the idle page draws **60 fps** (from 4-7), a key
press is drawn in **60-200 ms** (from 160-830), the player runs Firefox
at ~25% CPU.

**Changes**
- Vivarium card URL `https://vivarium.st/?tv=1`.
- New card rule **`siteRemote`** (`true` or a CSS selector that must
  match, here `html[data-tv="1"]`): the site gets arrows, OK, media keys
  and Back first; the box only acts on what the page leaves alone (not
  `preventDefault`ed and not stopped), so nothing moves twice and Play
  doesn't toggle twice. Back: if the page takes it (closes a menu), the box
  does nothing; otherwise back a page / home as before. Home and a held
  Back always belong to the box. With the selector, the box takes over
  again if the site ever stops switching on TV mode.
- Vivarium rules: start focus on the hero's Play (the site focuses
  nothing, and the first press jumped to the far right); hide the "…",
  "+" (watchlist) and "Mark as watched" buttons in TV mode (its
  navigation stopped on them between tiles; watchlists and watched marks
  don't survive the wipe anyway); hide the light bulbs outside TV mode.
  The `focus` rule now picks the first *visible* match.
- Generic navigation (`remote.js`, every site without its own):
  `checkVisibility` with opacity/visibility, so things inside a
  transparent or hidden parent are skipped; only `video[controls]` is a
  target; things up to a screen above/below are targets (Down goes to
  the next row, not a blind scroll), unless a non-scrolling parent clips
  them; with nothing in that direction, the row (sideways) or page is
  scrolled instantly and the search repeated.
- Lite mode: arrows no longer count as "the viewer started it" (only OK,
  Space, media keys, clicks), so muted focus previews stay stopped.

**Tested on the box:** card → Vivarium in TV mode; rows, sidebar, search
keyboard (typed "gh", results), a film's details → Play → player
(playing, sound on), a series' episodes → player; Back chain player →
details → Vivarium home → cards. Generic fallback on Vivarium's normal
layout (temporary `?tv=0`): no invisible targets, Down walks down the
page row by row, Right walks a row while it scrolls (still 200-700 ms a
press there). Wikipedia unchanged (70-190 ms a press).
**Known:** with Vivarium's sidebar open (Left from the content), Back
leaves the site: the site has no Back for it (tried Escape and, as
synthetic keys, GoBack, BrowserBack, Backspace, Tizen 10009, webOS 461:
it swallows them and the sidebar stays). Right closes it.
**On the TV:** confirmed 2026-12-30 ("works exactly as
expected"). **Not checked:** Vivarium's own Back handling inside its
player menus (sources, subtitles).

## Sinya card and the wordmark (2026-12-30)

**Wordmark.** The lamp-lit arch used to stand beside "inglenook" as a 64 px
icon, centred on the text box, so it sat lower than the lowercase letters
and left a wide gap. The arch already reads as an "n", so it now **is**
the "n": `<svg>` + "ook" inside `.wordmark`, scaled to the font's
x-height (`height: 1.02ex`, standing on the baseline), the doorway cut out
(`fill-rule: evenodd`, the background glow shows through) and the amber
lamp kept. Compared on the box with the real font: today's, the icon
beside the text but aligned, the arch as the "n" in its own bold
proportions (C), redrawn to the font's stroke weight (C2) and without the
lamp (C3). **C** was picked (2026-12-30): the original arch shape
(viewBox `8 6 48 54`), bolder than the letters. Same on the card screen
and Settings (`index.html`, `settings.html`, `theme.css`).

**Sinya** (`https://sinya.st/`) is a card in the top row after Vivarium.
- Icon: the site's white "S" (`sinya.st/mark.svg`, `icons/sinya.svg`),
  fixed to white (the original turns black in a light colour scheme).
  Like Vivarium it sits behind an Anubis bot check, so `fetch-icons.py`
  can't reach it; fetched through the box browser after a normal visit
  (`"fetchIcon": false`).
- No TV mode of its own; it's light enough without one: 51-60 fps idle on
  the Pi, 25-120 ms a key press with the box's navigation. Rule
  `focus: "a.play"` starts the ring on the hero's Play (the first Down
  otherwise landed on the site's logo and the next skipped Play).
- Tested on the box: hero Play → player (1080p, sound, time running);
  rows and their Movies/Series tabs; a series → episodes → player; Back
  chain player → series → Sinya home → cards.

**Example row removed** (2026-12-30): Internet Archive,
NASA+, Pluto TV and Wikipedia are gone from `sites.json`, with their
icons. Nothing in the code depended on them; as test cases they're
covered by the real sites (Sinya: the box's own navigation; Vivarium:
`siteRemote`; both: the wipe after each visit). Pluto TV was the only
site that autoplays live TV with sound, which lite mode leaves alone;
that rule stays for any future site like it. The `"row"` option stays
(unused) for a second row later.

**Generic navigation fixes found on Sinya** (`remote.js`, every site):
- **Carousels take the focus away:** Sinya's hero slides along every few
  seconds, carrying the focused Play off screen (ring gone, next Down
  started from the top, OK would play an invisible slide). When the
  focused element leaves the screen while the page hasn't scrolled, the
  ring moves to the same kind of element now in its place (checked again
  at 0.6/1.5/3 s, as the slide is still moving at first). Tested: after
  40 s of rotation the ring sits on the visible slide's Play.
- **Inline links around block content** (Sinya's episode cards): Firefox's
  `scrollIntoView` goes by the link's empty line box and doesn't scroll,
  so the focused episode stayed below the screen edge. After
  `scrollIntoView` the box now checks the real rectangle and scrolls the
  rest itself. (The ring draws as two boxes on such links: cosmetic.)

## Updates (2026-12-29, night)

Goals: nothing forced, viewers can go back, forks can publish their
own updates. Code: `rootfs/usr/local/bin/inglenook-update` (root, run only by
systemd units), agent endpoints in `settings_api.py`, Settings > Updates.

**inglenook updates**
- **Publishing:** `tools/make-release.py <version> --notes "..."` writes
  `dist/`: `latest.json` (version, date, notes, bundle, sha256, size),
  `latest.json.sig` (Ed25519 via openssl), `inglenook-<version>.tar.gz`,
  `inglenook-release-key.pem` (public). Upload all four into one folder on
  any static https host; that folder's URL is the **update source**.
  The private key comes from `make-release.py --init-key`
  (`~/.config/inglenook/release-key.pem`), made by the publisher on their own
  machine and kept offline. The default source is set in
  `rootfs/etc/inglenook/update-default.json` (see [releasing.md](releasing.md)).
- **Layout (2026-12-30, streamlined):** the old single
  page was taller than the panel and the whole System part sat below its
  edge with nothing hinting at it. Now two views, each fitting on screen:
  **Updates** = inglenook status, system status, one row of actions (Check now;
  Install inglenook / Install system updates / Restart… only when needed), the
  two automatic switches ("inglenook updates", "Security updates"), and
  **More options…** = go back to an earlier inglenook, undo the last system
  update (when possible), update source. "‹ Back to Updates" returns;
  opening Updates from the menu always starts on the main view.
- **Source + forks:** Settings > Updates > More options > Update source shows the URL and
  the publisher key fingerprint. "Change source…" (on-screen keyboard)
  fetches `<url>/inglenook-release-key.pem` and `latest.json`, shows the key's
  fingerprint and the version found; "Trust this source" (OK twice) pins
  that key in `/etc/inglenook/update.json`. Only latest.json signed by the
  pinned key is accepted; the bundle must match its sha256. Plain http is
  refused except to localhost (tests).
- **Checking:** `inglenook-update-check.timer` (15 min after boot, then daily
  with up to 2 h random delay) and "Check now". A dot after "Settings" in the home
  screen's bottom hints (the header chip until 2026-12-30) shows a waiting
  inglenook update or security updates.
- **Installing:** "Install <version>" (OK twice), or automatically if the
  viewer switched "Install inglenook updates automatically" on (off by
  default). Versions live side by side in `/opt/inglenook/versions/<version>`;
  `/opt/inglenook/current` points at the active one (services use it). A
  switch applies that version's `rootfs/` (removing files only the
  previous version had), installs its extension, rebuilds the Firefox
  profile when the extension or `/etc/firefox` changed, restarts the
  services and waits up to 3 min for the home screen to POST
  `/api/home-ready`; without it the box switches back to the previous
  version by itself. The last 3 versions (plus current and previous) stay
  installed; "Use <version>" (OK twice) goes back.
- **Developers:** `tools/deploy-box.sh <ip>` now ships an unsigned dev
  build (`<VERSION>-dev.<time>+<git>`) and runs `inglenook-update install-local`,
  the same switch + health check path.

**System updates** (apt)
- Check counts upgradable and security packages (`apt-get -s full-upgrade`).
  "Install system updates" (OK twice) runs a non-interactive
  `full-upgrade`, after trying to put the installed versions' .debs in the
  apt cache; `50inglenook-keep-debs` keeps downloaded packages.
- "Undo last system update" reinstalls the versions the last apt upgrade
  replaced (from `/var/log/apt/history.log` + cached .debs); shown only
  when every needed .deb is there. Whole-system rollback (A/B partitions
  with the Pi's tryboot) is planned for the image build.
- "Install security updates automatically" switches unattended-upgrades
  (installs it if missing) via `20auto-upgrades`. Default policy for new
  boxes: on (to be set in the image). Note: unattended-upgrades' default
  origins are Debian security; Firefox comes from the Raspberry Pi archive
  and is updated by "Install system updates".
- A restart notice appears when `/var/run/reboot-required` exists.

**How it fits together:** the agent (user tv) never changes the system:
it validates the viewer's choice, writes
`/var/lib/inglenook/settings/update-request.json` and starts
`inglenook-update-run.service` (polkit allows tv to start only that unit and
`inglenook-update-check.service`); inglenook-update re-validates the request (opened
with O_NOFOLLOW), does one action under a lock and reports progress in
`/var/lib/inglenook/update/state.json`, which Settings polls.

**Tested** locally (updater functions against a test source with a
throwaway key: version order, https rule, fingerprint, tampered
latest.json and foreign signature refused, checksum, unpack, apt history
parsing) and **on the test box** through the agent API, as Settings
calls it, with test releases served from the box:
- migration of the box to versioned installs (deploy-box, 19 s);
- look up source -> fingerprint -> trust -> check -> install 0.9.1: ok;
- broken 0.9.2/0.9.4 (home screen never reports loaded): the box went
  back to the previous version by itself (189 s with no profile rebuild;
  435 s when the extension differed and the profile was rebuilt twice);
  the failure is remembered: shown as "didn't start", "Try again" offered,
  never auto-installed (auto-install on + timer check left it alone);
- normal update 0.9.3 in 19 s, manual "Use <version>" back in 22 s;
- automatic security updates on (installed unattended-upgrades);
- Settings > Updates on the TV.
Fixed on the way: daily timer was enabled but not started; xpi now
byte-identical for identical files (no needless profile rebuild);
"previous" stayed on the failed version after a rollback; journald
setting needed restart + flush.
**Not testable yet:** installing/undoing system updates (the box's
2026-12-24 image has 0 pending updates; undo also needs the previous
.debs kept, so it becomes available from the first update on).
- Persistent system log (`journald.conf.d/inglenook.conf`, 50 MB): the test box
  froze on 2026-12-29 (at 82-84 °C) and the log was lost on power cycle.

## Image and Wi-Fi country (2026-12-29)

- **Decided:** the update signing key stays on the publisher's machine;
  updates are served from `https://inglenook.tv/updates/`, images from GitHub
  Releases. A GitHub Actions secret was the alternative; it would have let
  GitHub sign updates for every box.
- **Build:** `image/build.sh` changes the official image in a chroot on
  GitHub's arm64 runner rather than building an OS from scratch.
  `inglenook-update install-local --image` is the normal install without
  starting services or waiting for the home screen.
- **Start-up disk:** Raspberry Pi OS sets `MODULES=dep`, which packs only the
  drivers of the machine it runs on. On a build server that would leave a Pi
  unable to start, so the build uses `MODULES=most`.
- **Wi-Fi country:** the stock image keeps the radio off until
  `raspi-config` sets a country. Settings > Internet asks for it (first letter,
  then country; only countries in the kernel's `regulatory.db`).
  The agent writes the choice; `inglenook-wifi-country.service` checks it and
  calls `raspi-config`. Kept in `/boot/firmware/cmdline.txt`.
- **First start on a Pi 4** (2026-12-30): boots, joins Wi-Fi, sites work. The TV
  remote's arrows worked but OK and Back didn't: `ir-keytable`'s package has
  its own `rc-cec` line in `/etc/rc_maps.cfg`, and where two lines match, the
  first wins. The updater had added ours at the end; now ours replaces it.
  An update is installed by the box's *old* updater, so the fix is also a udev
  rule in `rootfs/` (works after a restart).
- **Tested** with a simulated box (fake `nmcli`, `systemctl` and
  `raspi-config`): the picker with arrow keys, refused requests, the updater's
  image mode. **Not yet tested:** a Pi 5.

## History: the first design (WPE/cog, dropped)

The first prototype used the WPE WebKit browser through `cog`, first for a
local video directory, then for the card screen. Firefox replaced it (see
"Firefox + uBlock Origin"). The findings on CEC, Wi-Fi power saving and
cloud-init still hold.

### Decisions (2026-12-29)

| Topic | Decision |
|---|---|
| OS | **Raspberry Pi OS Lite** (64-bit), Pi 4 |
| Website | **Runs locally on each box**: a directory of videos to watch; the videos themselves are on the public internet |
| Updates | Must be **updatable remotely** (site and box software) |
| Settings | Needs an **on-screen settings menu like a media centre's**: see and change system settings (Wi-Fi, etc.) with the TV remote |

### Architecture (proposal)

```
TV remote ──HDMI-CEC──> kernel CEC (/dev/cec0, playback device "inglenook")
                         └─ key events (arrows, OK, Back) ─┐
                                                           v
cog (WPE WebKit), full screen on DRM/KMS ──> http://127.0.0.1:8080/
                                                           │
inglenook-agent (local service, 127.0.0.1 only) <───────────┘
  ├─ serves the site from /opt/inglenook/site/current
  └─ JSON API for the settings menu: Wi-Fi scan/connect (NetworkManager),
     network info, hostname, display, CEC, updates (version, check now),
     reboot/shutdown, about
updater (systemd timer) ──HTTPS──> public repo/releases (read-only, no
  credentials on the box) → download new version, verify, swap atomically,
  reload the browser
```

- **Web engine:** WPE WebKit with the `cog` launcher (built for set-top
  boxes; video through GStreamer with the Pi 4 hardware decoder). Chromium
  kiosk is the fallback if WPE disappoints.
- **Remote:** Linux kernel HDMI-CEC (no libcec daemon needed); the
  box claims a playback address and TV-remote presses arrive as key events.
  The site does its own focus handling (spatial navigation).
- **Video:** HTML5 video in WPE first; if a format plays badly, hand the URL
  to `mpv` full screen and return when it ends.
- **Settings menu:** pages of our own site, backed by the agent's API
  (Wi-Fi via NetworkManager, etc.). Reachable with the remote, no PIN.
- **Remote updates:** boxes **pull** from a public HTTPS source on a timer
  (and on "Check for updates" in Settings). Nothing listens on the network;
  no inbound access to the homes the boxes are in. OS
  security updates via `unattended-upgrades`.
- **Image:** build our own Raspberry Pi OS Lite image with everything
  pre-installed (first boot may have no network until Wi-Fi is set up), then
  flash it with a new flash tool (find card, write, verify, add
  per-box options such as an SSH key for test boxes).

### Phases

1. **Prototype on the test Pi** (spare card): Raspberry Pi OS Lite + cog
   showing a local hello page; TV remote arrows/OK/Back reach the page over
   CEC; a test video plays smoothly in the page. Measure what plays well.
2. **Agent + settings menu:** Wi-Fi list/connect, network info, reboot,
   version; first boot without network lands on the Wi-Fi page.
3. **Updates:** versioned site bundles from a public repo, atomic swap,
   rollback if the new version fails to start.
4. **Image + flashing:** reproducible image build, a flash tool and a
   box check.
5. **The real site:** video directory design and content.

### Open questions

- Public update source: GitHub or Codeberg (repo + releases or Pages).
- Raspberry Pi OS release to base on (check current release and how it
  does first-boot customisation) and image build tool (rpi-image-gen /
  pi-gen).
- Which video formats/hosts the directory will link to (decides whether
  WPE playback is enough or `mpv` hand-off is needed).

### Prototype findings (2026-12-29, test Pi, Raspberry Pi OS Lite Trixie 2026-12-24)

- **First boot (cloud-init):** `user-data`/`network-config`/`meta-data` on
  the boot partition. The image's `meta-data` spells the key `instance_id`,
  which cloud-init ignores (it stays `nocloud`); to re-run first-boot setup
  use **`instance-id:`** (hyphen). Wi-Fi in `network-config` needs
  `regulatory-domain` or the radio stays off.
- **Web engine:** `cog` 0.18.4 / WPE WebKit 2.48.3. Needs `libgles2` (not in
  Lite) and `--platform=drm --platform-params=renderer=gles` (the default
  `modeset` renderer fails: "failed to create framebuffer").
- **Remote over CEC:** kernel CEC works without libcec. The box must
  register as a playback device **and announce itself as active source**,
  or many TVs forward no keys (`inglenook-cec`). The kernel's CEC key
  map sends `KEY_OK`/`KEY_EXIT`, which WebKit can't name ("Unidentified",
  "Close"); `/etc/rc_keymaps/inglenook-cec.toml` maps OK → Enter and
  Back/Exit → Escape (registered in `/etc/rc_maps.cfg`).
- **Video:** WebKit's bubblewrap sandbox hides `/dev/video*`, forcing
  software H.264 (`av:h264`, 1-2 fps at 1080p). With
  `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1` the hardware decoder
  (`v4l2h264dec`) plays 1080p in real time with 0 dropped frames; the kiosk
  service is sandboxed by systemd instead (`DeviceAllow` drm, video4linux,
  input **rw**, alsa). Better later: get `/dev/video*` into WebKit's sandbox
  (cog has no option for it today).
- **Sound:** `/etc/asound.conf` default → `hdmi:CARD=vc4hdmi0` (HDMI 1).
- **HLS:** this WebKit build doesn't play `.m3u8` natively (error 4); with
  **hls.js** (MSE) it plays with adaptive quality: first frame 1.1 s, 0
  stalls in 40 s, 720p → 1080p.
- **Local files** need a server with **HTTP Range** support
  (`agent/rangeserver.py`); plain `python3 -m http.server` fails.
- **Wi-Fi was the stutter:** the Pi joined 2.4 GHz with power save on and
  got only a few Mbit/s, although the network also offered 5 GHz. Wi-Fi
  power save off (`NetworkManager/conf.d/inglenook-wifi.conf`) and 5 GHz
  (`802-11-wireless.band a` on the test box): downloads then reached the
  full speed of the internet connection. The on-screen Wi-Fi page should
  prefer 5 GHz when both are offered.
- Local playback (file served from the Pi): first frame 0.6 s, 0 stalls.

### Site launcher (WPE prototype)

- **Home screen** `site/index.html`: a grid of cards (4 per row) built
  from `site/sites.json` (name, subtitle, url, colour, optional logo).
  Arrows move, OK opens the site in the same browser.
- **Fresh session:** the kiosk keeps all browser data (cookies, storage,
  cache) in `/run/inglenook/profile`, wiped before every start
  (`ExecStartPre`). When the home screen is reached again with Back, it asks
  the agent (`POST /api/fresh-session`) to restart the browser, so each site
  visit starts empty.
- **Agent** `agent/inglenook-agent.py` (user `tv`, 127.0.0.1:8080): serves
  the home screen with Range support; the reset endpoint only accepts our
  own origin plus the `X-Inglenook` header (websites can't send it
  cross-origin; CORS preflights are refused). Tested locally: own page 204,
  no header / wrong origin 403, preflight 405.
- **Remote on websites:** WebKit spatial navigation
  (`--enable-spatial-navigation=true`, to verify on the box) for arrows +
  OK. **Back on a site** still needs work: websites ignore Escape, so the
  Back button must trigger browser history back (check whether cog has a
  built-in shortcut such as Alt+Left, then translate the remote's Back to
  it with a small key daemon).
- **Example cards** were free, legitimate sites (Internet Archive films,
  NASA+, Pluto TV, Wikipedia); removed 2026-12-30, see
  "Sinya card and the wordmark".
- **Limits:** DRM services (Netflix, Disney+, Prime) can't play (no
  Widevine in WPE on the Pi); desktop-only sites may need a pointer mode or
  per-site tweaks; ad-heavy sites work badly with a remote.

#### Next

1. Pi back online → deploy agent + kiosk changes, verify spatial navigation
   flag and fresh-session restart.
2. Back key on websites (key daemon → history back).
3. Pointer mode for sites where spatial navigation fails; on-screen
   keyboard for search boxes.
4. Optional: content blocker list (cog supports WebKit content filters) to
   cut ads and pop-ups.
