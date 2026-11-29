#!/usr/bin/env bash
# One-step install for the current user. Safe to re-run (it upgrades in place).
#   ./install.sh                 install, start now, start at every login
#   ./install.sh --no-autostart  install and start now, but not at login
# After this the source folder is no longer needed.
# Needs: python3 with venv support, kpackagetool6, kwriteconfig6, qdbus6 (normal Kubuntu/Plasma 6).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
conf="${XDG_CONFIG_HOME:-$HOME/.config}"
app="$data/kwin-tabgroups"
bin="$HOME/.local/bin"
autostart=1
for arg in "$@"; do
    case "$arg" in
        --no-autostart) autostart=0 ;;
        *) echo "Unknown option: $arg" >&2; exit 2 ;;
    esac
done

say() { printf '\n== %s\n' "$*"; }
kq() { qdbus6 org.kde.KWin "$@"; }

say "Stopping any running copy"
pkill -f "python.*-m tabgroups" 2>/dev/null || true
kq /Scripting org.kde.kwin.Scripting.unloadScript kwintabgroups >/dev/null 2>&1 || true

say "Installing the app to $app"
mkdir -p "$app" "$bin"
rm -rf "$app/tabgroups"
cp -r "$here/tabgroups" "$app/tabgroups"
find "$app/tabgroups" -name __pycache__ -prune -exec rm -rf {} +
if [ ! -x "$app/venv/bin/python" ]; then
    python3 -m venv "$app/venv" || { echo "python3-venv is missing: sudo apt install python3-venv" >&2; exit 1; }
fi
"$app/venv/bin/pip" install -q --upgrade pip >/dev/null 2>&1 || true
"$app/venv/bin/pip" install -q PySide6-Essentials

cat > "$bin/kwin-tabgroups" <<LAUNCH
#!/usr/bin/env bash
cd "$app"
exec "$app/venv/bin/python" -m tabgroups "\$@"
LAUNCH
chmod +x "$bin/kwin-tabgroups"

say "Installing the KWin script"
if kpackagetool6 --type=KWin/Script --list 2>/dev/null | grep -q 'kwintabgroups'; then
    kpackagetool6 --type=KWin/Script --upgrade "$here/kwinscript"
else
    kpackagetool6 --type=KWin/Script --install "$here/kwinscript"
fi
kwriteconfig6 --file kwinrc --group Plugins --key kwintabgroupsEnabled true
# This script tiles windows itself; Polonium would fight it.
if [ "$(kreadconfig6 --file kwinrc --group Plugins --key poloniumEnabled 2>/dev/null)" = "true" ]; then
    kwriteconfig6 --file kwinrc --group Plugins --key poloniumEnabled false
    kq /Scripting org.kde.kwin.Scripting.unloadScript polonium >/dev/null 2>&1 || true
    echo "Polonium was on: switched it off."
fi
kq /KWin reconfigure
sleep 1
if [ "$(kq /Scripting org.kde.kwin.Scripting.isScriptLoaded kwintabgroups 2>/dev/null)" != "true" ]; then
    kq /Scripting org.kde.kwin.Scripting.loadScript "$data/kwin/scripts/kwintabgroups/contents/code/main.js" kwintabgroups >/dev/null 2>&1 || true
    kq /Scripting org.kde.kwin.Scripting.start >/dev/null 2>&1 || true
fi

say "Menu entry and autostart"
entry="[Desktop Entry]
Type=Application
Name=Window Tab Groups
Comment=Tab groups and tiling for windows
Exec=$bin/kwin-tabgroups
Icon=preferences-system-windows
Terminal=false
Categories=Utility;
StartupWMClass=kwin-tabgroups
StartupNotify=false"
mkdir -p "$data/applications"
printf '%s\n' "$entry" > "$data/applications/kwin-tabgroups.desktop"
update-desktop-database "$data/applications" 2>/dev/null || true
kbuildsycoca6 >/dev/null 2>&1 || true
auto="$conf/autostart/kwin-tabgroups.desktop"
if [ "$autostart" = 1 ]; then
    mkdir -p "$(dirname "$auto")"
    printf '%s\n' "$entry" > "$auto"
else
    rm -f "$auto"
fi

say "Starting the app"
nohup "$bin/kwin-tabgroups" >"$app/app.log" 2>&1 &
sleep 2
running=0
if pgrep -f "python.*-m tabgroups" >/dev/null; then running=1; echo "Running."; else echo "The app did not start; see $app/app.log" >&2; fi

cat <<MSG

Done. $([ "$running" = 1 ] && echo "The script is loaded and the app is running: nothing else to do." || echo "The script is loaded, but the app is not running yet: check the log below.")
 - Settings: System Settings > Window Management > KWin Scripts > configure button.
 - App menu entry: "Window Tab Groups". Tray icon: dissolve groups / quit.
 - $([ "$autostart" = 1 ] && echo "Starts at every login." || echo "Not started at login (re-run without --no-autostart).")
 - Logs: journalctl --user -b | grep -i tabgroups     and     $app/app.log
 - Remove everything: ./uninstall.sh
MSG
