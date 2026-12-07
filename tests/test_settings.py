import json
import os
import re
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from tabsandtiling import spec  # noqa: E402
from tabsandtiling.settings import Settings, clean  # noqa: E402
from tabsandtiling.style import parse_style  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")


class SettingsTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, "sub", "settings.json")

    def tearDown(self):
        self.dir.cleanup()

    def test_defaults_when_no_file(self):
        s = Settings(self.path)
        s.load()
        self.assertEqual(s.values, spec.defaults())
        self.assertFalse(s.existed)

    def test_save_and_load_round_trip(self):
        s = Settings(self.path)
        s.load()
        s.set("gap", 12)
        s.set("accentColor", "#AABBCC")
        s.set("boldActive", True)
        s.save()
        t = Settings(self.path)
        t.load()
        self.assertEqual(t.values["gap"], 12)
        self.assertEqual(t.values["accentColor"], "#aabbcc")
        self.assertTrue(t.values["boldActive"])
        self.assertTrue(t.existed)

    def test_values_are_clamped_and_typed(self):
        self.assertEqual(clean("gap", "9999"), 100)
        self.assertEqual(clean("gap", "abc"), 8)
        self.assertEqual(clean("tabShape", 7), 1)
        self.assertEqual(clean("barOpacity", -5), 0)
        self.assertEqual(clean("accentColor", "not a colour"), "")
        self.assertIs(clean("showIcons", "false"), False)

    def test_unknown_keys_and_bad_file(self):
        os.makedirs(os.path.dirname(self.path))
        with open(self.path, "w") as f:
            f.write("{ this is not json")
        s = Settings(self.path)
        s.load()
        self.assertEqual(s.values, spec.defaults())
        self.assertFalse(s.set("nonsense", 1))
        self.assertNotIn("nonsense", s.values)

    def test_migrates_old_kwin_settings_once(self):
        old = {"gap": "14", "ignoreClass": "foo,bar", "tilingEnabled": "false", "tabOverlayColor": "#f0a030"}
        s = Settings(self.path)
        s.load(migrate_from=old)
        self.assertEqual(s.values["gap"], 14)
        self.assertEqual(s.values["ignoreClass"], "foo,bar")
        self.assertFalse(s.values["tilingEnabled"])
        s.save()
        s2 = Settings(self.path)
        s2.load(migrate_from={"gap": "99"})          # the file now wins
        self.assertEqual(s2.values["gap"], 14)

    def test_save_replaces_atomically(self):
        s = Settings(self.path)
        s.load()
        s.save()
        left = [n for n in os.listdir(os.path.dirname(self.path)) if n.endswith(".tmp")]
        self.assertEqual(left, [])
        with open(self.path) as f:
            self.assertEqual(json.load(f)["gap"], 8)

    def test_reset(self):
        s = Settings(self.path)
        s.load()
        s.set("gap", 20)
        self.assertTrue(s.reset())
        self.assertEqual(s.values["gap"], 8)
        self.assertFalse(s.reset())

    def test_as_strings_feed_the_style_parser_and_the_script(self):
        s = Settings(self.path)
        s.load()
        s.set("barHeight", 40)
        s.set("showIcons", False)
        out = s.as_strings()
        self.assertEqual(out["barHeight"], "40")
        self.assertEqual(out["showIcons"], "false")
        self.assertEqual(out["tilingEnabled"], "true")
        st = parse_style(out)
        self.assertEqual(st.bar_height, 40)
        self.assertFalse(st.show_icons)


class SpecTest(unittest.TestCase):
    def test_every_setting_is_read_by_the_script_or_the_style_code(self):
        js = open(os.path.join(ROOT, "kwinscript", "contents", "code", "main.js"), encoding="utf-8").read()
        style = open(os.path.join(ROOT, "tabsandtiling", "style.py"), encoding="utf-8").read()
        python_only = open(os.path.join(ROOT, "tabsandtiling", "rules.py"), encoding="utf-8").read()
        for key in spec.defaults():
            self.assertTrue(re.search(r'"%s"' % key, js) or re.search(r'"%s"' % key, style)
                            or re.search(r'"%s"' % key, python_only),
                            "setting %s is in the spec but nothing reads it" % key)

    def test_defaults_agree_with_the_style_parser(self):
        d = Settings(os.devnull)
        d.load()
        st = parse_style(d.as_strings())
        from tabsandtiling.style import Style
        self.assertEqual(st, Style())


if __name__ == "__main__":
    unittest.main()
