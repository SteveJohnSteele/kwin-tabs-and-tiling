# Changelog

## 0.4.0

### Added
- **Bar background opacity** (0-100%): make the strip behind the tabs fully or partly transparent.
- **Bar background corners**: top corners (default), all four corners, or square. Rounded corners use the same radius as the tabs.
- Experimental `experiments/qml-spike`: a separate throw-away KWin script that tests whether tab bars and drop zones can be drawn by a pure KWin script, with no Python app.

### Changed
- Inactive tabs now have a clearly visible default colour, distinct from the bar and the active tab. A lighter variant is used on dark themes. The Colours page shows the new defaults as examples.
- Hovered tabs use a shade between inactive and active.

### Fixed
- Drop zones: if the script cannot find one of the app's drop-zone windows, it asks the app to recreate them and logs what it found.

### Diagnostics
- The script now logs each drag decision, where each drop zone is placed, and the app logs each zone it is told to show. See `journalctl --user -b | grep tabgroups` and `~/.local/share/kwin-tabgroups/app.log`.

## 0.3.0

First public version: tab groups, binary tiling, drop targets (Tab and Tile), settings in KWin, tab bar styling, minimise-whole-group, one-step installer.
