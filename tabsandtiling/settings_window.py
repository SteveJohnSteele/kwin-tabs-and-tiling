"""The settings window. Built from tabsandtiling.spec, so a new setting needs one line in the spec."""
from __future__ import annotations

from PySide6.QtCore import QEvent, Qt, Signal
from PySide6.QtGui import QColor, QGuiApplication, QIcon
from PySide6.QtWidgets import (QCheckBox, QColorDialog, QComboBox, QDialog, QDialogButtonBox, QFormLayout,
                               QHBoxLayout, QLabel, QLineEdit, QPushButton, QSpinBox, QTabWidget, QVBoxLayout,
                               QWidget)

from . import APP_NAME, spec
from .about import show_about
from .settings import Settings, clean
from .themecolours import theme_colour

PAGE_TITLES = {"Dragging": "Dragging"}


class _ColourField(QWidget):
    """A hex colour box with a picker button. Empty means "follow the theme"."""
    changed = Signal()

    def __init__(self, example: str, tip: str, key: str = "") -> None:
        super().__init__()
        lay = QHBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        self.edit = QLineEdit()
        self.edit.setPlaceholderText("theme colour" + (f" (e.g. {example})" if example else ""))
        self.edit.setToolTip(tip)
        self.example = example
        self.key = key
        self.swatch = QPushButton()
        self.swatch.setFixedWidth(34)
        self.swatch.setToolTip("Pick a colour")
        self.clear = QPushButton("×")
        self.clear.setFixedWidth(28)
        self.clear.setToolTip("Follow the theme again")
        for w in (self.edit, self.swatch, self.clear):
            lay.addWidget(w)
        self.edit.textChanged.connect(self._refresh)
        self.edit.textChanged.connect(lambda _t: self.changed.emit())
        self.swatch.clicked.connect(self._pick)
        self.clear.clicked.connect(lambda: self.edit.setText(""))
        self._refresh()

    def showEvent(self, e) -> None:          # the theme may have been applied after we were built
        super().showEvent(e)
        self._refresh()

    def changeEvent(self, e) -> None:
        super().changeEvent(e)
        if e.type() in (QEvent.PaletteChange, QEvent.ApplicationPaletteChange, QEvent.StyleChange):
            self._refresh()

    def value(self) -> str:
        return self.edit.text()

    def set_value(self, v: str) -> None:
        self.edit.setText(v)

    def _refresh(self) -> None:
        if not hasattr(self, "clear"):      # still being built
            return
        c = self._shown()
        self.swatch.setStyleSheet(f"background-color: rgba({c.red()}, {c.green()}, {c.blue()}, {c.alpha()});")

    def _shown(self) -> QColor:
        """What the bar really draws: the typed colour, else the theme's colour (not the example)."""
        typed = clean_colour(self.edit.text())
        if typed:
            return QColor(typed)
        return theme_colour(self.key, QGuiApplication.palette()) or QColor(self.example or "#3daee9")

    def _pick(self) -> None:
        start = self._shown()
        c = QColorDialog.getColor(start, self, "Pick a colour")
        if c.isValid():
            self.edit.setText(c.name())


def clean_colour(text: str) -> str:
    return clean("accentColor", text)  # any colour key: same rule


class SettingsWindow(QDialog):
    applied = Signal()

    def __init__(self, settings: Settings, icon: QIcon | None = None) -> None:
        super().__init__()
        self.settings = settings
        self.setWindowTitle(f"{APP_NAME}: Settings")
        if icon:
            self.setWindowIcon(icon)
        self.setMinimumWidth(560)
        self.fields: dict = {}          # key -> (getter, setter)

        root = QVBoxLayout(self)
        self.tabs = QTabWidget()
        root.addWidget(self.tabs)
        for page, items in spec.SPEC:
            self.tabs.addTab(self._page(page, items), PAGE_TITLES.get(page, page))

        self.note = QLabel("Changes take effect when you press Apply or OK.")
        self.note.setWordWrap(True)
        root.addWidget(self.note)
        B = QDialogButtonBox.StandardButton
        self.buttons = QDialogButtonBox(B.Ok | B.Apply | B.Cancel | B.RestoreDefaults)
        root.addWidget(self.buttons)
        about = self.buttons.addButton("About", QDialogButtonBox.ButtonRole.HelpRole)
        about.clicked.connect(lambda: show_about(self, self.windowIcon()))
        self.buttons.button(B.Ok).clicked.connect(self._ok)
        self.buttons.button(B.Apply).clicked.connect(self._apply)
        self.buttons.button(B.Cancel).clicked.connect(self._cancel)
        self.buttons.button(B.RestoreDefaults).clicked.connect(self._defaults)
        self._B = B
        self.load()

    # ---- building ------------------------------------------------------------------
    def _page(self, page, items) -> QWidget:
        w = QWidget()
        lay = QVBoxLayout(w)
        form = QFormLayout()
        for kind, key, label, _default, extra, tip in items:
            if kind == "heading":
                lab = QLabel(f"<b>{label}</b>")
                lab.setToolTip(tip)
                lay.addLayout(form)
                form = QFormLayout()
                lay.addWidget(lab)
                if tip:
                    note = QLabel(tip)
                    note.setWordWrap(True)
                    lay.addWidget(note)
                continue
            if kind == "check":
                box = QCheckBox(label)
                box.setToolTip(tip)
                box.toggled.connect(self._edited)
                lay.addWidget(box)
                self.fields[key] = (box.isChecked, box.setChecked)
            elif kind == "int":
                lo, hi, suffix = extra
                sp = QSpinBox()
                sp.setRange(lo, hi)
                sp.setSuffix(suffix)
                sp.setToolTip(tip)
                sp.valueChanged.connect(self._edited)
                form.addRow(label, sp)
                self.fields[key] = (sp.value, sp.setValue)
            elif kind == "combo":
                cb = QComboBox()
                cb.addItems(extra)
                cb.setToolTip(tip)
                cb.currentIndexChanged.connect(self._edited)
                form.addRow(label, cb)
                self.fields[key] = (cb.currentIndex, cb.setCurrentIndex)
            elif kind == "colour":
                cf = _ColourField(extra or "", tip, key)
                cf.changed.connect(self._edited)
                form.addRow(label, cf)
                self.fields[key] = (cf.value, cf.set_value)
            else:
                le = QLineEdit()
                le.setToolTip(tip)
                le.textChanged.connect(self._edited)
                form.addRow(label, le)
                self.fields[key] = (le.text, le.setText)
        lay.addLayout(form)
        lay.addStretch(1)
        return w

    # ---- moving values between the window and the settings ------------------------------
    def load(self) -> None:
        self._loading = True
        for key, (_get, put) in self.fields.items():
            put(self.settings.values[key])
        self._loading = False
        self._edited()

    def collect(self) -> dict:
        return {key: clean(key, get()) for key, (get, _put) in self.fields.items()}

    def _edited(self, *_a) -> None:
        if getattr(self, "_loading", True):
            return
        self.buttons.button(self._B.Apply).setEnabled(self.collect() != self.settings.values)

    def _apply(self) -> None:
        if self.settings.update(self.collect()):
            self.settings.save()
            self.applied.emit()
        self._edited()

    def _ok(self) -> None:
        self._apply()
        self.hide()

    def _cancel(self) -> None:
        self.load()
        self.hide()

    def _defaults(self) -> None:
        for key, default in spec.defaults().items():
            self.fields[key][1](default)

    def closeEvent(self, e) -> None:   # the close button means Cancel, never quit the app
        self.load()
        e.accept()

    def present(self) -> None:
        if not self.isVisible():
            self.load()
        self.show()
        self.raise_()
        self.activateWindow()
