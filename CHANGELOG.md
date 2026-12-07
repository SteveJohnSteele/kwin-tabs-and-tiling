# Changelog

## 0.7.0 (2026-12-06)
- The app is now called "Tabs and Tiling", and every internal name matches: command `tabs-and-tiling`, Python package `tabsandtiling`, desktop entry and icon `tabs-and-tiling`, app folder `~/.local/share/tabs-and-tiling`, settings `~/.config/tabs-and-tiling/settings.json`, D-Bus name `org.tabsandtiling.App`, KWin script id `tabsandtiling`.
- Upgrading is automatic: the installer stops and removes the old copy (command, menu entry, autostart, KWin script, app folder) and the app copies your old settings file across on its first start; the old one stays as a backup.
- New About window (tray menu and a button in Settings) showing the version; `tabs-and-tiling --version` prints it.
- The installer refreshes the icon and menu caches fully so the menu shows the new icon and name.
- KWin script metadata licence corrected to MIT.

## 0.6.0 (2026-12-05)
- Scrolling tab bar: with many tabs they shrink to a minimum width (setting "Narrowest tab", default 120 px) and then the bar scrolls with the mouse wheel. A "…" cell at an end shows where tabs are hidden, and the active tab is kept in view.

## 0.5.2 (2026-12-05)
- A window dragged to another desktop on its own (in Overview) no longer leaves its bar and tabs behind: every window and bar of a group is brought back to the active tab's desktop when the drag ends and when you switch desktops.

## 0.5.1 (2026-12-05)
- A tab group now follows its visible tab to another desktop (other screens are untested): the bar and the hidden tabs go with it and the layout on the old desktop closes up.

## 0.5.0 (2026-12-05)
- Settings moved from KWin's script page into the Python app: own settings window, stored in
  `~/.config/kwin-tabgroups/settings.json`; old `kwinrc` values imported once.
- Tray: left click opens settings; menu has Settings, Dissolve all groups, Quit.
- New icon and a proper desktop entry (with a "Settings" action); `kwin-tabgroups --settings`
  opens the window in the running app.
- Installer: prerequisite checks, clean removal order of an old KWin script, icon install;
  uninstaller keeps settings unless `--purge`.
- Rules page: Do not tile (the old ignore list), Auto tab and Do not auto tab, by class or caption.
- Auto tab: matching windows (dialogs included) join an open window of the same program as a tab.
- New windows get no tile until the app has answered whether they become a tab (Auto tab rules are checked first), so a tabbed window never takes or leaves a tile.
- Clean exit: Quit, a stop signal and the installer/uninstaller first hand every hidden tab window back (about 1 s), so a restart or reinstall never starts from half-hidden windows.
- Edge-drag resizing is now off by default: the layout stays at 1, 1/2, 1/4.
- A tab switch moves nothing; a window joining a group does not move it.
- A tab dragged out of a bar leaves it at once.
- Colour swatches in the settings follow the real theme colours.
- KWin script config page and `tools/gen_config.py` removed.

## 0.4.0
- Last version before the settings move (the GitHub release).
