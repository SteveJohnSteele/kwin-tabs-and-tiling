"""The colours used when a colour setting is left empty ("follow the theme").

One place, so the tab bar and the settings window's swatches always agree.
"""
from __future__ import annotations

from PySide6.QtGui import QColor, QPalette


def theme_colour(key: str, pal: QPalette) -> QColor | None:
    """The colour the bar really uses for setting `key` with the given palette (None: no theme colour)."""
    win = pal.window().color()
    dark = win.lightness() < 128
    table = {
        "barBackground": win.darker(140) if dark else win.darker(125),
        "tabActiveBackground": win,
        "tabInactiveBackground": win.lighter(112) if dark else win.darker(108),
        "tabHoverBackground": win.lighter(125) if dark else win.darker(103),
        "activeText": pal.windowText().color(),
        "inactiveText": pal.placeholderText().color(),
        "accentColor": pal.highlight().color(),
        "separatorColor": pal.mid().color(),
    }
    return table.get(key)
