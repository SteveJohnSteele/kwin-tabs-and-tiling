#!/usr/bin/env bash
# Install and load the experiment. Safe: it is a separate script from the real one.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.unloadScript tabspike >/dev/null 2>&1 || true
if kpackagetool6 --type=KWin/Script --list 2>/dev/null | grep -q tabspike; then
    kpackagetool6 --type=KWin/Script --upgrade "$here/tabspike"
else
    kpackagetool6 --type=KWin/Script --install "$here/tabspike"
fi
kwriteconfig6 --file kwinrc --group Plugins --key tabspikeEnabled true
qdbus6 org.kde.KWin /KWin reconfigure
sleep 1
if [ "$(qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.isScriptLoaded tabspike 2>/dev/null)" != "true" ]; then
    qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.loadScript "$data/kwin/scripts/tabspike/contents/ui/main.qml" tabspike >/dev/null || true
    qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.start >/dev/null || true
fi
echo "Loaded. Now follow the steps in README.md, then run:  journalctl --user -b | grep tabspike"
