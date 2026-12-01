#!/usr/bin/env python3
"""Generate kwinscript/contents/config/main.xml and contents/ui/config.ui from one table.

Run after editing SPEC:  python3 tools/gen_config.py
Keys must match main.js (readFileCfg) and tabgroups/style.py.
"""
import os
from xml.sax.saxutils import escape

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "kwinscript", "contents")
IGN_C = "krunner,plasmashell,spectacle,org.kde.polkit-kde-authentication-agent-1"
COLOUR_TIP = "Hex colour such as #3daee9. Leave empty to follow your theme (the example shown is the Breeze Light value)."

# page title -> list of rows. A row is ("check"|"int"|"combo"|"text"|"colour", key, label, default, extra, tooltip)
#   int extra = (min, max, suffix); combo extra = [choices]
SPEC = [
    ("Tiling", [
        ("check", "tilingEnabled", "Tile windows automatically", True, None, ""),
        ("check", "resizeEdges", "Dragging a tile's edge resizes the layout (otherwise it snaps back)", True, None, ""),
        ("check", "insertInActive", "Open new windows next to the active window (otherwise in the shallowest tile)", False, None, ""),
        ("check", "newWindowFirst", "New windows go before (left of / above) the tile they split", False, None, ""),
        ("int", "gap", "Gap between tiles:", 8, (0, 100, " px"), ""),
        ("int", "marginTop", "Margin, top:", 8, (0, 400, " px"), ""),
        ("int", "marginBottom", "Margin, bottom:", 8, (0, 400, " px"), ""),
        ("int", "marginLeft", "Margin, left:", 8, (0, 400, " px"), ""),
        ("int", "marginRight", "Margin, right:", 8, (0, 400, " px"), ""),
    ]),
    ("Ignore", [
        ("text", "ignoreClass", "Ignore Window Classes:", IGN_C, None,
         "Application classes (resource class or name), comma separated, not case sensitive. Example: krunner,spectacle"),
        ("text", "ignoreTitle", "Ignore Window Captions:", "", None,
         "Part of a window title, comma separated, not case sensitive. Example: Picture-in-Picture,Preferences"),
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


def xml_main():
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<kcfg xmlns="http://www.kde.org/standards/kcfg/1.0"',
           '      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
           '      xsi:schemaLocation="http://www.kde.org/standards/kcfg/1.0 http://www.kde.org/standards/kcfg/1.0/kcfg.xsd">',
           '  <kcfgfile name=""/>', '  <group name="">']
    for _page, rows in SPEC:
        for kind, key, label, default, extra, _tip in rows:
            typ = {"check": "Bool", "int": "Int", "combo": "Int", "text": "String", "colour": "String"}[kind]
            d = ("true" if default else "false") if kind == "check" else str(default)
            out.append(f'    <entry name="{key}" type="{typ}">')
            out.append(f"      <label>{escape(label.rstrip(':'))}</label>")
            out.append(f"      <default>{escape(d)}</default>")
            if kind == "int":
                out.append(f"      <min>{extra[0]}</min>")
                out.append(f"      <max>{extra[1]}</max>")
            if kind == "combo":
                out.append("      <min>0</min>")
                out.append(f"      <max>{len(extra) - 1}</max>")
            out.append("    </entry>")
    out += ["  </group>", "</kcfg>", ""]
    return "\n".join(out)


def prop(name, inner):
    return f'<property name="{name}">{inner}</property>'


def widget_xml(kind, key, label, extra, tip):
    ph = extra if kind == "colour" and extra else "theme colour"
    tipx = prop("toolTip", f"<string>{escape(tip)}</string>") if tip else ""
    if kind == "check":
        return (f'<widget class="QCheckBox" name="kcfg_{key}">'
                + prop("text", f"<string>{escape(label)}</string>") + tipx + "</widget>")
    if kind == "int":
        lo, hi, suf = extra
        return (f'<widget class="QSpinBox" name="kcfg_{key}">'
                + prop("suffix", f"<string>{escape(suf)}</string>")
                + prop("minimum", f"<number>{lo}</number>") + prop("maximum", f"<number>{hi}</number>") + tipx + "</widget>")
    if kind == "combo":
        items = "".join(f"<item><property name=\"text\"><string>{escape(c)}</string></property></item>" for c in extra)
        return (f'<widget class="QComboBox" name="kcfg_{key}">'
                + prop("kcfg_property", "<string>currentIndex</string>") + tipx + items + "</widget>")
    placeholder = prop("placeholderText", f"<string>{escape(ph)}</string>") if kind == "colour" else ""
    return f'<widget class="QLineEdit" name="kcfg_{key}">' + placeholder + tipx + "</widget>"


def ui_file():
    pages = []
    for n, (title, rows) in enumerate(SPEC):
        items = []
        checks = [r for r in rows if r[0] == "check"]
        forms = [r for r in rows if r[0] != "check"]
        for kind, key, label, _d, extra, tip in checks:
            items.append("<item>" + widget_xml(kind, key, label, extra, tip) + "</item>")
        if forms:
            f = []
            for row, (kind, key, label, _d, extra, tip) in enumerate(forms):
                f.append(f'<item row="{row}" column="0"><widget class="QLabel" name="label_{key}">'
                         + prop("text", f"<string>{escape(label)}</string>") + "</widget></item>")
                f.append(f'<item row="{row}" column="1">' + widget_xml(kind, key, label, extra, tip) + "</item>")
            items.append(f'<item><layout class="QFormLayout" name="form_{n}">' + "".join(f) + "</layout></item>")
        if title == "Ignore":
            items.append('<item><widget class="QLabel" name="note">'
                         + prop("text", "<string>Changes are picked up within a couple of seconds while the app is running. "
                                        "If they are not, switch the script off and on again.</string>")
                         + prop("wordWrap", "<bool>true</bool>") + "</widget></item>")
        items.append('<item><spacer name="spacer_%d"><property name="orientation"><enum>Qt::Vertical</enum></property></spacer></item>' % n)
        pages.append(f'<widget class="QWidget" name="page_{n}">'
                     + prop("windowTitle", f"<string>{escape('Ignore rules' if title == 'Ignore' else title)}</string>")
                     + prop("toolTip", f"<string>{escape('Ignore rules' if title == 'Ignore' else title)}</string>")
                     + f'<layout class="QVBoxLayout" name="layout_{n}">' + "".join(items) + "</layout></widget>")
    # QTabWidget takes its tab titles from each page's "title" attribute
    tabs = "".join(p.replace('<widget class="QWidget"', '<widget class="QWidget"', 1)
                   .replace("</widget>", "</widget>") for p in pages)
    # attach <attribute name="title"> to each page
    out = []
    for n, (title, _rows) in enumerate(SPEC):
        t = "Ignore rules" if title == "Ignore" else title
        page = pages[n]
        idx = page.rindex("</widget>")
        out.append(page[:idx] + f'<attribute name="title"><string>{escape(t)}</string></attribute>' + page[idx:])
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<ui version="4.0"><class>TabGroupsConfig</class>'
            '<widget class="QWidget" name="TabGroupsConfig"><layout class="QVBoxLayout" name="root"><item>'
            '<widget class="QTabWidget" name="tabs">' + "".join(out) + "</widget></item></layout></widget></ui>\n")


if __name__ == "__main__":
    with open(os.path.join(ROOT, "config", "main.xml"), "w") as f:
        f.write(xml_main())
    with open(os.path.join(ROOT, "ui", "config.ui"), "w") as f:
        f.write(ui_file())
    print("wrote main.xml and config.ui")
