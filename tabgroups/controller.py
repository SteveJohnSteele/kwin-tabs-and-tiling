"""Glue between the KWin script (events in, commands out), the model and the UI.

Still Qt free. `ui` only needs: sync(model), set_overlay(zone, tab, tile), pin(gid), unpin().
"""
from __future__ import annotations

from .model import Model
from .rules import Rules


class NullUI:
    def sync(self, model): pass
    def set_overlay(self, zone, tab, tile): pass
    def pin(self, gid): pass
    def recreate_overlays(self): pass
    def unpin(self): pass


class Controller:
    def __init__(self, ui=None) -> None:
        self.model = Model()
        self.ui = ui or NullUI()
        self.outbox: list = []        # commands waiting for the script's next call
        self.need_snapshot = True     # ask the script for the window list first
        self.config_values = None     # latest settings read from kwinrc, relayed to the script

    # ---- called by the D-Bus bridge ---------------------------------------
    def handle_event(self, ev: dict) -> list:
        t = ev.get("t")
        m = self.model
        cmds: list = []

        if t == "snapshot":
            m.reset(ev.get("windows", []))
            self.need_snapshot = False
            cmds += m.auto_tab_all()
        elif t == "hello":                  # the script (re)loaded: it has forgotten the settings
            self._queue_config()
        elif t == "added":
            m.add_window(ev["id"], ev.get("caption", ""), ev.get("rclass", ""))
            cmds += m.auto_tab(ev["id"])
        elif t == "removed":
            cmds += m.remove_window(ev["id"])
        elif t == "caption":
            if m.set_caption(ev["id"], ev.get("caption", "")):
                cmds += m.auto_tab(ev["id"])        # a title may start to match an Auto tab rule
        elif t == "activated":              # Alt-Tab / taskbar picked a hidden member
            cmds += m.activate(ev["id"])
        elif t == "target":                 # drop targets are on offer: which, and which one is hot
            self.ui.set_overlay(ev.get("zone"), bool(ev.get("tab")), bool(ev.get("tile")))
        elif t == "needOverlay":            # the script cannot find a drop-target window: make new ones
            self.ui.recreate_overlays()
        elif t == "dragEnd":                # window or tab released
            self.ui.set_overlay(None, False, False)
            cmds += m.drop(ev["id"], ev.get("target"))
        # "poll" needs no work: it only collects the outbox.

        out = self.outbox + cmds
        self.outbox = []
        if self.need_snapshot:
            out = [{"c": "snapshot"}]
        self.ui.sync(m)
        return out

    def _queue_config(self) -> None:
        if self.config_values is not None:
            self.outbox.append({"c": "config", "values": dict(self.config_values)})

    # ---- called by the Qt UI ------------------------------------------------
    def ui_config(self, values: dict) -> None:
        """kwinrc changed (or was read for the first time): pass the settings on."""
        self.config_values = dict(values)
        self._queue_config()
        rules = Rules.from_values(values)
        if rules != self.model.rules:
            self.model.rules = rules
            if not self.need_snapshot:
                self.outbox += self.model.auto_tab_all()
            self.ui.sync(self.model)

    def ui_activate(self, wid: str) -> None:
        self.outbox += self.model.activate(wid)
        self.ui.sync(self.model)

    def ui_reorder(self, wid: str, index: int) -> None:
        if self.model.reorder(wid, index):
            self.ui.sync(self.model)

    def ui_detach(self, wid: str, gid: int) -> None:
        self.ui.pin(gid)  # keep the bar that owns the mouse grab alive until release
        self.outbox += self.model.detach(wid)
        self.ui.sync(self.model)

    def ui_tab_released(self) -> None:
        self.outbox.append({"c": "followStop"})
        self.ui.unpin()
        self.ui.sync(self.model)

    def ui_resync(self) -> None:
        self.ui.sync(self.model)

    def ui_dissolve_all(self) -> None:
        self.outbox += self.model.dissolve_all()
        self.ui.sync(self.model)
