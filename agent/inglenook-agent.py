#!/usr/bin/env python3
"""inglenook-agent: the box's local service (127.0.0.1 only).

- Serves the home screen (site folder) with HTTP Range support (browsers
  need byte ranges to play and seek video files).
- POST /api/show-pointer (from the inglenook extension only): makes sway show
  the mouse pointer (sway hides it on any key press, Ctrl included; Ctrl is
  the "find the pointer" key).
- /api/wifi, /api/wifi/networks|countries, /api/cec, /api/about,
  /api/update (GET)
  and /api/wifi/connect|forget|radio|country, /api/cec/reconnect, /api/power,
  /api/update... (POST): the Settings menu (settings_api.py).
  Need the X-Inglenook header; POSTs only from our own pages.
- POST /api/fresh-session: restarts the browser so the next site visit
  starts with an empty session (the kiosk service wipes the browser's
  profile folder on every start). Only accepted from our own page: the
  request must carry our Origin and the X-Inglenook header; websites can't
  send that header cross-origin without a CORS preflight, which we never
  allow.

    python3 inglenook-agent.py --root /opt/inglenook/current/site --port 8080
"""
import argparse
import functools
import glob
import json
import http.server
import os
import re
import subprocess
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import settings_api  # noqa: E402


class Handler(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path) or "Range" not in self.headers:
            return super().send_head()
        try:
            f = open(path, "rb")
        except OSError:
            self.send_error(404)
            return None
        size = os.fstat(f.fileno()).st_size
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers["Range"].strip())
        if not m or (not m.group(1) and not m.group(2)):
            f.close()
            return super().send_head()
        if m.group(1):
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else size - 1
        else:  # suffix range: last N bytes
            start = max(0, size - int(m.group(2)))
            end = size - 1
        end = min(end, size - 1)
        if start > end:
            f.close()
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return None
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        f.seek(start)
        self._remaining = end - start + 1
        return f

    def copyfile(self, source, outputfile):
        remaining = getattr(self, "_remaining", None)
        if remaining is None:
            return super().copyfile(source, outputfile)
        while remaining > 0:
            chunk = source.read(min(65536, remaining))
            if not chunk:
                break
            try:
                outputfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                break  # the browser closed the connection (normal when seeking)
            remaining -= len(chunk)
        self._remaining = None

    def api_ok(self, write):
        """Our header is required; origin must be our page (or, for reads, our
        extension). Pages elsewhere can't send the header cross-origin."""
        if self.headers.get("X-Inglenook") != "1":
            return False
        origin = self.headers.get("Origin", "")
        if write:
            return origin in self.server.allowed_origins
        return not origin or origin in self.server.allowed_origins or origin.startswith("moz-extension://")

    def send_json(self, status, obj):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def settings_api(self, method):
        parts = urllib.parse.urlsplit(self.path)
        path = parts.path
        if not self.api_ok(write=(method == "POST")):
            self.send_error(403)
            return
        body = None
        if method == "POST":
            length = int(self.headers.get("Content-Length") or 0)
            if length > 4096:
                self.send_error(413)
                return
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                self.send_error(400)
                return
        status, result = settings_api.handle(method, path, body, parts.query)
        self.send_json(status, result)

    def do_GET(self):
        if self.path.startswith("/api/"):
            self.settings_api("GET")
            return
        super().do_GET()

    def show_pointer(self):
        # Only the extension (moz-extension:// origin, which pages can't send).
        if self.headers.get("X-Inglenook") != "1" or not self.headers.get("Origin", "").startswith("moz-extension://"):
            self.send_error(403)
            return
        socks = sorted(glob.glob(f"/run/user/{os.getuid()}/sway-ipc.*.sock"), key=os.path.getmtime)
        if socks:
            # A 1-pixel move and back: sway treats it as pointer activity and
            # shows the pointer again; its position doesn't change.
            for dx in ("1", "-1"):
                subprocess.run(["swaymsg", "-q", "-s", socks[-1], "--", "seat", "seat0", "cursor", "move", dx, "0"],
                               check=False, timeout=3)
        self.send_response(204)
        self.end_headers()

    def do_POST(self):
        if self.path == "/api/show-pointer":
            self.show_pointer()
            return
        if self.path != "/api/fresh-session" and self.path.startswith("/api/"):
            self.settings_api("POST")
            return
        if self.path != "/api/fresh-session":
            self.send_error(404)
            return
        origin = self.headers.get("Origin", "")
        if self.headers.get("X-Inglenook") != "1" or origin not in self.server.allowed_origins:
            self.send_error(403)
            return
        self.send_response(204)
        self.end_headers()
        # The kiosk (sway + Firefox) runs as the same user; systemd restarts it with a wiped profile.
        subprocess.run(["pkill", "-x", "sway"], check=False)

    def do_OPTIONS(self):
        self.send_error(405)  # never allow CORS preflights

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Quiet, except the requests that show the home screen loading.
        if "sites.json" in self.path or "/api/" in self.path:
            print(f"{self.command} {self.path}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default="/opt/inglenook/current/site")
    ap.add_argument("--port", type=int, default=8080)
    a = ap.parse_args()
    # Serve by path, not by working directory: deploys replace the site
    # folder, and a server sitting in the old (deleted) folder fails every
    # request ("FileNotFoundError" from os.getcwd, seen 2026-12-29).
    root = os.path.abspath(a.root)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), functools.partial(Handler, directory=root))
    server.allowed_origins = {f"http://127.0.0.1:{a.port}", f"http://localhost:{a.port}"}
    server.serve_forever()


main()
