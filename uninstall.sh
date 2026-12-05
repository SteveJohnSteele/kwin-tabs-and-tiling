#!/usr/bin/env bash
# Stop and remove everything install.sh set up. Add --purge to delete your settings too.
set -uo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
conf="${XDG_CONFIG_HOME:-$HOME/.config}"
qdbus6 org.kwintabgroups.App /App DissolveAll >/dev/null 2>&1 && sleep 1   # hand hidden tabs back first
pkill -f "python.*-m tabgroups" 2>/dev/null
for _ in 1 2 3 4 5 6; do pgrep -f "python.*-m tabgroups" >/dev/null || break; sleep 0.5; done
pkill -9 -f "python.*-m tabgroups" 2>/dev/null      # still there (or its tray icon): force it
kwriteconfig6 --file kwinrc --group Plugins --key kwintabgroupsEnabled false
qdbus6 org.kde.KWin /KWin reconfigure >/dev/null 2>&1
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript kwintabgroups >/dev/null 2>&1
kpackagetool6 --type=KWin/Script --remove kwintabgroups
rm -rf "$data/kwin-tabgroups"
rm -f "$HOME/.local/bin/kwin-tabgroups" "$data/applications/kwin-tabgroups.desktop" \
      "$conf/autostart/kwin-tabgroups.desktop" "$data/icons/hicolor/scalable/apps/kwin-tabgroups.svg"
[ "${1:-}" = "--purge" ] && rm -rf "$conf/kwin-tabgroups"
kbuildsycoca6 >/dev/null 2>&1
echo "Removed. Settings kept in $conf/kwin-tabgroups (use --purge to delete)."
