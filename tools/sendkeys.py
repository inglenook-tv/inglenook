#!/usr/bin/env python3
"""sendkeys.py: press keys on the box through a virtual keyboard (uinput),
the same input path as the TV remote. For automated tests over SSH.

    sudo python3 sendkeys.py Right Right Enter wait:5 Escape
Key names: Up Down Left Right Enter Escape, or any evdev KEY_ name;
"wait:N" pauses N seconds; "hold:NAME:S" holds a key for S seconds.
"""
import sys
import time

from evdev import UInput, ecodes as e

NAMES = {"Up": e.KEY_UP, "Down": e.KEY_DOWN, "Left": e.KEY_LEFT, "Right": e.KEY_RIGHT,
         "Enter": e.KEY_ENTER, "Escape": e.KEY_ESC, "Back": e.KEY_ESC}

def keyname(a):
    return a.split(":")[1] if a.startswith("hold:") else a
codes = {NAMES.get(keyname(a)) or getattr(e, keyname(a)) for a in sys.argv[1:] if not a.startswith("wait:")}
with UInput({e.EV_KEY: sorted(codes | set(NAMES.values()))}, name="inglenook-test-keys") as ui:
    time.sleep(1.0)  # let the compositor pick up the new device
    for arg in sys.argv[1:]:
        if arg.startswith("wait:"):
            time.sleep(float(arg[5:]))
            continue
        if arg.startswith("hold:"):
            _, name, secs = arg.split(":")
            code = NAMES.get(name) or getattr(e, name)
            ui.write(e.EV_KEY, code, 1); ui.syn()
            end = time.time() + float(secs)
            while time.time() < end:  # autorepeat, like a held remote button
                time.sleep(0.1); ui.write(e.EV_KEY, code, 2); ui.syn()
            ui.write(e.EV_KEY, code, 0); ui.syn(); time.sleep(0.4)
            continue
        code = NAMES.get(arg) or getattr(e, arg)
        ui.write(e.EV_KEY, code, 1); ui.syn(); time.sleep(0.05)
        ui.write(e.EV_KEY, code, 0); ui.syn(); time.sleep(0.4)
