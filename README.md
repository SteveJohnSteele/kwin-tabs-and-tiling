# Tabs and Tiling

Window **tab groups** and **tiling** for KDE Plasma 6 on Wayland (Kubuntu and friends).

- **Tab groups** (like Groupy/Stardock): drag one window onto another and they share one tab bar.
  The windows stay ordinary, independent windows: nothing is embedded or reparented.
- **Binary tiling** (like Polonium): windows tile automatically (1, 1/2, 1/4 …); drag to rearrange.
- **Auto tab:** list the programs that should tab together (qBittorrent and its dialogs, several Konsole windows …) and new windows join automatically.
- One program does both, so grouping and tiling never fight each other. **Turn Polonium off.**
- All settings, including tab style and colours, live in the app's own settings window (tray icon).

> Status: version 0.7.0. Works on the author's Kubuntu / Plasma 6 / Wayland machine. Multi-monitor is untested
> and virtual desktops are lightly tested. Bug reports are welcome. See `CHANGELOG.md`; the story of why this is a
> Python app plus a small KWin script is in `docs/KWIN-ONLY-EXPERIMENTS.md`.

## Install

Needs Plasma 6 (KWin 6), Python 3 with venv (`sudo apt install python3-venv`), and a normal
Plasma install (`kpackagetool6`, `kwriteconfig6`, `qdbus6`).

```
git clone https://github.com/SteveJohnSteele/kwin-tabs-and-tiling
cd kwin-tabs-and-tiling
./install.sh                  # or ./install.sh --no-autostart
```

The installer copies the app to `~/.local/share/tabs-and-tiling` (with its own PySide6 environment),
installs and enables the KWin script, switches Polonium off, adds a menu entry and a login
autostart entry, and starts the app. Re-run it to upgrade. `./uninstall.sh` removes everything.

Upgrading from a version before 0.7.0 (when the app was still called kwin-tabgroups) is automatic: the installer
removes the old copy and the app copies your old settings across on its first start.

## Use

- **Group:** drag a window by its title bar over another window's title bar strip (amber **Tab** target) and drop.
- **Tile:** drop on the window body (blue **Tile** target) to move it into the layout there.
- **Ungroup:** drag a tab out of its bar. Drag a tab onto another group's bar to move it.
- **Reorder tabs:** drag inside the bar. **Minimise** a group's window to minimise the whole group.
- **Shortcuts** (rebindable in System Settings, Shortcuts): `Meta+Shift+T` toggles tiling,
  `Meta+Shift+F` floats or re-tiles the active window or group.
- **Settings:** tray icon (left click), the app menu entry "Tabs and Tiling", or `tabs-and-tiling --settings`:
  tiling, rules, drag behaviour, tab bar style, colours.
- **Tray icon:** settings, dissolve all groups, about (shows the version), quit. Quit and uninstall first hand every hidden tab window back.
- **Auto tab:** see below.

## Troubleshooting

- Logs: `journalctl --user -b | grep -i tabsandtiling` (script) and `~/.local/share/tabs-and-tiling/app.log` (app).
- Settings are saved by the app and sent to the KWin script at once. Old settings from the KWin settings
  page (0.4.x) are imported the first time.
- Still tiling after you removed it? KWin keeps loaded scripts in memory:
  `qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript tabsandtiling`, or log out and in.
- If the app is killed, the script releases all groups after 3 s. Hidden members stay minimised; restore them from the taskbar. A normal Quit, the installer and the uninstaller avoid this.
- KWin's own screen-edge tiling and Polonium both fight this tool over window placement; keep Polonium off.

## How it works

### Feasibility notes

1. **Enumerating and identifying windows under KDE Wayland.**
   - *KWin scripting API* (`workspace.windowList()`, `window.internalId` UUID). Loaded at runtime
     through KWin's D-Bus scripting interface or `kpackagetool6`. This is what Polonium and
     [kdotool](https://github.com/jinliu/kdotool) use.
   - *`org_kde_plasma_window_management` Wayland protocol.* Works, but KWin only offers it to
     clients whose installed `.desktop` file declares `X-KDE-Wayland-Interfaces`
     ([KWin mailing list](https://mail.kde.org/pipermail/kwin/2024-January/005305.html)).
   - KWin does not use wlr-foreign-toplevel; taskbars such as
     [kdock](https://github.com/yacolinux/kdock) pick the backend per compositor.
2. **Titles.** Reliable via the script API: `caption` plus a `captionChanged` signal.
3. **Move, resize, activate.** The script API can: assign `frameGeometry`, set
   `workspace.activeWindow`, set `minimized`. As far as I can tell the plasma protocol offers
   activate/minimize/close and *interactive* move/resize requests but no absolute geometry, so a
   protocol-only client cannot place windows. Geometry is why a KWin script is needed.
4. **Keeping inactive members out of the way.** Minimise them, with the same geometry as the
   active member so restoring is seamless. Side effects: they still show in the taskbar and
   Alt-Tab, which is useful: picking one switches the tab. `skipTaskbar` is an option if you
   would rather hide them.
5. **Without modifying KWin?** Yes. Scripts are loaded at runtime. The design is *standalone app
   + a thin bridge script*: the script is the only code in KWin's process; all state and UI live
   in the app. The app cannot place windows by itself on Wayland, so the bridge is not optional.

## Architecture

```
 Qt app (Python/PySide6)                         KWin script (JS, runs inside KWin)
 ├ model.py       groups, active tab             ├ reports windows, titles, activations, drags
 ├ controller.py  events in / commands out  <──> ├ executes group / ungroup / follow commands
 └ ui.py          tab bars, drop overlay,        ├ places bars and the drop overlay
                  D-Bus service                  └ keeps bars glued to windows locally
```

One D-Bus method, `org.tabsandtiling.App.Event(json) -> json`. The script calls it for every
event and polls every 50 ms to collect commands the app wants to send on its own (tab clicks etc.).
Tab bars and the drop indicator are normal frameless Qt windows; since Wayland clients cannot
position themselves, the script finds them by title (`tabsandtiling-bar:<id>`, `tabsandtiling-overlay`)
and places them.

A group occupies one rectangle: a bar strip (30 px by default) with the active window directly below it. Hidden
members are minimised at the same size. Moving or resizing the active window moves the bar.

## Dragging: two targets and Tiling rules

### Dragging: two targets

KWin scripts cannot read which modifier keys are held, so there is no "hold a key to group".
Instead, while you drag a window (by its title bar) or a tab, every window under the pointer shows
**two translucent targets**, and the one the pointer is in is drawn brighter:

- **Tile** (blue): the window body below the title bar strip. Dropping there moves the dragged window into the layout, splitting that tile (the pointer picks the side, the layout decides the orientation).
- **Tab** (amber): the strip along the top of the window, its title bar, as tall as the tab bar
  (set by the tab bar height). Dropping there groups the dragged window with it as a tab (the dragged window becomes
  the active tab; over an existing group it joins that group).

The tab target is *only* ever that strip, also over windows that are not tiled (floating windows,
ignored windows, tiling off); lower down such a window offers nothing. Targets appear after a short
hover (80 ms by default), so flying over a window never groups by accident.

**Drag a window out of a group.** Press a tab and drag it out of the bar (more than 14 px outside,
any direction). That is a *release*: the window leaves the group and follows the cursor, restored to
the group's content size, and the two targets above appear as it passes over windows. Moving
sideways *inside* the bar reorders tabs instead. If the group is left with one window it dissolves
(the bar stays until you let go, because it owns the mouse grab).

**Move a tab between groups.** Same drag: release over another group's bar or its top strip to add
it there. Released over a tile target it is placed in the layout instead.

Dragging a grouped window's title bar moves the whole group; it can be dropped on a tile target
but not merged into another group (merging two groups is not implemented).

### Tiling

Tiling lives in the same KWin script, so there is one program placing windows and nothing to fight
with. **Turn Polonium off** (System Settings, Window Management, KWin Scripts) before using it.
The layout rules are copied from Polonium's binary tree engine (`src/engine/layouts/btree.ts`):

- **Orientation follows the layout, not the pointer.** The root splits side by side, its children
  split stacked, their children side by side again, and so on, alternating with depth.
- **New windows** go to the shallowest tile (searching breadth first, left before right). That tile
  is split; its window stays first and the new one goes second.
- **Dropping a window on a tile** removes it from its old place first (its sibling takes over the
  parent's space), then splits the target tile. The pointer only chooses the side: the right half
  when the split is side by side, the bottom half when it is stacked. Example: with two windows
  stacked on the left and one on the right (2+1), dropping one of the pair on the lower half of the
  single one gives 1+2: the other of the pair expands to fill the left, the target is split.
  Because removal moves subtrees up a level, orientation can flip afterwards; that is Polonium's
  behaviour too.
- **A tab group is one tile.** Grouping a tiled window puts the group in that window's tile and
  releases the other member's tile; dissolving a group lets its members share the tile.
- **Released over no target**, a tiled window snaps back into its tile; dropped on another screen
  it joins that screen's layout. Closing a window gives its space to its sibling.
- **Edges:** by default the layout is fixed (1, 1/2, 1/4 …) and dragging an edge snaps back when you let go. Turn on "Dragging a tile's edge resizes the layout" to resize splits.
- **One layout per screen and virtual desktop.**
- **Not tiled:** minimised, fullscreen, dialogs, windows that cannot be resized, and anything that
  matches an ignore rule.
- **Shortcuts** (rebind in System Settings, Shortcuts): Meta+Shift+T toggles tiling, Meta+Shift+F
  toggles the active window between floating and tiled. Floating a tiled window leaves the layout and
  the other windows grow into the space; pressing it again puts it back in the layout. Ignore rules are always obeyed: a window that
  matches one is never tiled, so the shortcut does nothing for it. A whole tab
  group floats and tiles as one.

**Settings** (the app's settings window, one page per topic):

- *Tiling*: tiling on/off, edge-drag resizing (off by default), open new windows next to the active window, new
  windows before/after the tile they split, gap between tiles, margin per screen side.
- *Rules*: **Do not tile** (the old ignore list), **Auto tab** and **Do not auto tab**, each with Window Classes and
  Window Captions (comma separated, not case sensitive; a class must match the whole resource class or name,
  captions match any part of the title).
- *Dragging*: hover delay before targets appear, target colours, opacity (the tab strip is as tall as the tab bar).
- *Tab bar*: height, tab shape (rounded, square), corner radius, bar background corners (top, all four, square) and opacity (0 = transparent), spacing, widest tab, accent
  line position and thickness, font size, bold active tab, text alignment, icons, separators.
- *Colours*: bar, active/inactive/hovered tab, text, accent and separator colours as hex
  (`#3daee9`); empty means the theme's colour.

**Settings live in the app.** Open them from the tray icon (left click), the tray menu, the app menu
entry "Tabs and Tiling", or `tabs-and-tiling --settings`. They are saved in
`~/.config/tabs-and-tiling/settings.json`; the app applies them at once and relays them to the KWin
script. On first start after upgrading, values from the old KWin settings page (`kwinrc`, group
`Script-kwintabgroups`) are imported once, and a settings file from before 0.7.0 (`~/.config/kwin-tabgroups`) is
copied across once. The table of settings is `tabsandtiling/spec.py`; keys must
match `main.js` and `tabsandtiling/style.py` (a test checks this).


## Auto tab

On the Rules page, list the classes (or part of a title) of programs that should be tabbed
automatically, for example `org.qbittorrent.qBittorrent`. When such a window opens and another
window of the same program is already open, it joins that window's group as a tab; dialogs
count too. Windows that match **Do not auto tab** are skipped, and a window you pull out of a
group by hand is never tabbed again. An empty Auto tab list means the feature is off.

A new window gets no tile of its own until the app has checked these rules, so a window that becomes a tab
never shrinks or moves the group it joins. To find a program's class: Alt+F3 on its window, More Actions,
Window Properties ("Window class"). Examples: `org.kde.konsole`, `org.qbittorrent.qBittorrent`.

## Development

```
python3 -m unittest discover -s tests     # model, controller, style
node tests/mock_kwin.js                   # group logic against a fake KWin
node tests/test_tiling.js                 # tiling logic against a fake KWin
node tests/test_autotab_tiling.js         # auto tab does not move groups
node tests/test_desktops.js               # a group follows its tab to another desktop
node tests/test_monitor_reconnect.js     # layouts survive a monitor that disconnects and returns
```

`run.sh` runs the app straight from this folder (own `.venv`) for development.

## Known limitations

- Windows shown on all desktops stay in the layout of the desktop they were added on.
- Group tiles follow their active window's screen and desktop only.
- No persistence of groups across restarts; fractional-scaling HiDPI is untested.
- Escape-cancelled drags that were showing a target still drop there.
- Auto tab by caption needs the window to have its title; class rules are the most reliable way.
- Tiling and drag logic are tested against a mocked KWin plus manual use, not an automated real-KWin suite.

## License

MIT, see `LICENSE`.
