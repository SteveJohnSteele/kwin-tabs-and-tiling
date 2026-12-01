// EXPERIMENT. Throw-away script that answers four questions about a pure KWin QML script:
//   1. Can it create its own windows (a tab bar) at all?
//   2. Can it place them where it wants and make them follow another window?
//   3. Do clicks and drags on them work, without stealing focus from the window below?
//   4. Can it show a translucent, click-through, always-on-top overlay (a drop zone)?
// Everything is reported to the journal with the prefix "tabspike:".
//   journalctl --user -b | grep tabspike
import QtQuick
import QtQuick.Window
import org.kde.kwin

Item {
    id: root

    property var followed: null
    property int barH: 30
    property int lastX: 0
    property bool dragging: false

    function log() {
        var parts = ["tabspike:"];
        for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
        console.log(parts.join(" "));
    }

    function usable(w) {
        return w && w.normalWindow && String(w.caption).indexOf("tabspike") !== 0;
    }

    function follow(w) {
        if (!usable(w)) return;
        if (followed && followed !== w) {
            try { followed.frameGeometryChanged.disconnect(place); } catch (e) {}
        }
        followed = w;
        try { w.frameGeometryChanged.connect(place); } catch (e) { log("cannot connect frameGeometryChanged:", e); }
        place();
    }

    function place() {
        if (!followed) return;
        var g = followed.frameGeometry;
        bar.x = g.x;
        bar.y = Math.max(0, g.y - barH);
        bar.width = g.width;
        bar.height = barH;
        bar.visible = true;
    }

    Connections {
        target: Workspace
        function onWindowActivated(w) {
            log("windowActivated:", w ? w.caption : "none", w ? ("internal=" + w.internal) : "");
            follow(w);
        }
    }

    Component.onCompleted: {
        log("loaded (question 1: if you read this line, QML scripts load)");
        follow(Workspace.activeWindow);
        report.start();
    }

    // ---- 1 + 2 + 3: a tab bar window --------------------------------------------------
    Window {
        id: bar
        title: "tabspike-bar"
        flags: Qt.FramelessWindowHint | Qt.Tool | Qt.WindowDoesNotAcceptFocus
        color: "transparent"
        visible: false
        width: 400
        height: root.barH

        Rectangle {
            anchors.fill: parent
            color: "#3b4252"
            radius: 6
            Row {
                anchors.fill: parent
                Repeater {
                    model: ["Tab one", "Tab two", "Tab three"]
                    Rectangle {
                        width: Math.min(160, bar.width / 3)
                        height: bar.height
                        color: index === 0 ? "#5e81ac" : "transparent"
                        radius: 6
                        Text { anchors.centerIn: parent; color: "white"; text: modelData }
                    }
                }
            }
            // a "lifted" tab that follows the pointer while dragging (the animation you like)
            Rectangle {
                id: lifted
                visible: root.dragging
                width: 120; height: bar.height
                x: Math.max(0, Math.min(bar.width - width, root.lastX - width / 2))
                color: "#88c0d0"; radius: 6; border.color: "white"; border.width: 2
                Text { anchors.centerIn: parent; text: "dragging"; color: "#2e3440" }
            }
        }
        MouseArea {
            anchors.fill: parent
            hoverEnabled: true
            onPressed: function (m) { root.lastX = m.x; log("bar pressed at", m.x, m.y, "(question 3)"); }
            onPositionChanged: function (m) {
                if (!pressed) return;
                root.lastX = m.x;
                if (!root.dragging) { root.dragging = true; log("drag started (question 3)"); }
            }
            onReleased: function (m) {
                if (root.dragging) log("drag released at", m.x, m.y, "cursor", Workspace.cursorPos.x, Workspace.cursorPos.y);
                else log("bar clicked");
                root.dragging = false;
            }
        }
    }

    // ---- 4: a drop-zone style overlay, shown by Meta+Shift+O for three seconds ----------
    Window {
        id: overlay
        title: "tabspike-overlay"
        flags: Qt.FramelessWindowHint | Qt.Tool | Qt.WindowStaysOnTopHint |
               Qt.WindowDoesNotAcceptFocus | Qt.WindowTransparentForInput
        color: "transparent"
        visible: false
        Rectangle { anchors.fill: parent; color: "#80f0a030"; border.color: "#f0a030"; border.width: 3
            Text { anchors.centerIn: parent; text: "Tab drop zone (experiment)"; color: "white"; font.pixelSize: 20 } }
    }
    Timer { id: overlayTimer; interval: 3000; onTriggered: overlay.visible = false }
    ShortcutHandler {
        name: "TabSpike overlay"
        text: "Tab spike: show drop-zone overlay on the active window"
        sequence: "Meta+Shift+O"
        onActivated: {
            var w = Workspace.activeWindow;
            if (!usable(w)) { log("overlay: no usable active window"); return; }
            var g = w.frameGeometry;
            overlay.x = g.x; overlay.y = g.y; overlay.width = g.width; overlay.height = g.height;
            overlay.visible = true;
            overlayTimer.restart();
            log("overlay shown over", w.caption, "(question 4)");
        }
    }

    // ---- what does KWin make of our windows? (can the old approach, placing by frameGeometry, work?) ----
    Timer {
        id: report
        interval: 2000
        onTriggered: {
            var list = Workspace.windowList(), found = 0;
            for (var i = 0; i < list.length; i++) {
                var w = list[i];
                if (String(w.caption).indexOf("tabspike") === 0) {
                    found++;
                    log("KWin sees our window:", w.caption, "internal=" + w.internal, "normalWindow=" + w.normalWindow,
                        "skipTaskbar=" + w.skipTaskbar, "geometry=" + w.frameGeometry.x + "," + w.frameGeometry.y + " " +
                        w.frameGeometry.width + "x" + w.frameGeometry.height);
                }
            }
            log("report: " + found + " of our windows are visible to KWin's window list; bar.visible=" + bar.visible,
                "bar at", bar.x, bar.y, bar.width + "x" + bar.height);
        }
    }
}
