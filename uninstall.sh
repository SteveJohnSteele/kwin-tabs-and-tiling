#!/usr/bin/env bash
# Stop and remove everything install.sh set up (also what versions before 0.7.0 set up).
# Add --purge to delete your settings too.
set -uo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
conf="${XDG_CONFIG_HOME:-$HOME/.config}"
qdbus6 org.tabsandtiling.App /App DissolveAll >/dev/null 2>&1 && sleep 1   # hand hidden tabs back first
qdbus6 org.kwintabgroups.App /App DissolveAll >/dev/null 2>&1 && sleep 1
pkill -f "python.*-m tabsandtiling" 2>/dev/null
pkill -f "python.*-m tabgroups" 2>/dev/null
for _ in 1 2 3 4 5 6; do pgrep -f "python.*-m (tabsandtiling|tabgroups)" >/dev/null || break; sleep 0.5; done
pkill -9 -f "python.*-m tabsandtiling" 2>/dev/null      # still there (or its tray icon): force it
pkill -9 -f "python.*-m tabgroups" 2>/dev/null
for id in tabsandtiling kwintabgroups; do
    kwriteconfig6 --file kwinrc --group Plugins --key "${id}Enabled" --delete
done
qdbus6 org.kde.KWin /KWin reconfigure >/dev/null 2>&1
for id in tabsandtiling kwintabgroups; do
    qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript "$id" >/dev/null 2>&1
    kpackagetool6 --type=KWin/Script --remove "$id" >/dev/null 2>&1
done
rm -rf "$data/tabs-and-tiling" "$data/kwin-tabgroups"
rm -f "$HOME/.local/bin/tabs-and-tiling" "$HOME/.local/bin/kwin-tabgroups" \
      "$data/applications/tabs-and-tiling.desktop" "$data/applications/kwin-tabgroups.desktop" \
      "$conf/autostart/tabs-and-tiling.desktop" "$conf/autostart/kwin-tabgroups.desktop" \
      "$data/icons/hicolor/scalable/apps/tabs-and-tiling.svg" "$data/icons/hicolor/scalable/apps/kwin-tabgroups.svg"
[ "${1:-}" = "--purge" ] && rm -rf "$conf/tabs-and-tiling" "$conf/kwin-tabgroups"
kbuildsycoca6 >/dev/null 2>&1
echo "Removed. Settings kept in $conf/tabs-and-tiling (use --purge to delete)."
