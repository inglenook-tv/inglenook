#!/usr/bin/env python3
"""make-release.py: build a signed inglenook release for boxes to update from.

    # once, on the publisher's own machine (keep the key safe and backed up):
    tools/make-release.py --init-key

    # each release: writes dist/ ; upload its files to your update source
    tools/make-release.py 0.10.0 --notes "Faster Vivarium, hover focus"

    # developers: an unsigned bundle for tools/deploy-box.sh
    tools/make-release.py --dev --out /tmp/x

Output (one folder = the "update source" boxes point at in Settings):
    latest.json              version, date, notes, bundle name, sha256, size
    latest.json.sig          Ed25519 signature of latest.json (raw bytes)
    inglenook-<version>.tar.gz    the release: site/, agent/, tools/, rootfs/,
                             remote@inglenook.tv.xpi, VERSION
    inglenook-release-key.pem     the publisher's PUBLIC key (boxes show its
                             fingerprint before trusting a new source)

Upload all four to any static web host (Codeberg/GitHub Pages, a bucket,
a release page with stable URLs) under one folder; that folder's https URL
is the update source. Older bundles can stay there too.

Forks: run --init-key with your own key and publish to your own folder;
people who want your version set your URL in Settings > Updates and
confirm your key's fingerprint.
"""
import argparse
import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_KEY = os.path.expanduser("~/.config/inglenook/release-key.pem")
XPI = "remote@inglenook.tv.xpi"


def sh(*args, **kw):
    return subprocess.run(args, check=True, capture_output=True, **kw)


def fingerprint(pub_pem_path):
    der = sh("openssl", "pkey", "-pubin", "-in", pub_pem_path, "-outform", "DER").stdout
    h = hashlib.sha256(der).hexdigest().upper()[:32]
    return " ".join(h[i:i + 4] for i in range(0, 32, 4))


def init_key(path):
    if os.path.exists(path):
        sys.exit(f"{path} already exists; not overwriting it.")
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    old = os.umask(0o077)
    sh("openssl", "genpkey", "-algorithm", "ed25519", "-out", path)
    os.umask(old)
    pub = path.replace(".pem", ".pub.pem")
    sh("openssl", "pkey", "-in", path, "-pubout", "-out", pub)
    print(f"Private key: {path}  (keep it secret; back it up offline)")
    print(f"Public key:  {pub}")
    print(f"Fingerprint: {fingerprint(pub)}")


def build_xpi(dest):
    """Byte-identical for identical extension files (fixed timestamps and
    modes): the box only rebuilds the browser profile when the xpi changed."""
    src = os.path.join(ROOT, "extension")
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for name in sorted(os.listdir(src)):
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(os.path.join(src, name), "rb") as f:
                z.writestr(info, f.read())


def stage(version, root):
    top = os.path.join(root, f"inglenook-{version}")
    os.makedirs(top)
    ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
    for d in ("site", "agent", "tools", "rootfs"):
        shutil.copytree(os.path.join(ROOT, d), os.path.join(top, d), ignore=ignore)
    build_xpi(os.path.join(top, XPI))
    with open(os.path.join(top, "VERSION"), "w") as f:
        f.write(version + "\n")
    return top


def tar_dir(top, out):
    def norm(ti):
        ti.uid = ti.gid = 0
        ti.uname = ti.gname = "root"
        ti.mtime = 0
        return ti
    with tarfile.open(out, "w:gz") as t:
        t.add(top, arcname=os.path.basename(top), filter=norm)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("version", nargs="?")
    ap.add_argument("--notes", default="")
    ap.add_argument("--key", default=DEFAULT_KEY, help=f"private key (default {DEFAULT_KEY})")
    ap.add_argument("--out", default=os.path.join(ROOT, "dist"))
    ap.add_argument("--init-key", action="store_true", help="create a release key")
    ap.add_argument("--dev", action="store_true", help="unsigned folder build for deploy-box.sh")
    a = ap.parse_args()

    if a.init_key:
        return init_key(a.key)

    if a.dev:
        with open(os.path.join(ROOT, "VERSION")) as f:
            base = f.read().strip()
        try:
            rev = sh("git", "-C", ROOT, "rev-parse", "--short", "HEAD", text=True).stdout.strip()
            dirty = sh("git", "-C", ROOT, "status", "--porcelain", text=True).stdout.strip()
        except subprocess.CalledProcessError:
            rev, dirty = "local", ""
        version = a.version or f"{base}-dev.{datetime.datetime.now():%Y%m%d%H%M%S}+{rev}{'.dirty' if dirty else ''}"
        os.makedirs(a.out, exist_ok=True)
        top = stage(version, a.out)
        print(top)
        return 0

    if not a.version:
        ap.error("give a version, e.g. 0.10.0")
    if not os.path.exists(a.key):
        sys.exit(f"No release key at {a.key}. Create one with --init-key (on your own machine).")
    os.makedirs(a.out, exist_ok=True)
    bundle = f"inglenook-{a.version}.tar.gz"
    with tempfile.TemporaryDirectory() as tmp:
        top = stage(a.version, tmp)
        tar_dir(top, os.path.join(a.out, bundle))
    with open(os.path.join(a.out, bundle), "rb") as f:
        data = f.read()
    meta = {
        "format": 1,
        "name": "inglenook",
        "version": a.version,
        "date": datetime.date.today().isoformat(),
        "notes": a.notes,
        "bundle": bundle,
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
    }
    latest = os.path.join(a.out, "latest.json")
    with open(latest, "w") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    sh("openssl", "pkeyutl", "-sign", "-inkey", a.key, "-rawin", "-in", latest, "-out", latest + ".sig")
    pub = os.path.join(a.out, "inglenook-release-key.pem")
    sh("openssl", "pkey", "-in", a.key, "-pubout", "-out", pub)
    print(f"Release {a.version} in {a.out}:")
    for n in ("latest.json", "latest.json.sig", bundle, "inglenook-release-key.pem"):
        print(f"  {n}")
    print(f"Publisher key fingerprint: {fingerprint(pub)}")
    print("Upload these files to your update source folder.")
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
