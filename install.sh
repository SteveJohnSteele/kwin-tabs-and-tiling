#!/usr/bin/env bash
# One-step install for the current user. Safe to re-run (it upgrades in place).
#   ./install.sh                 install, start now, start at every login
#   ./install.sh --no-autostart  install and start now, but not at login
# After this the source folder is no longer needed.
# Needs: python3 with venv, kpackagetool6, kwriteconfig6, qdbus6 (normal Kubuntu/Plasma 6).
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

say "Checking prerequisites"
missing=0
for c in python3 kpackagetool6 kwriteconfig6 kreadconfig6 qdbus6; do
    command -v "$c" >/dev/null || { echo "missing: $c" >&2; missing=1; }
done
python3 -c "import venv, ensurepip" 2>/dev/null || { echo "missing: python3-venv (sudo apt install python3-venv)" >&2; missing=1; }
[ "$missing" = 0 ] || exit 1
[ "${XDG_SESSION_TYPE:-}" = "wayland" ] || echo "Note: this is not a Wayland session (XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-unset}); the tool is built for Plasma on Wayland."

say "Stopping any running copy"
# Ask a running app to hand every hidden tab window back first (older versions ignore this).
qdbus6 org.kwintabgroups.App /App DissolveAll >/dev/null 2>&1 && sleep 1
pkill -f "python.*-m tabgroups" 2>/dev/null || true
for _ in 1 2 3 4 5 6; do pgrep -f "python.*-m tabgroups" >/dev/null || break; sleep 0.5; done
pkill -9 -f "python.*-m tabgroups" 2>/dev/null || true
kq /Scripting org.kde.kwin.Scripting.unloadScript kwintabgroups >/dev/null 2>&1 || true

say "Installing the app to $app"
mkdir -p "$app" "$bin"
rm -rf "$app/tabgroups"
cp -r "$here/tabgroups" "$app/tabgroups"
find "$app/tabgroups" -name __pycache__ -prune -exec rm -rf {} +
if [ ! -x "$app/venv/bin/python" ]; then
    python3 -m venv "$app/venv"
fi
"$app/venv/bin/pip" install -q --upgrade pip >/dev/null 2>&1 || true
"$app/venv/bin/pip" install -q PySide6-Essentials

cat > "$bin/kwin-tabgroups" <<LAUNCH
#!/usr/bin/env bash
cd "$app"
exec "$app/venv/bin/python" -m tabgroups "\$@"
LAUNCH
chmod +x "$bin/kwin-tabgroups"

say "Icon and menu entry"
mkdir -p "$data/icons/hicolor/scalable/apps" "$data/applications"
cp "$here/icons/kwin-tabgroups.svg" "$data/icons/hicolor/scalable/apps/kwin-tabgroups.svg"
gtk-update-icon-cache -q -t "$data/icons/hicolor" 2>/dev/null || true
sed "s#@BIN@#$bin#g" "$here/packaging/kwin-tabgroups.desktop" > "$data/applications/kwin-tabgroups.desktop"
update-desktop-database "$data/applications" 2>/dev/null || true
kbuildsycoca6 >/dev/null 2>&1 || true
auto="$conf/autostart/kwin-tabgroups.desktop"
if [ "$autostart" = 1 ]; then
    mkdir -p "$(dirname "$auto")"
    sed "s#@BIN@#$bin#g" "$here/packaging/kwin-tabgroups.desktop" > "$auto"
else
    rm -f "$auto"
fi

say "Installing the KWin script"
# Remove in this order so no stale copy stays loaded: disable, reconfigure, unload, remove.
kwriteconfig6 --file kwinrc --group Plugins --key kwintabgroupsEnabled false
kq /KWin reconfigure >/dev/null 2>&1 || true
kq /Scripting org.kde.kwin.Scripting.unloadScript kwintabgroups >/dev/null 2>&1 || true
kpackagetool6 --type=KWin/Script --remove kwintabgroups >/dev/null 2>&1 || true
kpackagetool6 --type=KWin/Script --install "$here/kwinscript"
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

say "Starting the app"
nohup "$bin/kwin-tabgroups" >"$app/app.log" 2>&1 &
sleep 2
if pgrep -f "python.*-m tabgroups" >/dev/null; then running=1; echo "Running."; else running=0; echo "The app did not start; see $app/app.log" >&2; fi

cat <<MSG

Done. $([ "$running" = 1 ] && echo "Nothing else to do." || echo "The app is not running yet: check $app/app.log")
 - Settings: click the tray icon, or run: kwin-tabgroups --settings
   (also in the app menu: "Window Tab Groups").
 - Settings are stored in ~/.config/kwin-tabgroups/settings.json
 - $([ "$autostart" = 1 ] && echo "Starts at every login." || echo "Not started at login (re-run without --no-autostart).")
 - Logs: journalctl --user -b | grep -i tabgroups     and     $app/app.log
 - Remove everything: ./uninstall.sh
MSG
