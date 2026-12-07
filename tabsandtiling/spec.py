"""The single table that describes every setting: page, kind, key, label, default, extra, tooltip.

The settings window is built from it, the settings store validates against it, and a test checks
that every key here is read by the KWin script (main.js) or by the style code. Qt free.

A row is (kind, key, label, default, extra, tooltip)
  kind: "check" | "int" | "combo" | "text" | "colour" | "heading" (a title only: no key, no value)
  int extra = (min, max, suffix); combo extra = [choices]; colour extra = example colour
"""
from __future__ import annotations

IGN_C = "krunner,plasmashell,spectacle,org.kde.polkit-kde-authentication-agent-1"
COLOUR_TIP = "Hex colour such as #3daee9. Leave empty to follow your theme (the example shown is the Breeze Light value)."

# page title -> list of rows. A row is ("check"|"int"|"combo"|"text"|"colour", key, label, default, extra, tooltip)
#   int extra = (min, max, suffix); combo extra = [choices]
SPEC = [
    ("Tiling", [
        ("check", "tilingEnabled", "Tile windows automatically", True, None, ""),
        ("check", "resizeEdges", "Dragging a tile's edge resizes the layout (otherwise it snaps back on release)", False, None, ""),
        ("check", "insertInActive", "Open new windows next to the active window (otherwise in the shallowest tile)", False, None, ""),
        ("check", "newWindowFirst", "New windows go before (left of / above) the tile they split", False, None, ""),
        ("int", "gap", "Gap between tiles:", 8, (0, 100, " px"), ""),
        ("int", "marginTop", "Margin, top:", 8, (0, 400, " px"), ""),
        ("int", "marginBottom", "Margin, bottom:", 8, (0, 400, " px"), ""),
        ("int", "marginLeft", "Margin, left:", 8, (0, 400, " px"), ""),
        ("int", "marginRight", "Margin, right:", 8, (0, 400, " px"), ""),
    ]),
    ("Rules", [
        ("heading", "", "Do not tile", None, None, "Windows that are left floating."),
        ("text", "ignoreClass", "Window Classes:", IGN_C, None,
         "Application classes (resource class or name), comma separated, not case sensitive. Example: krunner,spectacle"),
        ("text", "ignoreTitle", "Window Captions:", "", None,
         "Part of a window title, comma separated, not case sensitive. Example: Picture-in-Picture,Preferences"),
        ("heading", "", "Auto tab", None, None,
         "A new window that matches joins an open window of the same application as a tab (dialogs too). Empty: off."),
        ("text", "autoTabClass", "Window Classes:", "", None,
         "Application classes, comma separated, not case sensitive. Example: org.qbittorrent.qBittorrent"),
        ("text", "autoTabTitle", "Window Captions:", "", None,
         "Part of a window title, comma separated, not case sensitive."),
        ("heading", "", "Do not auto tab", None, None, "Exceptions to the Auto tab rules above."),
        ("text", "noAutoTabClass", "Window Classes:", "", None, "Application classes, comma separated."),
        ("text", "noAutoTabTitle", "Window Captions:", "", None, "Part of a window title, comma separated."),
    ]),
    ("Dragging", [
        ("int", "dragDelay", "Delay before drop targets appear:", 80, (0, 1000, " ms"),
         "Hover this long over a window before its targets show, so flying over a window offers nothing."),
        ("colour", "tabOverlayColor", "Tab target colour:", "", "#f0a030", COLOUR_TIP),
        ("colour", "tileOverlayColor", "Tile target colour:", "", "#3daee9", COLOUR_TIP),
        ("int", "overlayOpacity", "Target opacity:", 47, (10, 100, " %"), "How solid the highlighted target is."),
    ]),
    ("Tab bar", [
        ("int", "barHeight", "Bar height:", 30, (20, 60, " px"), ""),
        ("combo", "tabShape", "Tab shape:", 0, ["Rounded", "Square"], ""),
        ("combo", "barCorners", "Bar background corners:", 0, ["Top corners", "All four corners", "Square"],
         "Rounded corners use the same radius as the tabs."),
        ("int", "barOpacity", "Bar background opacity:", 100, (0, 100, " %"), "0 makes the bar background fully transparent."),
        ("int", "cornerRadius", "Corner radius (rounded tabs):", 6, (0, 30, " px"), ""),
        ("int", "tabSpacing", "Space between tabs:", 0, (0, 12, " px"), ""),
        ("int", "maxTabWidth", "Widest tab:", 260, (80, 800, " px"), ""),
        ("int", "minTabWidth", "Narrowest tab:", 120, (60, 400, " px"),
         "With many tabs they shrink to this width; after that the bar scrolls (mouse wheel over the bar)."),
        ("combo", "accentPosition", "Active tab accent line:", 0, ["Top", "Bottom", "None", "Around (top and sides)"], ""),
        ("int", "accentThickness", "Accent line thickness:", 2, (1, 8, " px"), ""),
        ("int", "fontSize", "Font size (0 = system):", 0, (0, 32, " pt"), ""),
        ("check", "boldActive", "Active tab in bold", False, None, ""),
        ("combo", "textAlign", "Tab text:", 0, ["Left", "Centred"], ""),
        ("check", "showIcons", "Show application icons", True, None, ""),
        ("check", "showSeparators", "Show separators between tabs", True, None, ""),
    ]),
    ("Colours", [
        ("colour", "barBackground", "Bar background:", "", "#bfc0c0", COLOUR_TIP),
        ("colour", "tabActiveBackground", "Active tab:", "", "#eff0f1", COLOUR_TIP),
        ("colour", "tabInactiveBackground", "Inactive tab:", "", "#dddedf", COLOUR_TIP),
        ("colour", "tabHoverBackground", "Tab under the pointer:", "", "#e8e9ea", COLOUR_TIP),
        ("colour", "activeText", "Active tab text:", "", "#232627", COLOUR_TIP),
        ("colour", "inactiveText", "Inactive tab text:", "", "#7f8081", COLOUR_TIP),
        ("colour", "accentColor", "Accent line:", "", "#3daee9", COLOUR_TIP),
        ("colour", "separatorColor", "Separators:", "", "#bcbdbe", COLOUR_TIP),
    ]),
]


def rows():
    """Every (page, kind, key, label, default, extra, tip) in display order."""
    for page, items in SPEC:
        for kind, key, label, default, extra, tip in items:
            if kind == "heading":
                continue
            yield page, kind, key, label, default, extra, tip


def by_key() -> dict:
    return {key: (kind, label, default, extra) for _p, kind, key, label, default, extra, _t in rows()}


def defaults() -> dict:
    return {key: default for _p, _k, key, _l, default, _e, _t in rows()}
