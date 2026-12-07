"""Read this script's settings straight from kwinrc.

KWin gives a script a cached copy of its settings that does not refresh after "Apply" in
System Settings, so the app reads the file itself and relays the values to the script.
Pure Python, no Qt, so it can be unit tested.
"""
from __future__ import annotations

import os
import re

_ESCAPES = {"s": " ", "t": "\t", "r": "\r", "n": "\n", "\\": "\\"}


def kwinrc_path() -> str:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base, "kwinrc")


def _unescape(value: str) -> str:
    """KConfig escapes spaces at the ends of a value (\\s), tabs, newlines and backslashes."""
    return re.sub(r"\\(.)", lambda m: _ESCAPES.get(m.group(1), m.group(0)), value)


def read_settings(path: str) -> dict:
    """Return the key/value pairs of the script's group (Script-kwintabgroups) as strings.

    Any group whose name contains "kwintabgroups" counts, so a different KWin version's
    naming still works. A missing file or group gives an empty dict.
    """
    values: dict[str, str] = {}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            mine = False
            for raw in f:
                line = raw.rstrip("\r\n")
                if line.startswith("[") and line.endswith("]"):
                    low = line.lower()
                    mine = "kwintabgroups" in low or "tabsandtiling" in low
                    continue
                if mine and "=" in line and not line.lstrip().startswith("#"):
                    key, _, val = line.partition("=")
                    values[key.strip()] = _unescape(val)
    except OSError:
        return {}
    return values
