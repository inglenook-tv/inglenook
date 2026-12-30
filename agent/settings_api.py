"""Settings API for the inglenook box (used by the agent).

Every system change goes through a fixed command run without a shell
(arguments as a list), allowed for user "tv" by the polkit rule
/etc/polkit-1/rules.d/50-inglenook.rules. Request bodies (Wi-Fi passwords)
are never logged.
"""
import json
import os
import re
import shutil
import socket
import subprocess
import time

STATE = "/var/lib/inglenook/settings"
WIFI_DEV = "wlan0"


def run(args, timeout=20):
    p = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout, p.stderr


def split_terse(line):
    """nmcli -t output: fields separated by ':', literal ':' escaped as '\\:'."""
    out, cur, esc = [], "", False
    for ch in line:
        if esc:
            cur += ch
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == ":":
            out.append(cur)
            cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


def nm(fields, *args, timeout=20):
    rc, out, err = run(["nmcli", "-t", "-f", fields, *args], timeout=timeout)
    if rc != 0:
        raise RuntimeError(err.strip() or "nmcli failed")
    return [split_terse(l) for l in out.splitlines() if l]


def nm_values(field, *args):
    """Values of FIELD from `nmcli -t -f FIELD ... show ...`, which prints
    'FIELD[:n]:value' lines (the field name comes first)."""
    return [f[-1] for f in nm(field, *args) if len(f) > 1 and f[-1]]


def ipv4(dev):
    try:
        for v in nm_values("IP4.ADDRESS", "device", "show", dev):
            return v.split("/")[0]
    except RuntimeError:
        pass
    return ""


# ---- Wi-Fi / network ----------------------------------------------------

def wifi_status():
    """Internet status: which hardware the box has (Wi-Fi, cable port), how
    each is connected, and whether the internet is actually reachable."""
    devs = {d[0]: {"type": d[1], "state": d[2], "connection": d[3]}
            for d in nm("DEVICE,TYPE,STATE,CONNECTION", "device")}
    wifi_dev = next((n for n, d in devs.items() if d["type"] == "wifi"), None)
    eth_dev = next((n for n, d in devs.items() if d["type"] == "ethernet"), None)
    radio = run(["nmcli", "radio", "wifi"])[1].strip() == "enabled"

    connected = None
    if wifi_dev and devs[wifi_dev]["state"] == "connected":
        for f in nm("IN-USE,SSID,SIGNAL,FREQ", "device", "wifi", "list", "ifname", wifi_dev, "--rescan", "no"):
            if f[0] == "*":
                connected = {"ssid": f[1], "signal": int(f[2] or 0),
                             "band": "5 GHz" if int((f[3] or "0").split()[0]) > 4000 else "2.4 GHz",
                             "ip": ipv4(wifi_dev)}
                break

    ethernet = None
    if eth_dev:
        state = devs[eth_dev]["state"]
        speed = read(f"/sys/class/net/{eth_dev}/speed", "")
        ethernet = {
            "plugged": state != "unavailable",          # "unavailable" = no cable
            "connected": state == "connected",
            "state": state,
            "ip": ipv4(eth_dev) if state == "connected" else "",
            "speedMbps": int(speed) if speed.lstrip("-").isdigit() and int(speed) > 0 else None,
        }

    country = wifi_country()
    connectivity = run(["nmcli", "-t", "-f", "CONNECTIVITY", "general"])[1].strip() or "unknown"
    online = bool(connected) or bool(ethernet and ethernet["connected"])
    return {
        "hasWifi": wifi_dev is not None,
        "hasEthernet": eth_dev is not None,
        "wifiEnabled": radio,
        "wifiCountry": country,
        # A new box: the radio stays off until the country is chosen. (With the
        # radio on, the country was set some other way, e.g. cloud-init.)
        "needsCountry": wifi_dev is not None and not country and not radio,
        "wifi": connected,
        "wifiState": devs.get(wifi_dev, {}).get("state", "unavailable") if wifi_dev else "none",
        "ethernet": ethernet or {"plugged": False, "connected": False, "ip": "", "speedMbps": None, "state": "none"},
        "online": online,
        "internet": connectivity,        # full / limited / portal / none / unknown
        "via": "cable" if ethernet and ethernet["connected"] else "wifi" if connected else None,
        "hostname": socket.gethostname(),
    }


def saved_ssids():
    ssids = set()
    for name, ctype in nm("NAME,TYPE", "connection", "show"):
        if ctype == "802-11-wireless":
            try:
                ssids.update(nm_values("802-11-wireless.ssid", "connection", "show", name))
            except RuntimeError:
                pass
    return ssids


def wifi_networks(rescan=False):
    """Recent scan results by default (instant); rescan=True waits for a
    fresh scan (several seconds)."""
    rows = nm("IN-USE,SSID,SIGNAL,SECURITY,FREQ", "device", "wifi", "list", "ifname", WIFI_DEV,
              "--rescan", "yes" if rescan else "auto", timeout=30)
    saved = saved_ssids()
    best = {}
    for inuse, ssid, signal, security, freq in rows:
        if not ssid:
            continue  # hidden networks aren't offered
        mhz = int((freq or "0").split()[0])
        n = {"ssid": ssid, "signal": int(signal or 0), "secure": bool(security and security != "--"),
             "security": security, "bands": {"5 GHz" if mhz > 4000 else "2.4 GHz"},
             "inUse": inuse == "*", "saved": ssid in saved}
        if ssid in best:
            b = best[ssid]
            b["bands"] |= n["bands"]
            b["inUse"] = b["inUse"] or n["inUse"]
            b["signal"] = max(b["signal"], n["signal"])
        else:
            best[ssid] = n
    nets = sorted(best.values(), key=lambda n: (not n["inUse"], -n["signal"]))
    for n in nets:
        n["bands"] = sorted(n["bands"])
    return nets


def wifi_connect(ssid, password):
    if not isinstance(ssid, str) or not ssid or len(ssid) > 32:
        return {"ok": False, "message": "Choose a network first."}
    args = ["nmcli", "--wait", "40", "device", "wifi", "connect", ssid, "ifname", WIFI_DEV]
    if password:
        if not isinstance(password, str) or not 8 <= len(password) <= 63:
            return {"ok": False, "message": "Wi-Fi passwords are 8 to 63 characters."}
        args += ["password", password]
    rc, out, err = run(args, timeout=60)
    if rc == 0:
        return {"ok": True, "message": f"Connected to {ssid}."}
    msg = (err or out).strip().splitlines()[-1] if (err or out).strip() else "Could not connect."
    if "Secrets were required" in msg or "password" in msg.lower() or "802-1x" in msg:
        msg = "Wrong password, or the network refused the connection."
    return {"ok": False, "message": msg[:200]}


def wifi_forget(ssid):
    removed = 0
    for name, ctype in nm("NAME,TYPE", "connection", "show"):
        if ctype != "802-11-wireless":
            continue
        try:
            s = nm_values("802-11-wireless.ssid", "connection", "show", name)
        except RuntimeError:
            continue
        if ssid in s:
            if run(["nmcli", "connection", "delete", name])[0] == 0:
                removed += 1
    return {"ok": removed > 0, "message": f"Forgot {ssid}." if removed else f"{ssid} wasn't saved."}


def wifi_radio(on):
    rc, _, err = run(["nmcli", "radio", "wifi", "on" if on else "off"])
    return {"ok": rc == 0, "message": "" if rc == 0 else err.strip()[:200]}


# Wi-Fi country: decides which channels and power are allowed. Raspberry Pi OS
# keeps the radio off until it is set, and a public image can't know it, so
# the viewer picks it on the TV. As with updates, the agent only writes the
# choice; inglenook-wifi-country.service (root) checks and applies it.
COUNTRY_REQUEST = os.path.join(STATE, "wifi-country-request")
CMDLINE = "/boot/firmware/cmdline.txt"          # where raspi-config keeps the country
COUNTRY_TAB = "/usr/share/zoneinfo/iso3166.tab"
REGDB = "/lib/firmware/regulatory.db"


def wifi_country():
    m = re.search(r"\bcfg80211\.ieee80211_regdom=([A-Z]{2})\b", read(CMDLINE))
    return m.group(1) if m else ""


def regdb_countries():
    """Country codes the kernel has Wi-Fi rules for: after an 8-byte header,
    regulatory.db lists 2 letters + a 2-byte offset per country, ending
    with zeros. Empty if the file is missing or looks different."""
    try:
        with open(REGDB, "rb") as f:
            data = f.read()
    except OSError:
        return set()
    codes = set()
    if data[:4] == b"RGDB":
        for i in range(8, len(data) - 3, 4):
            if data[i + 2:i + 4] == b"\0\0":
                break
            codes.add(data[i:i + 2].decode("latin-1"))
    return codes


def wifi_countries():
    known = regdb_countries()
    out = []
    for line in read(COUNTRY_TAB).splitlines():
        code, _, name = line.partition("\t")
        if re.fullmatch(r"[A-Z]{2}", code) and name and (not known or code in known):
            out.append({"code": code, "name": name})
    return sorted(out, key=lambda c: c["name"])


def wifi_set_country(code):
    if code not in {c["code"] for c in wifi_countries()}:
        return {"ok": False, "message": "Choose a country from the list."}
    tmp = COUNTRY_REQUEST + ".tmp"
    with open(tmp, "w") as f:
        f.write(code + "\n")
    os.replace(tmp, COUNTRY_REQUEST)
    rc, _, _ = run(["systemctl", "start", "inglenook-wifi-country.service"], timeout=40)
    if rc != 0 or wifi_country() != code:
        return {"ok": False, "message": "Couldn't set the Wi-Fi country."}
    for _ in range(10):         # the radio needs a moment before it can scan
        if any(t == "wifi" and st != "unavailable" for t, st in nm("TYPE,STATE", "device")):
            break
        time.sleep(1)
    return {"ok": True, "message": "Wi-Fi is on."}


# ---- TV remote (CEC), about, power ----------------------------------------

def cec_status():
    _, out, _ = run(["journalctl", "-u", "inglenook-cec", "-o", "cat", "--no-pager", "-n", "20"])
    lines = [l for l in out.splitlines() if l.startswith("inglenook-cec:")]
    last = lines[-1] if lines else ""
    m = re.search(r"physical address (\S+)", last)
    ok = bool(m) and m.group(1) not in ("unknown", "f.f.f.f")
    return {"ok": ok, "detail": last.replace("inglenook-cec: ", "") or "No report from the TV link yet."}


def cec_reconnect():
    rc, _, err = run(["systemctl", "restart", "inglenook-cec.service"], timeout=30)
    return {"ok": rc == 0, "message": "Reconnected to the TV." if rc == 0 else err.strip()[:200],
            "status": cec_status()}


def read(path, default=""):
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        return default


def about():
    du = shutil.disk_usage("/")
    up = float(read("/proc/uptime", "0").split()[0])
    mem = {l.split(":")[0]: int(l.split()[1]) for l in read("/proc/meminfo").splitlines() if l.split()}
    exts = {}
    try:
        with open("/var/lib/inglenook/profile-template/extensions.json") as f:
            for a in json.load(f)["addons"]:
                if a["id"] in ("uBlock0@raymondhill.net", "remote@inglenook.tv"):
                    exts[a["id"]] = a["version"]
    except (OSError, ValueError, KeyError):
        pass
    st = wifi_status()
    return {
        "hostname": socket.gethostname(),
        "version": read("/opt/inglenook/current/VERSION", "") or read("/opt/inglenook/VERSION", "development"),
        "os": next((l.split("=", 1)[1].strip('"') for l in read("/etc/os-release").splitlines()
                    if l.startswith("PRETTY_NAME=")), ""),
        "firefox": run(["firefox", "--version"])[1].strip().replace("Mozilla Firefox ", ""),
        "ublock": exts.get("uBlock0@raymondhill.net", ""),
        "remoteExtension": exts.get("remote@inglenook.tv", ""),
        "ip": (st["wifi"] or {}).get("ip") or st["ethernet"]["ip"],
        "network": (f"Wi-Fi: {st['wifi']['ssid']}" if st["wifi"] else
                    "Cable" if st["ethernet"]["connected"] else "Not connected"),
        "uptimeHours": round(up / 3600, 1),
        "storageFreeGB": round(du.free / 1e9, 1),
        "storageTotalGB": round(du.total / 1e9, 1),
        "memoryFreeMB": round(mem.get("MemAvailable", 0) / 1024),
        "temperatureC": round(int(read("/sys/class/thermal/thermal_zone0/temp", "0")) / 1000, 1),
        "time": time.strftime("%Y-%m-%d %H:%M"),
    }


def power(action):
    if action not in ("restart", "poweroff"):
        return {"ok": False, "message": "Unknown action."}
    # Answer first; the box goes down a moment later.
    subprocess.Popen(["sh", "-c", f"sleep 2; systemctl {'reboot' if action == 'restart' else 'poweroff'}"])
    return {"ok": True, "message": "Restarting…" if action == "restart" else "Powering off…"}


# ---- Updates (Settings > Updates) -------------------------------------------
# The agent never updates anything itself: it writes the viewer's choice to
# a request file and starts inglenook-update-run.service (root, polkit-allowed),
# which validates and carries it out. Progress comes back through the
# updater's state file.

UPDATE_STATE = "/var/lib/inglenook/update/state.json"
UPDATE_REQUEST = os.path.join(STATE, "update-request.json")
HOME_READY = os.path.join(STATE, "home-ready")
VERSION_RE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z.+_-]{0,40}$")
FPR_RE = re.compile(r"^[0-9A-F]{4}( [0-9A-F]{4}){7}$")


def update_state():
    try:
        with open(UPDATE_STATE) as f:
            st = json.load(f)
    except (OSError, ValueError):
        st = {}
    st.setdefault("inglenook", {})
    st["inglenook"]["current"] = read("/opt/inglenook/current/VERSION", "") or st["inglenook"].get("current", "")
    try:
        st["inglenook"]["installed"] = sorted((v for v in os.listdir("/opt/inglenook/versions") if VERSION_RE.match(v)),
                                         reverse=True)
    except OSError:
        st["inglenook"].setdefault("installed", [])
    p = st.get("pendingSource")
    if p:
        p.pop("key", None)          # the PEM isn't needed in the page
    return st


def update_busy():
    return (update_state().get("job") or {}).get("status") == "running"


def update_check():
    if update_busy():
        return {"ok": False, "message": "An update task is already running."}
    rc, _, err = run(["systemctl", "start", "--no-block", "inglenook-update-check.service"], timeout=20)
    return {"ok": rc == 0, "message": "Checking for updates…" if rc == 0 else (err.strip() or "Couldn't start the check.")}


def update_action(b):
    action = b.get("action")
    req = {"action": action}
    if action in ("install", "activate"):
        if not VERSION_RE.match(str(b.get("version", ""))):
            return {"ok": False, "message": "Unknown version."}
        req["version"] = b["version"]
    elif action in ("auto-install", "auto-security"):
        req["on"] = bool(b.get("on"))
    elif action == "probe-source":
        url = str(b.get("url", "")).strip()
        if not re.match(r"^https?://[^\s]{3,290}$", url):
            return {"ok": False, "message": "Enter a web address starting with https://"}
        req["url"] = url
    elif action == "trust-source":
        if not FPR_RE.match(str(b.get("fingerprint", ""))):
            return {"ok": False, "message": "Unknown publisher key."}
        req["url"], req["fingerprint"] = str(b.get("url", ""))[:300], b["fingerprint"]
    elif action not in ("reset-source", "system-install", "system-undo"):
        return {"ok": False, "message": "Unknown action."}
    if update_busy():
        return {"ok": False, "message": "An update task is already running."}
    tmp = UPDATE_REQUEST + ".tmp"
    with open(tmp, "w") as f:
        json.dump(req, f)
    os.replace(tmp, UPDATE_REQUEST)
    rc, _, err = run(["systemctl", "start", "--no-block", "inglenook-update-run.service"], timeout=20)
    return {"ok": rc == 0, "message": "Working on it…" if rc == 0 else (err.strip() or "Couldn't start the update task.")}


def home_ready():
    """The home screen loaded: the updater's health check after a switch."""
    with open(HOME_READY, "w") as f:
        f.write(time.strftime("%Y-%m-%d %H:%M:%S"))
    return {"ok": True}


# ---- Routing (called by the agent) -----------------------------------------

def handle(method, path, body, query=""):
    """Returns (status, json-able result)."""
    try:
        if method == "GET":
            routes = {
                "/api/wifi": wifi_status,
                "/api/network": wifi_status,
                "/api/wifi/networks": lambda: wifi_networks(rescan="rescan=1" in query),
                "/api/wifi/countries": wifi_countries,
                "/api/cec": cec_status,
                "/api/about": about,
                "/api/update": update_state,
            }
            if path in routes:
                return 200, routes[path]()
        elif method == "POST":
            b = body or {}
            routes = {
                "/api/wifi/connect": lambda: wifi_connect(b.get("ssid"), b.get("password") or ""),
                "/api/wifi/forget": lambda: wifi_forget(str(b.get("ssid", ""))),
                "/api/wifi/radio": lambda: wifi_radio(bool(b.get("on"))),
                "/api/wifi/country": lambda: wifi_set_country(str(b.get("country", ""))),
                "/api/cec/reconnect": cec_reconnect,
                "/api/power": lambda: power(str(b.get("action", ""))),
                "/api/update": lambda: update_action(b),
                "/api/update/check": update_check,
                "/api/home-ready": home_ready,
            }
            if path in routes:
                return 200, routes[path]()
        return 404, {"ok": False, "message": "Not found."}
    except subprocess.TimeoutExpired:
        return 504, {"ok": False, "message": "That took too long."}
    except Exception as e:  # report, never crash the agent
        return 500, {"ok": False, "message": str(e)[:200]}
