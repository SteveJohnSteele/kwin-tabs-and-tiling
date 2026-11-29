#!/usr/bin/env bash
# Stop and remove everything install.sh set up.
set -uo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
conf="${XDG_CONFIG_HOME:-$HOME/.config}"
pkill -f "python.*-m tabgroups" 2>/dev/null
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript kwintabgroups >/dev/null 2>&1
kwriteconfig6 --file kwinrc --group Plugins --key kwintabgroupsEnabled false
qdbus6 org.kde.KWin /KWin reconfigure
kpackagetool6 --type=KWin/Script --remove kwintabgroups
rm -rf "$data/kwin-tabgroups"
rm -f "$HOME/.local/bin/kwin-tabgroups" "$data/applications/kwin-tabgroups.desktop" "$conf/autostart/kwin-tabgroups.desktop"
kbuildsycoca6 >/dev/null 2>&1
echo "Removed. Your settings stay in ~/.config/kwinrc (group Script-kwintabgroups)."
