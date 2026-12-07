"""The app's own settings, kept in ~/.config/tabs-and-tiling/settings.json. Qt free, so testable.

The app is the one place settings live. It passes them to the KWin script over the existing
D-Bus link (`as_strings`), exactly as it used to pass the values it read from kwinrc, so the
script and the tab bar style code need no change to read them.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile

from . import spec

_HEX = re.compile(r"^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")


def settings_path() -> str:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base, "tabs-and-tiling", "settings.json")


def legacy_settings_path() -> str:
    """Where versions before 0.7.0 kept the file."""
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(os.path.expanduser("~"), ".config")
    return os.path.join(base, "kwin-tabgroups", "settings.json")


def _bring_over_legacy(path: str) -> None:
    """First start after the rename: copy the old settings file across once."""
    old = legacy_settings_path()
    if os.path.exists(path) or not os.path.exists(old):
        return
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        shutil.copyfile(old, path)
    except OSError:
        pass


def _to_bool(v, default: bool) -> bool:
    if isinstance(v, bool):
        return v
    if v is None:
        return default
    return str(v).strip().lower() not in ("false", "0", "")


def _to_int(v, default: int, lo: int, hi: int) -> int:
    try:
        n = int(str(v).strip())
    except (TypeError, ValueError):
        n = default
    return max(lo, min(hi, n))


def _to_colour(v) -> str:
    m = _HEX.match(str(v or "").strip())
    return "#" + m.group(1).lower() if m else ""


def clean(key: str, value):
    """Return `value` as the right type for `key`, clamped to its allowed range."""
    kind, _label, default, extra = spec.by_key()[key]
    if kind == "check":
        return _to_bool(value, default)
    if kind == "int":
        return _to_int(value, default, extra[0], extra[1])
    if kind == "combo":
        return _to_int(value, default, 0, len(extra) - 1)
    if kind == "colour":
        return _to_colour(value)
    return str(value if value is not None else default).strip()


class Settings:
    def __init__(self, path: str | None = None) -> None:
        if path is None:
            path = settings_path()
            _bring_over_legacy(path)
        self.path = path
        self.values: dict = spec.defaults()
        self.existed = False

    # ---- reading and writing ---------------------------------------------------
    def load(self, migrate_from: dict | None = None) -> None:
        """Read the file. If there is none and `migrate_from` is given (the old kwinrc values),
        start from those so an upgrade keeps the user's look."""
        self.values = spec.defaults()
        try:
            with open(self.path, encoding="utf-8") as f:
                stored = json.load(f)
            self.existed = True
        except (OSError, ValueError):
            stored = migrate_from or {}
            self.existed = False
        if isinstance(stored, dict):
            for key in self.values:
                if key in stored:
                    self.values[key] = clean(key, stored[key])

    def save(self) -> None:
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(self.path), prefix=".settings-", suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(self.values, f, indent=2, sort_keys=True)
                f.write("\n")
            os.replace(tmp, self.path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        self.existed = True

    # ---- changing -----------------------------------------------------------------
    def set(self, key: str, value) -> bool:
        """Change one setting. True if it changed. Unknown keys are ignored."""
        if key not in self.values:
            return False
        v = clean(key, value)
        if self.values[key] == v:
            return False
        self.values[key] = v
        return True

    def update(self, changes: dict) -> bool:
        changed = False
        for key, value in changes.items():
            changed = self.set(key, value) or changed
        return changed

    def reset(self) -> bool:
        d = spec.defaults()
        changed = d != self.values
        self.values = d
        return changed

    # ---- handing the values on --------------------------------------------------------
    def as_strings(self) -> dict:
        """Every setting as a string ("true"/"false", "8", "krunner,..."), the form the KWin
        script and parse_style already understand."""
        out = {}
        for key, v in self.values.items():
            out[key] = ("true" if v else "false") if isinstance(v, bool) else str(v)
        return out
