"""Tab bar and drop-target appearance, read from the KWin script settings (Qt-free, so testable).

Values arrive as strings from kwinrc (see kwinrc.py). A key that is missing means "default":
KConfig does not write a value equal to its default.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, fields

_HEX = re.compile(r"^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")


def _int(values, key, default, lo, hi):
    try:
        n = int(str(values.get(key, default)).strip())
    except ValueError:
        n = default
    return max(lo, min(hi, n))


def _bool(values, key, default):
    v = values.get(key)
    if v is None:
        return default
    return str(v).strip().lower() not in ("false", "0", "")


def _colour(values, key):
    """'#rrggbb' (or '#aarrggbb'), or '' meaning "use the theme's colour"."""
    v = str(values.get(key, "")).strip()
    m = _HEX.match(v)
    return "#" + m.group(1).lower() if m else ""


@dataclass(frozen=True)
class Style:
    bar_height: int = 30
    tab_shape: int = 0            # 0 rounded, 1 square
    corner_radius: int = 6
    tab_spacing: int = 0
    max_tab_width: int = 260
    min_tab_width: int = 120      # below this the bar scrolls instead of squeezing the tabs further
    accent_position: int = 0      # 0 top, 1 bottom, 2 none, 3 around (top and sides)
    accent_thickness: int = 2
    font_size: int = 0            # 0 = system font size
    bold_active: bool = False
    text_align: int = 0           # 0 left, 1 centred
    show_icons: bool = True
    show_separators: bool = True
    bar_background: str = ""
    bar_opacity: int = 100        # percent; 0 = fully transparent bar background
    bar_corners: int = 0          # 0 top corners, 1 all four corners, 2 square
    tab_active_background: str = ""
    tab_inactive_background: str = ""
    tab_hover_background: str = ""
    active_text: str = ""
    inactive_text: str = ""
    accent_color: str = ""
    separator_color: str = ""
    tab_overlay_color: str = ""
    tile_overlay_color: str = ""
    overlay_opacity: int = 47     # percent


def parse_style(values: dict) -> Style:
    return Style(
        bar_height=_int(values, "barHeight", 30, 20, 60),
        tab_shape=_int(values, "tabShape", 0, 0, 1),
        corner_radius=_int(values, "cornerRadius", 6, 0, 30),
        tab_spacing=_int(values, "tabSpacing", 0, 0, 12),
        max_tab_width=_int(values, "maxTabWidth", 260, 80, 800),
        min_tab_width=_int(values, "minTabWidth", 120, 60, 400),
        accent_position=_int(values, "accentPosition", 0, 0, 3),
        accent_thickness=_int(values, "accentThickness", 2, 1, 8),
        font_size=_int(values, "fontSize", 0, 0, 32),
        bold_active=_bool(values, "boldActive", False),
        text_align=_int(values, "textAlign", 0, 0, 1),
        show_icons=_bool(values, "showIcons", True),
        show_separators=_bool(values, "showSeparators", True),
        bar_background=_colour(values, "barBackground"),
        bar_opacity=_int(values, "barOpacity", 100, 0, 100),
        bar_corners=_int(values, "barCorners", 0, 0, 2),
        tab_active_background=_colour(values, "tabActiveBackground"),
        tab_inactive_background=_colour(values, "tabInactiveBackground"),
        tab_hover_background=_colour(values, "tabHoverBackground"),
        active_text=_colour(values, "activeText"),
        inactive_text=_colour(values, "inactiveText"),
        accent_color=_colour(values, "accentColor"),
        separator_color=_colour(values, "separatorColor"),
        tab_overlay_color=_colour(values, "tabOverlayColor"),
        tile_overlay_color=_colour(values, "tileOverlayColor"),
        overlay_opacity=_int(values, "overlayOpacity", 47, 10, 100),
    )


assert {f.name for f in fields(Style)}  # keep dataclass importable at a glance
