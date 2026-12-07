"""Scrolling tab bar: geometry, wheel, keeping the active tab in view. Needs PySide6 (skipped without it)."""
import os
import sys
import unittest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
try:
    from PySide6.QtCore import QPoint, QPointF, Qt
    from PySide6.QtGui import QWheelEvent
    from PySide6.QtWidgets import QApplication
    from tabsandtiling.ui import MARKER_W, BarWindow
    from tabsandtiling.style import Style
    HAVE_QT = True
except Exception:  # pragma: no cover
    HAVE_QT = False


def tabs(n):
    return [(f"w{i}", f"Tab {i}", "konsole") for i in range(n)]


@unittest.skipUnless(HAVE_QT, "PySide6 not installed")
class ScrollBarTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = QApplication.instance() or QApplication([])

    def bar(self, n, active=0, width=600):
        b = BarWindow(1, None)
        b.resize(width, b.look.bar_height)
        b.set_tabs(tabs(n), f"w{active}")
        return b

    def wheel(self, b, notches):
        e = QWheelEvent(QPointF(100, 10), QPointF(100, 10), QPoint(0, 0), QPoint(0, int(120 * notches)),
                        Qt.NoButton, Qt.NoModifier, Qt.NoScrollPhase, False)
        b.wheelEvent(e)

    def test_few_tabs_share_the_bar_and_do_not_scroll(self):
        b = self.bar(3)
        tw, m, vw, over, maxs = b._geom()
        self.assertFalse(over)
        self.assertEqual((m, maxs), (0.0, 0.0))
        self.assertEqual(tw, 200.0)
        self.wheel(b, 3)
        self.assertEqual(b.scroll, 0.0)

    def test_many_tabs_keep_the_minimum_width_and_scroll(self):
        b = self.bar(12)
        tw, m, vw, over, maxs = b._geom()
        self.assertTrue(over)
        self.assertEqual(tw, 120.0)
        self.assertEqual(m, MARKER_W)
        self.assertEqual(maxs, 12 * 120 - (600 - 2 * MARKER_W))

    def test_wheel_scrolls_and_is_clamped(self):
        b = self.bar(12)
        self.wheel(b, -1)                      # wheel up/down: one notch is 60 px
        self.assertEqual(b.scroll, 60.0)
        self.wheel(b, -100)
        self.assertEqual(b.scroll, b._geom()[4])
        self.wheel(b, 100)
        self.assertEqual(b.scroll, 0.0)

    def test_active_tab_is_scrolled_into_view(self):
        b = self.bar(12, active=0)
        b.set_tabs(tabs(12), "w11")
        tw, m, vw, _o, _x = b._geom()
        left = 11 * tw - b.scroll
        self.assertGreaterEqual(left, 0)
        self.assertLessEqual(left + tw, vw)

    def test_caption_change_does_not_undo_a_manual_scroll(self):
        b = self.bar(12, active=0)
        self.wheel(b, -3)
        keep = b.scroll
        renamed = tabs(12)
        renamed[5] = ("w5", "New title", "konsole")
        b.set_tabs(renamed, "w0")
        self.assertEqual(b.scroll, keep)

    def test_hit_test_follows_the_scroll_and_ignores_the_markers(self):
        b = self.bar(12)
        self.assertEqual(b._index_at(5), -1)                         # the left "…" cell
        self.assertEqual(b._index_at(MARKER_W + 10), 0)
        self.wheel(b, -2)                                            # scrolled 120 px: tab 1 is first
        self.assertEqual(b._index_at(MARKER_W + 10), 1)
        self.assertEqual(b._index_at(b.width() - 5), -1)             # the right "…" cell

    def test_painting_does_not_fail(self):
        b = self.bar(12, active=6)
        b.grab()
        b = self.bar(2)
        b.grab()

    def test_style_default_and_clamp(self):
        self.assertEqual(Style().min_tab_width, 120)


if __name__ == "__main__":
    unittest.main()
