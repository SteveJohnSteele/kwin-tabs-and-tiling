"""Qt side: tab bar windows, drop-indicator overlay, D-Bus service, tray icon.

On Wayland a client cannot position its own top-level windows. The bars and the
overlay are therefore ordinary frameless Qt windows that the KWin bridge script
finds (by title) and places. The app only decides what they show.
"""
from __future__ import annotations

import json
import os
import signal
import sys
import traceback

from PySide6.QtCore import ClassInfo, QObject, QPointF, QRectF, Qt, QTimer, Slot
from PySide6.QtDBus import QDBusConnection, QDBusInterface
from PySide6.QtGui import QColor, QFont, QFontMetrics, QGuiApplication, QIcon, QPainter, QPainterPath, QPen, QPolygonF
from PySide6.QtWidgets import QApplication, QMenu, QSystemTrayIcon, QWidget

from . import APP_NAME, __version__
from .controller import Controller
from .kwinrc import kwinrc_path, read_settings
from .settings import Settings
from .style import Style, parse_style
from .themecolours import theme_colour

SERVICE = "org.tabsandtiling.App"
IFACE = "org.tabsandtiling.App"
DETACH_PAD = 14  # how far outside the bar the pointer must go to release a tab
MOVE_SLOP = 4
MARKER_W = 24      # width of the "…" cell shown where tabs are hidden
WHEEL_STEP = 60    # pixels scrolled per wheel notch


class BarWindow(QWidget):
    """One tab bar per group. Title `tabsandtiling-bar:<gid>` is how the script finds it."""

    def __init__(self, gid: int, ctrl: Controller) -> None:
        super().__init__(None, Qt.Window | Qt.FramelessWindowHint | Qt.WindowDoesNotAcceptFocus)
        self.gid, self.ctrl = gid, ctrl
        self.setAttribute(Qt.WA_TranslucentBackground)      # needed for a transparent bar and for rounded corners
        self.setWindowTitle(f"tabsandtiling-bar:{gid}")
        self.look = Style()
        self.setFixedHeight(self.look.bar_height)
        self.resize(480, self.look.bar_height)
        self.setMouseTracking(True)
        self.tabs: list[tuple[str, str, str]] = []  # (window id, caption, resource class)
        self.active: str | None = None
        self.hover = -1
        self._press: str | None = None
        self._moved = False
        self._detached = False
        self._press_x = 0.0
        self._cur_x = 0.0
        self.scroll = 0.0             # how far the tabs are scrolled (only when they do not fit)
        self._seen: tuple = ()        # (active, ids): scroll to the active tab only when this changes
        self.ghost = False            # a bar whose group is gone but which still holds the mouse grab: draws nothing
        self.on_closed = None         # set by QtUI: called when the system closes this window

    def set_style(self, style: Style) -> None:
        self.look = style
        self.setFixedHeight(style.bar_height)
        self.resize(self.width(), style.bar_height)
        self.update()

    def set_tabs(self, tabs, active) -> None:
        self.tabs, self.active = list(tabs), active
        seen = (active, tuple(t[0] for t in self.tabs))
        if seen != self._seen:               # the active tab or the tab list changed: keep the active tab in view
            self._seen = seen
            self._show_active()
        self._clamp()
        self.update()

    # ---- geometry helpers ------------------------------------------------
    def _geom(self):
        """(tab width, left margin, viewport width, overflowing?, furthest scroll).

        Tabs share the bar until each would be narrower than the minimum width; then they keep that
        width and the bar scrolls, with a narrow cell at each end that shows "…" where tabs are hidden."""
        n = max(1, len(self.tabs))
        st = self.look
        natural = min(st.max_tab_width, self.width() / n)
        low = min(st.min_tab_width, st.max_tab_width)
        if natural >= low:
            return natural, 0.0, float(self.width()), False, 0.0
        vw = max(1.0, self.width() - 2 * MARKER_W)
        return float(low), float(MARKER_W), vw, True, max(0.0, n * low - vw)

    def _tab_w(self) -> float:
        return self._geom()[0]

    def _clamp(self) -> None:
        _tw, _m, _vw, over, maxs = self._geom()
        self.scroll = max(0.0, min(maxs, self.scroll)) if over else 0.0

    def _show_active(self) -> None:
        tw, _m, vw, over, _maxs = self._geom()
        if not over:
            self.scroll = 0.0
            return
        for i, t in enumerate(self.tabs):
            if t[0] == self.active:
                if i * tw < self.scroll:
                    self.scroll = i * tw
                elif (i + 1) * tw > self.scroll + vw:
                    self.scroll = (i + 1) * tw - vw
                return

    def _index_at(self, x: float) -> int:
        if not self.tabs:
            return -1
        tw, m, vw, over, _maxs = self._geom()
        if over and not (m <= x <= m + vw):
            return -1                          # over a "…" cell
        i = int((x - m + self.scroll) // tw)   # spacing is drawn inside each slot, so slots tile the bar
        return i if 0 <= i < len(self.tabs) else -1

    def wheelEvent(self, e) -> None:
        _tw, _m, _vw, over, _maxs = self._geom()
        if not over:
            e.ignore()
            return
        d = e.angleDelta()
        step = d.y() if d.y() else d.x()
        self.scroll -= step / 120.0 * WHEEL_STEP
        self._clamp()
        self.hover = self._index_at(e.position().x())
        self.update()
        e.accept()

    def resizeEvent(self, e) -> None:
        super().resizeEvent(e)
        self._show_active()
        self._clamp()

    # ---- painting -----------------------------------------------------------
    def paintEvent(self, _event) -> None:
        if self.ghost:
            return
        st = self.look
        h = st.bar_height
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        pal = self.palette()

        def col(hexv, fallback):
            return QColor(hexv) if hexv else fallback

        win = pal.window().color()
        bg = col(st.bar_background, theme_colour("barBackground", pal))
        bg.setAlphaF(bg.alphaF() * st.bar_opacity / 100)
        if bg.alpha() > 0:
            p.setPen(Qt.NoPen)
            p.setBrush(bg)
            p.drawPath(self._bar_path(QRectF(self.rect()), st))
        font = QFont(self.font())
        if st.font_size:
            font.setPointSize(st.font_size)
        tw, margin, vw, over, maxs = self._geom()
        # The tab being dragged is painted last, so it is on top of every other tab, icon and text.
        order = [i for i, t in enumerate(self.tabs) if not (self._press == t[0] and self._moved)]
        order += [i for i, t in enumerate(self.tabs) if self._press == t[0] and self._moved]
        for i in order:
            wid, caption, rclass = self.tabs[i]
            slot = QRectF(margin + i * tw - self.scroll, 0, tw, h)
            is_active = wid == self.active
            dragging = self._press == wid and self._moved
            if dragging:
                slot.moveLeft(max(margin, min(self.width() - margin - tw, self._cur_x - tw / 2)))
            r = slot.adjusted(st.tab_spacing / 2, 0, -st.tab_spacing / 2, 0)
            if over and not dragging:
                p.setClipRect(QRectF(margin, 0, vw, h))      # scrolled tabs never draw over the "…" cells
            else:
                p.setClipping(False)
            if slot.right() < margin - 1 or slot.left() > margin + vw + 1:
                if not dragging:
                    continue
            if dragging:
                fill = col(st.tab_active_background, win)      # opaque, so nothing shows through it
                fill.setAlpha(255)
            elif is_active:
                fill = col(st.tab_active_background, win)
            elif i == self.hover:
                fill = col(st.tab_hover_background, theme_colour("tabHoverBackground", pal))
            else:
                fill = col(st.tab_inactive_background, theme_colour("tabInactiveBackground", pal))   # a real colour, clearly apart from the bar
            if fill.alpha() > 0:
                p.setPen(Qt.NoPen)
                p.setBrush(fill)
                p.drawPath(self._shape(r, st))
            accent = col(st.accent_color, pal.highlight().color())
            if is_active and st.accent_position != 2:
                p.save()
                p.setClipPath(self._shape(r, st))        # the accent follows the tab's rounded corners
                if st.accent_position == 3:              # around: along the top and both sides
                    p.setBrush(Qt.NoBrush)
                    p.setPen(QPen(accent, st.accent_thickness * 2, Qt.SolidLine, Qt.FlatCap, Qt.RoundJoin))
                    p.drawPath(self._outline(r, st))
                else:
                    y = 0 if st.accent_position == 0 else h - st.accent_thickness
                    p.fillRect(QRectF(r.x(), y, r.width(), st.accent_thickness), accent)
                p.restore()
            font.setBold(is_active and st.bold_active)
            p.setFont(font)
            fm = QFontMetrics(font)
            inset = 8
            x = r.x() + inset
            avail = r.width() - 2 * inset
            if st.show_icons:
                icon = QIcon.fromTheme(rclass) if rclass else QIcon()
                if icon.isNull() and rclass:
                    icon = QIcon.fromTheme(rclass.split(".")[-1].lower())
                if not icon.isNull():
                    icon.paint(p, int(x), (h - 16) // 2, 16, 16)
                    x += 22
                    avail -= 22
            text = fm.elidedText(caption or "(untitled)", Qt.ElideRight, max(0, int(avail)))
            if st.text_align == 1:
                x += max(0, (avail - fm.horizontalAdvance(text)) / 2)
            p.setPen(col(st.active_text, pal.windowText().color()) if is_active
                     else col(st.inactive_text, pal.placeholderText().color()))
            p.drawText(QPointF(x, (h + fm.ascent() - fm.descent()) / 2), text)
            if dragging:                            # lifted tab: outline, follows the pointer
                p.setBrush(Qt.NoBrush)
                p.setPen(QPen(accent, 2))
                p.drawPath(self._shape(r.adjusted(1, 1, -1, -1), st))
            if st.show_separators and i < len(self.tabs) - 1:
                p.setPen(QPen(col(st.separator_color, pal.mid().color())))
                p.drawLine(int(slot.right()), 6, int(slot.right()), h - 6)
        if over:                                  # "…" where tabs are hidden: same look as an inactive tab
            p.setClipping(False)
            font.setBold(False)
            p.setFont(font)
            fm = QFontMetrics(font)
            for hidden, x0 in ((self.scroll > 0.5, 0.0), (self.scroll < maxs - 0.5, self.width() - MARKER_W)):
                if not hidden:
                    continue
                cell = QRectF(x0 + 2, 0, MARKER_W - 4, h)
                fill = col(st.tab_inactive_background, theme_colour("tabInactiveBackground", pal))
                if fill.alpha() > 0:
                    p.setPen(Qt.NoPen)
                    p.setBrush(fill)
                    p.drawPath(self._shape(cell, st))
                p.setPen(col(st.inactive_text, pal.placeholderText().color()))
                dots = "…"
                p.drawText(QPointF(cell.x() + (cell.width() - fm.horizontalAdvance(dots)) / 2,
                                   (h + fm.ascent() - fm.descent()) / 2), dots)

    @staticmethod
    def _bar_path(r: QRectF, st: Style) -> QPainterPath:
        """The bar background: square, rounded on top (like the tabs) or rounded on all four corners."""
        path = QPainterPath()
        rad = float(min(st.corner_radius, r.height() / 2, r.width() / 2))
        if st.bar_corners == 2 or rad <= 0:
            path.addRect(r)
        elif st.bar_corners == 1:
            path.addRoundedRect(r, rad, rad)
        else:
            d = rad * 2
            path.moveTo(r.left(), r.bottom())
            path.lineTo(r.left(), r.top() + rad)
            path.arcTo(r.left(), r.top(), d, d, 180, -90)
            path.lineTo(r.right() - rad, r.top())
            path.arcTo(r.right() - d, r.top(), d, d, 90, -90)
            path.lineTo(r.right(), r.bottom())
            path.closeSubpath()
        return path

    @staticmethod
    def _outline(r: QRectF, st: Style) -> QPainterPath:
        """Open path up the left side, over the top and down the right side (no bottom edge)."""
        path = QPainterPath()
        if st.tab_shape == 1:
            path.moveTo(r.left(), r.bottom())
            path.lineTo(r.left(), r.top())
            path.lineTo(r.right(), r.top())
            path.lineTo(r.right(), r.bottom())
        else:
            rad = float(min(st.corner_radius, r.height(), r.width() / 2))
            d = rad * 2
            path.moveTo(r.left(), r.bottom())
            path.lineTo(r.left(), r.top() + rad)
            path.arcTo(r.left(), r.top(), d, d, 180, -90)
            path.lineTo(r.right() - rad, r.top())
            path.arcTo(r.right() - d, r.top(), d, d, 90, -90)
            path.lineTo(r.right(), r.bottom())
        return path

    @staticmethod
    def _shape(r: QRectF, st: Style) -> QPainterPath:
        path = QPainterPath()
        if st.tab_shape == 1:                       # square
            path.addRect(r)
        else:                                       # rounded top corners
            rad = float(min(st.corner_radius, r.height(), r.width() / 2))
            d = rad * 2
            path.moveTo(r.left(), r.bottom())
            path.lineTo(r.left(), r.top() + rad)
            path.arcTo(r.left(), r.top(), d, d, 180, -90)
            path.lineTo(r.right() - rad, r.top())
            path.arcTo(r.right() - d, r.top(), d, d, 90, -90)
            path.lineTo(r.right(), r.bottom())
            path.closeSubpath()
        return path

    # ---- mouse: click = switch, drag inside = reorder, drag out = release --------
    def mousePressEvent(self, e) -> None:
        if e.button() != Qt.LeftButton:
            return
        i = self._index_at(e.position().x())
        if i >= 0:
            self._press = self.tabs[i][0]
            self._moved = self._detached = False
            self._press_x = e.position().x()

    def mouseMoveEvent(self, e) -> None:
        pos = e.position()
        if self._press is None:
            h = self._index_at(pos.x())
            if h != self.hover:
                self.hover = h
                self.update()
            return
        if self._detached:
            return  # the script is moving the window now; we only wait for the release
        outside = (
            pos.y() < -DETACH_PAD or pos.y() > self.look.bar_height + DETACH_PAD
            or pos.x() < -DETACH_PAD or pos.x() > self.width() + DETACH_PAD
        )
        if outside:
            self._detached = True
            self.ctrl.ui_detach(self._press, self.gid)
            return
        self._cur_x = pos.x()
        if abs(pos.x() - self._press_x) > MOVE_SLOP:
            self._moved = True
            self.update()
            i = self._index_at(pos.x())
            self.ctrl.ui_reorder(self._press, i if i >= 0 else len(self.tabs) - 1)

    def mouseReleaseEvent(self, e) -> None:
        if e.button() != Qt.LeftButton or self._press is None:
            return
        wid, detached, moved = self._press, self._detached, self._moved
        self._press = None
        self.update()
        self._detached = self._moved = False
        if detached:
            self.ctrl.ui_tab_released()
        elif not moved:
            self.ctrl.ui_activate(wid)

    def leaveEvent(self, _e) -> None:
        self.hover = -1
        self.update()

    def closeEvent(self, e) -> None:
        # The system asks windows to close at logout and shutdown, so a bar must never refuse
        # (a refusing bar once stopped logout). If the group is still alive the bar comes back.
        e.accept()
        if self.on_closed:
            self.on_closed(self.gid)


class OverlayWindow(QWidget):
    """One of the two drop targets: "tab" (group as a tab) or "tile" (place in the layout).

    The script sizes and places it over the target; idle it is 1x1. It paints only while
    the script says it is on offer: `hot` when the pointer is in that zone, `dim` otherwise.
    """

    LOOK = {  # kind -> (label, default colour)
        "tab": ("Tab", QColor(240, 160, 48)),
        "tile": ("Tile", QColor(61, 174, 233)),
    }

    def __init__(self, kind: str) -> None:
        super().__init__(None, Qt.Window | Qt.FramelessWindowHint | Qt.WindowDoesNotAcceptFocus
                         | Qt.WindowTransparentForInput)
        self.kind = kind
        self.state: str | None = None   # None = nothing to paint, whatever the size
        self.look = Style()
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setWindowTitle(f"tabsandtiling-overlay:{kind}")
        self.resize(1, 1)

    def set_style(self, style: Style) -> None:
        self.look = style
        self.update()

    def set_state(self, state: str | None) -> None:
        self.state = state
        self.update()

    def paintEvent(self, _e) -> None:
        if self.state is None:
            return
        label, colour = self.LOOK[self.kind]
        custom = self.look.tab_overlay_color if self.kind == "tab" else self.look.tile_overlay_color
        if custom:
            colour = QColor(custom)
        alpha = int(255 * self.look.overlay_opacity / 100)
        hot = self.state == "hot"
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        fill, edge = QColor(colour), QColor(colour)
        fill.setAlpha(alpha if hot else alpha // 3)
        edge.setAlpha(255 if hot else 120)
        p.setPen(QPen(edge, 4 if hot else 2))
        p.setBrush(fill)
        p.drawRoundedRect(QRectF(self.rect()).adjusted(3, 3, -3, -3), 8, 8)
        f = p.font()
        f.setPointSize(f.pointSize() + (4 if hot else 1))
        f.setBold(True)
        p.setFont(f)
        p.setPen(QColor(255, 255, 255, 255 if hot else 170))
        p.drawText(self.rect(), Qt.AlignCenter, label)


class QtUI:
    def __init__(self) -> None:
        self.ctrl: Controller | None = None
        self.bars: dict[int, BarWindow] = {}
        self.pinned: int | None = None
        self.closing = False          # set once we are quitting: bars must not come back
        self._sig = None
        self.look = Style()
        self.overlays = {k: OverlayWindow(k) for k in ("tab", "tile")}
        for o in self.overlays.values():
            o.show()

    def recreate_overlays(self) -> None:
        """The script could not find a drop-target window: close the old ones and make new ones."""
        for o in self.overlays.values():
            o.hide()
            o.deleteLater()
        self.overlays = {k: OverlayWindow(k) for k in ("tab", "tile")}
        for o in self.overlays.values():
            o.set_style(self.look)
            o.show()

    def sync(self, model) -> None:
        sig = tuple(
            (g.gid, g.active, tuple((m, model.windows[m].caption if m in model.windows else "") for m in g.members))
            for g in model.groups.values()
        )
        if sig == self._sig:
            return
        self._sig = sig
        for gid, g in model.groups.items():
            bar = self.bars.get(gid)
            if bar is None:
                bar = self.bars[gid] = BarWindow(gid, self.ctrl)
                bar.on_closed = self._bar_closed
                bar.set_style(self.look)
                bar.show()
            tabs = []
            for m in g.members:
                w = model.windows.get(m)
                tabs.append((m, w.caption if w else "", w.rclass if w else ""))
            bar.ghost = False
            bar.set_tabs(tabs, g.active)
        for gid in list(self.bars):
            if gid in model.groups:
                continue
            if gid == self.pinned:                    # keeps the mouse grab, but the dragged tab is gone: show nothing
                self.bars[gid].ghost = True
                self.bars[gid].set_tabs([], None)
                continue
            bar = self.bars.pop(gid)
            bar.hide()
            bar.deleteLater()

    def apply_style(self, style: Style) -> None:
        if style == self.look:
            return
        self.look = style
        for bar in self.bars.values():
            bar.set_style(style)
        for o in self.overlays.values():
            o.set_style(style)

    def _bar_closed(self, gid: int) -> None:
        """The system closed a bar (Alt+F4, or logout). If its group lives on, draw it again shortly."""
        self.bars.pop(gid, None)
        if self.closing:
            return
        self._sig = None
        QTimer.singleShot(2000, lambda: self.ctrl and not self.closing and self.ctrl.ui_resync())

    def pin(self, gid: int) -> None:
        self.pinned = gid

    def unpin(self) -> None:
        self.pinned = None
        self._sig = None  # force the next sync to drop the orphaned bar

    def set_overlay(self, zone, tab, tile) -> None:
        print(f"overlay: zone={zone} tab={tab} tile={tile} "
              f"sizes tab={self.overlays['tab'].width()}x{self.overlays['tab'].height()} "
              f"tile={self.overlays['tile'].width()}x{self.overlays['tile'].height()}", file=sys.stderr, flush=True)
        """`zone` is the one the pointer is in; `tab`/`tile` say which targets are on offer."""
        self.overlays["tab"].set_state(None if not tab else ("hot" if zone == "tab" else "dim"))
        self.overlays["tile"].set_state(None if not tile else ("hot" if zone == "tile" else "dim"))


@ClassInfo({"D-Bus Interface": IFACE})
class Bridge(QObject):
    """What the KWin script talks to: one method, JSON in, JSON list of commands out."""

    def __init__(self, ctrl: Controller, show_settings=None) -> None:
        super().__init__()
        self.ctrl = ctrl
        self.show_settings = show_settings

    @Slot(str, result=str)
    def Event(self, payload: str) -> str:
        try:
            return json.dumps(self.ctrl.handle_event(json.loads(payload)))
        except Exception:
            traceback.print_exc()
            return "[]"

    @Slot()
    def DissolveAll(self) -> None:
        self.ctrl.ui_dissolve_all()

    @Slot()
    def ShowSettings(self) -> None:
        if self.show_settings:
            self.show_settings()


def _app_icon() -> QIcon:
    here = os.path.dirname(os.path.abspath(__file__))
    for p in (os.path.join(here, "..", "icons", "tabs-and-tiling.svg"),
              os.path.expanduser("~/.local/share/icons/hicolor/scalable/apps/tabs-and-tiling.svg")):
        if os.path.exists(p):
            return QIcon(p)
    return QIcon.fromTheme("tabs-and-tiling", QIcon.fromTheme("view-group", QIcon.fromTheme("window")))


def main() -> int:
    if "--version" in sys.argv:
        print(f"{APP_NAME} {__version__}")
        return 0
    want_settings = "--settings" in sys.argv
    app = QApplication(sys.argv[:1])
    QGuiApplication.setDesktopFileName("tabs-and-tiling")  # becomes the Wayland app_id
    app.setApplicationName("tabs-and-tiling")
    app.setApplicationVersion(__version__)
    app.setQuitOnLastWindowClosed(False)

    bus = QDBusConnection.sessionBus()
    if not bus.registerService(SERVICE):
        if want_settings:   # already running: ask it to open its settings window
            QDBusInterface(SERVICE, "/App", "", bus).call("ShowSettings")
            return 0
        print(f"{APP_NAME} is already running", file=sys.stderr)
        return 1

    from .about import show_about
    from .settings_window import SettingsWindow

    settings = Settings()
    settings.load(migrate_from=read_settings(kwinrc_path()))
    icon = _app_icon()
    ui = QtUI()
    ctrl = Controller(ui)
    ui.ctrl = ctrl
    win = SettingsWindow(settings, icon)

    def push() -> None:
        values = settings.as_strings()
        ui.apply_style(parse_style(values))
        ctrl.ui_config(values)

    win.applied.connect(push)
    push()
    bridge = Bridge(ctrl, win.present)
    bus.registerObject("/App", bridge, QDBusConnection.RegisterOption.ExportAllSlots)

    quitting: list = []

    def quit_now(*_a) -> None:
        # Hand every hidden window back first (the script gets the command on its next poll, 50 ms),
        # otherwise tabs stay minimised and the next start finds a mess.
        if quitting:
            return
        quitting.append(1)
        ui.closing = True
        ctrl.ui_dissolve_all()
        QTimer.singleShot(700, app.quit)
        QTimer.singleShot(2000, lambda: os._exit(0))    # never hang on the way out

    app.commitDataRequest.connect(lambda *_: setattr(ui, "closing", True))

    tray = None
    if QSystemTrayIcon.isSystemTrayAvailable():
        tray = QSystemTrayIcon(icon, app)
        menu = QMenu()
        menu.addAction("Settings…", win.present)
        menu.addSeparator()
        menu.addAction("Dissolve all groups", ctrl.ui_dissolve_all)
        menu.addSeparator()
        menu.addAction("About…", lambda: show_about(None, icon))
        menu.addAction("Quit", quit_now)
        tray.setContextMenu(menu)
        tray.setToolTip(APP_NAME)
        tray.activated.connect(lambda r: win.present() if r == QSystemTrayIcon.ActivationReason.Trigger else None)
        tray.show()

    if want_settings:
        QTimer.singleShot(0, win.present)

    signal.signal(signal.SIGINT, quit_now)
    signal.signal(signal.SIGTERM, quit_now)
    keepalive = QTimer()  # lets Python run its signal handlers
    keepalive.start(300)
    keepalive.timeout.connect(lambda: None)

    # On exit the bars vanish with the process; the KWin script notices the silence
    # and releases every group (un-minimizing the hidden windows).
    return app.exec()
