"""The About dialog."""
from __future__ import annotations

from PySide6.QtGui import QIcon
from PySide6.QtWidgets import QMessageBox, QWidget

from . import APP_NAME, __version__

URL = "https://github.com/SteveJohnSteele/kwin-tabs-and-tiling"


def about_text() -> str:
    return (
        f"<h3>{APP_NAME} {__version__}</h3>"
        "<p>Tab groups and tiling for windows on KDE Plasma 6 (Wayland).</p>"
        f'<p><a href="{URL}">{URL}</a></p>'
        "<p>Free software, MIT licence.</p>"
    )


def show_about(parent: QWidget | None = None, icon: QIcon | None = None) -> None:
    box = QMessageBox(parent)
    box.setWindowTitle(f"About {APP_NAME}")
    box.setText(about_text())
    box.setTextFormat(box.textFormat().RichText)
    if icon is not None and not icon.isNull():
        box.setWindowIcon(icon)
        box.setIconPixmap(icon.pixmap(64, 64))
    box.setStandardButtons(QMessageBox.StandardButton.Ok)
    box.exec()
