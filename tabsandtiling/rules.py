"""Auto tab rules: which windows are tabbed together automatically. Pure Python."""
from __future__ import annotations


def to_list(text) -> list:
    """'a, B ,,c' -> ['a', 'b', 'c'] (comma separated, trimmed, lower case, no empties)."""
    return [p.strip().lower() for p in str(text or "").split(",") if p.strip()]


def matches(classes: list, titles: list, rclass: str, caption: str) -> bool:
    """True if the class is in `classes` or the caption contains any of `titles` (case-insensitive)."""
    rc = str(rclass or "").lower()
    cap = str(caption or "").lower()
    if rc and rc in classes:
        return True
    return any(t in cap for t in titles)


class Rules:
    def __init__(self, auto_class=(), auto_title=(), skip_class=(), skip_title=()) -> None:
        self.auto_class = list(auto_class)
        self.auto_title = list(auto_title)
        self.skip_class = list(skip_class)
        self.skip_title = list(skip_title)

    @classmethod
    def from_values(cls, values: dict) -> "Rules":
        return cls(to_list(values.get("autoTabClass")), to_list(values.get("autoTabTitle")),
                   to_list(values.get("noAutoTabClass")), to_list(values.get("noAutoTabTitle")))

    @property
    def active(self) -> bool:
        return bool(self.auto_class or self.auto_title)

    def wants_tab(self, rclass: str, caption: str) -> bool:
        """The window matches Auto Tab and does not match Do Not Auto Tab."""
        return (self.active
                and matches(self.auto_class, self.auto_title, rclass, caption)
                and not matches(self.skip_class, self.skip_title, rclass, caption))

    def matches_skip(self, rclass: str, caption: str) -> bool:
        return matches(self.skip_class, self.skip_title, rclass, caption)

    def __eq__(self, other) -> bool:
        return isinstance(other, Rules) and vars(self) == vars(other)
