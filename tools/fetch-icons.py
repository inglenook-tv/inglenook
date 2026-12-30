#!/usr/bin/env python3
"""fetch-icons.py: give every card in sites.json the site's own icon.

    python3 fetch-icons.py site/sites.json

For each site without a "logo" (and without "fetchIcon": false), reads the
site's start page, picks the best icon it declares (apple-touch-icon, then
the largest <link rel=icon>, then icons from its web app manifest, then
/favicon.ico), saves it as icons/<slug>.<ext> next to sites.json and sets
"logo" in sites.json. Sites that block automated access are skipped.
"""
import html.parser
import json
import os
import re
import sys
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (X11; Linux aarch64; rv:128.0) Gecko/20100101 Firefox/128.0"


def get(url, limit=3_000_000):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.geturl(), r.headers.get("Content-Type", ""), r.read(limit)


class Links(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.icons, self.manifest = [], None

    def handle_starttag(self, tag, attrs):
        if tag != "link":
            return
        a = dict(attrs)
        rel = (a.get("rel") or "").lower()
        href = a.get("href")
        if not href:
            return
        if "manifest" in rel:
            self.manifest = href
        elif "icon" in rel:
            self.icons.append((rel, href, a.get("sizes") or ""))


def size_of(sizes):
    m = re.findall(r"(\d+)x(\d+)", sizes or "")
    return max((int(w) for w, _ in m), default=0)


def candidates(page_url, body):
    p = Links()
    p.feed(body.decode("utf-8", "replace"))
    out = []
    for rel, href, sizes in p.icons:
        score = size_of(sizes) or (180 if "apple-touch" in rel else 32)
        if href.endswith(".svg") or "svg" in sizes:
            score = 512
        out.append((score + (1000 if "apple-touch" in rel else 0), urllib.parse.urljoin(page_url, href)))
    if p.manifest:
        try:
            murl = urllib.parse.urljoin(page_url, p.manifest)
            _, _, mb = get(murl)
            for ic in json.loads(mb).get("icons", []):
                out.append((size_of(ic.get("sizes")) + 500, urllib.parse.urljoin(murl, ic["src"])))
        except Exception:
            pass
    out.append((1, urllib.parse.urljoin(page_url, "/favicon.ico")))
    return [u for _, u in sorted(out, reverse=True)]


def ext_for(ctype, url):
    for t, e in (("svg", "svg"), ("png", "png"), ("jpeg", "jpg"), ("jpg", "jpg"), ("webp", "webp"),
                 ("icon", "ico"), ("ico", "ico")):
        if t in ctype or url.lower().split("?")[0].endswith("." + e):
            return e
    return None


def main():
    path = sys.argv[1]
    base = os.path.dirname(os.path.abspath(path))
    data = json.load(open(path))
    os.makedirs(os.path.join(base, "icons"), exist_ok=True)
    for s in data["sites"]:
        if s.get("logo") or s.get("fetchIcon") is False:
            print(f"skip   {s['name']}: {'has logo' if s.get('logo') else 'fetchIcon false'}")
            continue
        slug = re.sub(r"[^a-z0-9]+", "-", s["name"].lower()).strip("-")
        try:
            page_url, _, body = get(s["url"])
        except Exception as e:
            print(f"FAILED {s['name']}: start page: {e}")
            continue
        for url in candidates(page_url, body):
            try:
                _, ctype, img = get(url)
            except Exception:
                continue
            ext = ext_for(ctype, url)
            if not ext or len(img) < 100:
                continue
            name = f"icons/{slug}.{ext}"
            with open(os.path.join(base, name), "wb") as f:
                f.write(img)
            s["logo"] = name
            print(f"ok     {s['name']}: {name} ({len(img)} bytes) from {url}")
            break
        else:
            print(f"FAILED {s['name']}: no usable icon")
    with open(path, "w") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


main()
