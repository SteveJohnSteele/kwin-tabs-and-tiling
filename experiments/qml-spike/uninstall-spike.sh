#!/usr/bin/env bash
set -uo pipefail
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript tabspike >/dev/null 2>&1
kwriteconfig6 --file kwinrc --group Plugins --key tabspikeEnabled false
qdbus6 org.kde.KWin /KWin reconfigure
kpackagetool6 --type=KWin/Script --remove tabspike
echo "Experiment removed."
