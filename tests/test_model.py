import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from tabsandtiling.controller import Controller  # noqa: E402
from tabsandtiling.model import Model  # noqa: E402


def wins(*ids):
    return [{"id": i, "caption": f"win {i}", "rclass": "app"} for i in ids]


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.m = Model()
        self.m.reset(wins("A", "B", "C", "D"))

    def test_drop_window_on_window_creates_group_with_dropped_active(self):
        cmds = self.m.drop("A", {"kind": "window", "id": "B", "rect": [10, 20, 800, 600]})
        self.assertEqual(cmds, [{"c": "group", "gid": 1, "members": ["B", "A"], "active": "A", "rect": [10, 20, 800, 600]}])

    def test_drop_on_group_adds_member(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        cmds = self.m.drop("C", {"kind": "group", "gid": 1})
        self.assertEqual(cmds[0]["members"], ["B", "A", "C"])
        self.assertEqual(cmds[0]["active"], "C")

    def test_drop_on_window_that_is_in_a_group_joins_that_group(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        cmds = self.m.drop("C", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        self.assertEqual(cmds[0]["gid"], 1)
        self.assertEqual(len(self.m.groups), 1)

    def test_cannot_drop_onto_self_or_grouped_window(self):
        self.assertEqual(self.m.drop("A", {"kind": "window", "id": "A"}), [])
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        self.assertEqual(self.m.drop("A", {"kind": "group", "gid": 1}), [])

    def test_detach_from_three_keeps_group_and_follows(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        self.m.drop("C", {"kind": "group", "gid": 1})           # B A C, active C
        cmds = self.m.detach("C")
        self.assertEqual(cmds[0]["members"], ["B", "A"])
        self.assertEqual(cmds[0]["active"], "A")                  # neighbour takes over
        self.assertEqual(cmds[1], {"c": "follow", "id": "C", "mode": "tab", "origin": 1})
        self.assertNotIn("C", self.m.member_of)

    def test_detach_from_pair_dissolves_group(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        cmds = self.m.detach("A")
        self.assertEqual(cmds[0], {"c": "ungroup", "gid": 1, "gone": ["A"]})
        self.assertEqual(self.m.groups, {})
        self.assertEqual(self.m.member_of, {})

    def test_tab_moves_between_groups(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})   # group 1: B A
        self.m.drop("D", {"kind": "window", "id": "C", "rect": [0, 0, 1, 1]})   # group 2: C D
        self.m.detach("A")                                                      # group 1 dissolves
        cmds = self.m.drop("A", {"kind": "group", "gid": 2})
        self.assertEqual(cmds[0]["members"], ["C", "D", "A"])

    def test_closing_active_member_promotes_neighbour(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        self.m.drop("C", {"kind": "group", "gid": 1})           # B A C, active C
        cmds = self.m.remove_window("C")
        self.assertEqual(cmds[0]["active"], "A")

    def test_activate_and_reorder(self):
        self.m.drop("A", {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]})
        self.assertEqual(self.m.activate("B")[0]["active"], "B")
        self.assertEqual(self.m.activate("B"), [])
        self.assertTrue(self.m.reorder("A", 0))
        self.assertEqual(self.m.groups[1].members, ["A", "B"])

    def test_caption_update(self):
        self.assertTrue(self.m.set_caption("A", "new"))
        self.assertFalse(self.m.set_caption("A", "new"))


class ControllerTests(unittest.TestCase):
    def test_asks_for_snapshot_until_it_has_one(self):
        c = Controller()
        self.assertEqual(c.handle_event({"t": "poll"}), [{"c": "snapshot"}])
        self.assertEqual(c.handle_event({"t": "snapshot", "windows": wins("A", "B")}), [])
        self.assertEqual(c.handle_event({"t": "poll"}), [])

    def test_drag_end_to_group_command_and_outbox_flow(self):
        c = Controller()
        c.handle_event({"t": "snapshot", "windows": wins("A", "B", "C")})
        out = c.handle_event({"t": "dragEnd", "id": "A", "mode": "window",
                              "target": {"kind": "window", "id": "B", "rect": [5, 6, 700, 500]}})
        self.assertEqual(out[0]["members"], ["B", "A"])
        # tab drag-out: command is queued and delivered on the next poll
        c.ui_detach("A", 1)
        out = c.handle_event({"t": "poll"})
        self.assertEqual([x["c"] for x in out], ["ungroup", "follow"])
        c.ui_tab_released()
        self.assertEqual(c.handle_event({"t": "poll"}), [{"c": "followStop"}])
        self.assertEqual(c.handle_event({"t": "poll"}), [])

    def test_missing_overlay_asks_ui_to_recreate(self):
        class UI:
            calls = 0
            def recreate_overlays(self): UI.calls += 1
            def sync(self, m): pass
            def set_overlay(self, *a): pass
        c = Controller(UI())
        c.handle_event({"t": "snapshot", "windows": wins("A")})
        self.assertEqual(c.handle_event({"t": "needOverlay"}), [])
        self.assertEqual(UI.calls, 1)

    def test_drag_end_without_target_does_nothing(self):
        c = Controller()
        c.handle_event({"t": "snapshot", "windows": wins("A", "B")})
        self.assertEqual(c.handle_event({"t": "dragEnd", "id": "A", "mode": "window", "target": None}), [])

    def test_external_activation_switches_tab(self):
        c = Controller()
        c.handle_event({"t": "snapshot", "windows": wins("A", "B")})
        c.handle_event({"t": "dragEnd", "id": "A", "mode": "window",
                        "target": {"kind": "window", "id": "B", "rect": [0, 0, 1, 1]}})
        out = c.handle_event({"t": "activated", "id": "B"})
        self.assertEqual(out[0]["active"], "B")


class SettingsRelayTests(unittest.TestCase):
    def test_hello_resends_settings_and_changes_are_queued(self):
        c = Controller()
        c.handle_event({"t": "snapshot", "windows": wins("A", "B")})
        self.assertEqual(c.handle_event({"t": "hello"}), [])            # nothing read yet
        c.ui_config({"gap": "0", "ignoreClass": "dolphin"})
        self.assertEqual(c.handle_event({"t": "poll"}),
                         [{"c": "config", "values": {"gap": "0", "ignoreClass": "dolphin"}}])
        self.assertEqual(c.handle_event({"t": "poll"}), [])
        # a script that reloaded asks again and gets the same values
        self.assertEqual(c.handle_event({"t": "hello"})[0]["values"]["gap"], "0")

    def test_read_settings_from_kwinrc(self):
        import tempfile
        from tabsandtiling.kwinrc import read_settings
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "kwinrc")
            with open(path, "w") as f:
                f.write("[Plugins]\ncubeEnabled=true\n\n[Script-kwintabgroups]\ngap=0\n"
                        "ignoreClass=dolphin,kate\nignoreTitle=\\sfoo\\s\nresizeEdges=false\n\n[Other]\ngap=99\n")
            got = read_settings(path)
            self.assertEqual(got, {"gap": "0", "ignoreClass": "dolphin,kate", "ignoreTitle": " foo ", "resizeEdges": "false"})
            self.assertEqual(read_settings(os.path.join(d, "missing")), {})


class StyleTests(unittest.TestCase):
    def test_defaults_when_keys_missing(self):
        from tabsandtiling.style import Style, parse_style
        self.assertEqual(parse_style({}), Style())

    def test_values_are_clamped_and_colours_validated(self):
        from tabsandtiling.style import parse_style
        st = parse_style({"barHeight": "500", "tabShape": "7", "boldActive": "true", "fontSize": "x",
                          "accentColor": "FF8800", "activeText": "red", "tabOverlayColor": "#AABBCC",
                          "showIcons": "false", "overlayOpacity": "1"})
        self.assertEqual((st.bar_height, st.tab_shape, st.bold_active, st.font_size), (60, 1, True, 0))
        self.assertEqual((st.accent_color, st.active_text, st.tab_overlay_color), ("#ff8800", "", "#aabbcc"))
        self.assertFalse(st.show_icons)
        self.assertEqual(st.overlay_opacity, 10)
        st = parse_style({"barOpacity": "0", "barCorners": "1"})
        self.assertEqual((st.bar_opacity, st.bar_corners), (0, 1))
        self.assertEqual(parse_style({"barOpacity": "900", "barCorners": "9"}).bar_opacity, 100)

    def test_generated_config_matches_style_keys(self):
        import re
        root = os.path.join(os.path.dirname(__file__), "..", "kwinscript", "contents", "config", "main.xml")
        keys = set(re.findall(r'<entry name="(\w+)"', open(root).read()))
        for k in ("barHeight", "tabShape", "barBackground", "tabOverlayColor", "ignoreClass", "ignoreTitle",
                  "marginTop", "dragDelay", "insertInActive"):
            self.assertIn(k, keys)
        self.assertNotIn("margin", keys)


if __name__ == "__main__":
    unittest.main()
