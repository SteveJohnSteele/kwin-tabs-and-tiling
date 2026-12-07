import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from tabsandtiling.controller import Controller  # noqa: E402
from tabsandtiling.rules import Rules, to_list  # noqa: E402


def ctrl(auto="qbittorrent", skip="", auto_title="", skip_title=""):
    c = Controller()
    c.need_snapshot = False
    c.ui_config({"autoTabClass": auto, "autoTabTitle": auto_title,
                 "noAutoTabClass": skip, "noAutoTabTitle": skip_title})
    c.outbox.clear()
    return c


def add(c, wid, rclass="qBittorrent", caption="x"):
    return c.handle_event({"t": "added", "id": wid, "rclass": rclass, "caption": caption})


class AutoTabTests(unittest.TestCase):
    def test_to_list(self):
        self.assertEqual(to_list(" A, b ,,C "), ["a", "b", "c"])

    def test_first_window_alone_second_joins(self):
        c = ctrl()
        self.assertEqual(add(c, "A"), [])
        cmds = add(c, "B")
        self.assertEqual(cmds, [{"c": "group", "gid": 1, "members": ["A", "B"], "active": "B", "rectFrom": "A"}])

    def test_third_joins_existing_group(self):
        c = ctrl()
        add(c, "A"); add(c, "B")
        cmds = add(c, "C")
        self.assertEqual(cmds[0]["members"], ["A", "B", "C"])
        self.assertEqual(cmds[0]["active"], "C")

    def test_other_application_not_grouped(self):
        c = ctrl()
        add(c, "A")
        self.assertEqual(add(c, "B", rclass="firefox"), [])

    def test_empty_rules_do_nothing(self):
        c = ctrl(auto="")
        add(c, "A")
        self.assertEqual(add(c, "B"), [])

    def test_do_not_auto_tab_wins(self):
        c = ctrl(skip="qbittorrent")
        add(c, "A")
        self.assertEqual(add(c, "B"), [])

    def test_caption_rule_and_caption_exception(self):
        c = ctrl(auto="", auto_title="torrent", skip_title="settings")
        add(c, "A", caption="main")
        self.assertEqual(add(c, "B", caption="Add torrent")[0]["members"], ["A", "B"])
        self.assertEqual(add(c, "C", caption="torrent settings"), [])

    def test_title_arrives_later(self):
        c = ctrl(auto="", auto_title="torrent")
        add(c, "A", caption="main")
        add(c, "B", caption="")
        cmds = c.handle_event({"t": "caption", "id": "B", "caption": "Add torrent"})
        self.assertEqual(cmds[0]["members"], ["A", "B"])

    def test_pulled_out_window_is_not_tabbed_again(self):
        c = ctrl()
        add(c, "A"); add(c, "B")
        c.ui_detach("B", 1)
        c.outbox.clear()
        self.assertEqual(c.handle_event({"t": "caption", "id": "B", "caption": "new title"}), [])

    def test_changing_rules_groups_existing_windows(self):
        c = ctrl(auto="")
        add(c, "A"); add(c, "B")
        c.ui_config({"autoTabClass": "qbittorrent"})
        cmds = c.handle_event({"t": "poll"})
        self.assertTrue(any(x.get("c") == "group" for x in cmds))

    def test_startup_snapshot_groups(self):
        c = ctrl()
        c.need_snapshot = True
        cmds = c.handle_event({"t": "snapshot", "windows": [
            {"id": "A", "rclass": "qBittorrent", "caption": ""}, {"id": "B", "rclass": "qBittorrent", "caption": ""}]})
        self.assertEqual(sorted(cmds[0]["members"]), ["A", "B"])


if __name__ == "__main__":
    unittest.main()
