"""Group bookkeeping. Pure Python: no Qt, no D-Bus, so it can be unit tested.

The model decides *who is in which group and which tab is active*.
It never touches geometry: the KWin bridge script owns that (it is the only
thing that can place windows on Wayland) and the app only sends it commands.

Commands returned by the model are plain dicts sent to the KWin script:

  {"c": "group",   "gid", "members": [...], "active", "rect"?: [x, y, w, h]}
  {"c": "ungroup", "gid", "gone": [ids that leave, not repositioned]}
  {"c": "follow",  "id", "mode": "tab", "origin": gid}
"""
from __future__ import annotations

from dataclasses import dataclass

from .rules import Rules

BAR_H = 30  # height of the tab bar strip, in logical pixels


@dataclass
class Win:
    id: str
    caption: str = ""
    rclass: str = ""


@dataclass
class Group:
    gid: int
    members: list
    active: str


class Model:
    def __init__(self) -> None:
        self.windows: dict[str, Win] = {}
        self.groups: dict[int, Group] = {}
        self.member_of: dict[str, int] = {}
        self._next_gid = 1
        self.rules = Rules()
        self.opted_out: set[str] = set()   # windows the user pulled out of a group: never auto-tabbed again

    # ---- window tracking -------------------------------------------------
    def reset(self, windows) -> None:
        self.windows = {
            w["id"]: Win(w["id"], w.get("caption", ""), w.get("rclass", ""))
            for w in windows
        }
        self.groups.clear()
        self.member_of.clear()

    def add_window(self, wid: str, caption: str, rclass: str) -> None:
        self.windows[wid] = Win(wid, caption, rclass)

    def set_caption(self, wid: str, caption: str) -> bool:
        w = self.windows.get(wid)
        if not w or w.caption == caption:
            return False
        w.caption = caption
        return True

    def remove_window(self, wid: str) -> list:
        self.windows.pop(wid, None)
        self.opted_out.discard(wid)
        return self._leave(wid) if wid in self.member_of else []

    # ---- group operations --------------------------------------------------
    def _group_cmd(self, g: Group, rect=None) -> dict:
        cmd = {"c": "group", "gid": g.gid, "members": list(g.members), "active": g.active}
        if rect:
            cmd["rect"] = list(rect)
        return cmd

    def _leave(self, wid: str) -> list:
        gid = self.member_of.pop(wid)
        g = self.groups[gid]
        idx = g.members.index(wid)
        g.members.remove(wid)
        if len(g.members) < 2:  # a group of one is not a group
            for m in g.members:
                self.member_of.pop(m, None)
            del self.groups[gid]
            return [{"c": "ungroup", "gid": gid, "gone": [wid]}]
        if g.active == wid:
            g.active = g.members[min(idx, len(g.members) - 1)]
        return [self._group_cmd(g)]

    def drop(self, wid: str, target: dict | None) -> list:
        """`wid` was released over `target` (a window or a group). Group them."""
        if not target or wid in self.member_of or wid not in self.windows:
            return []
        if target["kind"] == "window":
            tid = target.get("id")
            if tid == wid or tid not in self.windows:
                return []
            if tid in self.member_of:
                target = {"kind": "group", "gid": self.member_of[tid]}
            else:
                gid = self._next_gid
                self._next_gid += 1
                g = Group(gid, [tid, wid], wid)  # dropped window becomes active
                self.groups[gid] = g
                self.member_of[tid] = self.member_of[wid] = gid
                return [self._group_cmd(g, target.get("rect"))]
        g = self.groups.get(target.get("gid"))
        if not g:
            return []
        g.members.append(wid)
        g.active = wid
        self.member_of[wid] = g.gid
        return [self._group_cmd(g)]

    def detach(self, wid: str) -> list:
        """A tab was dragged out of its bar: release it and let it follow the cursor."""
        if wid not in self.member_of:
            return []
        origin = self.member_of[wid]
        self.opted_out.add(wid)
        cmds = self._leave(wid)
        cmds.append({"c": "follow", "id": wid, "mode": "tab", "origin": origin})
        return cmds

    def activate(self, wid: str) -> list:
        gid = self.member_of.get(wid)
        if gid is None:
            return []
        g = self.groups[gid]
        if g.active == wid:
            return []
        g.active = wid
        return [self._group_cmd(g)]

    def reorder(self, wid: str, index: int) -> bool:
        gid = self.member_of.get(wid)
        if gid is None:
            return False
        g = self.groups[gid]
        index = max(0, min(index, len(g.members) - 1))
        if g.members.index(wid) == index:
            return False
        g.members.remove(wid)
        g.members.insert(index, wid)
        return True

    def dissolve_all(self) -> list:
        self.opted_out.update(self.member_of)
        cmds = [{"c": "ungroup", "gid": gid, "gone": []} for gid in self.groups]
        self.groups.clear()
        self.member_of.clear()
        return cmds

    # ---- auto tab ------------------------------------------------------------
    def auto_tab(self, wid: str) -> list:
        """A window opened (or got a new title): if the rules want it tabbed and another window of
        the same application is open, group them. Windows the user pulled out are left alone."""
        w = self.windows.get(wid)
        if not w or wid in self.member_of or wid in self.opted_out:
            return []
        if not self.rules.wants_tab(w.rclass, w.caption):
            return []
        rc = w.rclass.lower()
        same = [o for o in self.windows.values()
                if o.id != wid and o.rclass.lower() == rc and o.id not in self.opted_out
                and not self.rules.matches_skip(o.rclass, o.caption)]
        if not same:
            return []
        for o in same:                                   # prefer joining a group that already exists
            gid = self.member_of.get(o.id)
            if gid is not None:
                g = self.groups[gid]
                g.members.append(wid)
                g.active = wid
                self.member_of[wid] = gid
                return [self._group_cmd(g)]
        partner = same[0]
        gid = self._next_gid
        self._next_gid += 1
        g = Group(gid, [partner.id, wid], wid)
        self.groups[gid] = g
        self.member_of[partner.id] = self.member_of[wid] = gid
        cmd = self._group_cmd(g)
        cmd["rectFrom"] = partner.id                     # the group takes the older window's place
        return [cmd]

    def auto_tab_all(self) -> list:
        cmds: list = []
        for wid in list(self.windows):
            cmds += self.auto_tab(wid)
        return cmds
