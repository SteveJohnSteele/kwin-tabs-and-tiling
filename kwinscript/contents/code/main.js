/*
 * tabs-and-tiling bridge. Runs inside KWin as an ordinary KWin script (the same
 * mechanism Polonium uses); KWin itself is not modified.
 *
 * The standalone Qt app owns the group model and the tab bars. This script is
 * the only part that can see and place windows on Wayland, so it:
 *   - tiles windows (binary space partitioning, like Polonium),
 *   - reports windows, title changes, activations and drags to the app,
 *   - executes the app's commands (group / ungroup / follow / followStop),
 *   - keeps each tab bar glued to its group's active window locally, so
 *     dragging a group does not wait on a D-Bus round trip.
 *
 * Tiling and grouping share one idea: the tiler lays out *units*. A unit is a
 * free window, or a whole tab group (which fills one tile, bar included).
 *
 * Transport: one D-Bus method, org.tabsandtiling.App.Event(json) -> json list of
 * commands. A 50 ms poll collects commands the app wants to send unprompted.
 */
"use strict";

var SERVICE = "org.tabsandtiling.App";
var PATH = "/App";
var IFACE = "org.tabsandtiling.App";

var BAR_H = 30;              // tab bar height; follows the barHeight setting (the app reads the same setting)
var POLL_MS = 50;
var TICK_MS = 25;            // drag session update rate
var CONFIG_MS = 2000;        // how often settings are re-read (KWin does not notify scripts)
var DEAD_APP_MS = 3000;      // no reply from the app for this long => release all groups
var SCREENS_SETTLE_MS = 1500; // wait after a monitor change before laying everything out again
var OWN = "tabs-and-tiling";
var DEFAULT_IGNORE_CLASS = "krunner,plasmashell,spectacle,org.kde.polkit-kde-authentication-agent-1";
var AREA = (typeof KWin !== "undefined" && KWin && KWin.PlacementArea !== undefined) ? KWin.PlacementArea : 0;

var groups = {};      // gid -> {members: [id], active: id, rect: {x,y,w,h}}  (rect includes the bar strip)
var memberOf = {};    // window id -> gid
var sizeHint = {};    // window id -> {w,h} content size it had when it left a group
var tracked = {};
var internal = 0;     // >0 while we change `minimized` ourselves
var session = null;   // active drag: real title-bar drag ("window") or tab drag ("tab")
var moveInfo = null;  // the interactive move/resize in progress: {id, mode: "move"|"resize"}
var lastReply = Date.now();
var starting = true;

function log() { print("[tabsandtiling] " + Array.prototype.join.call(arguments, " ")); }

// ---- settings (System Settings > Window Management > KWin Scripts) --------------
var cfg = { tilingEnabled: true, gap: 8, marginTop: 8, marginBottom: 8, marginLeft: 8, marginRight: 8,
            resizeEdges: false, insertInActive: false, newWindowFirst: false,
            dragDelay: 80, barHeight: 30, ignoreClass: [], ignoreTitle: [],
            autoTabClass: [], autoTabTitle: [], noAutoTabClass: [], noAutoTabTitle: [] };
var fileSig = "";

function toInt(v, d, lo, hi) {
    var n = parseInt(String(v), 10);
    if (isNaN(n)) n = d;
    return Math.max(lo, Math.min(hi, n));
}
function toBool(v, d) {
    if (v === undefined || v === null) return d;
    var s = String(v).toLowerCase();
    return !(s === "false" || s === "0" || s === "");
}
function toList(v) {
    return String(v === undefined || v === null ? "" : v).split(/[,;\n]/)
        .map(function (s) { return s.trim().toLowerCase(); })
        .filter(function (s) { return s.length > 0; });
}
// KWin gives scripts a cached copy of their settings that does not refresh after "Apply".
// So the app also reads kwinrc itself and relays the values (command "config"); those win.
// KConfig does not write a value that equals its default, so a key missing from the relayed
// values means "default", not "ask KWin's stale copy". Before the app has sent anything,
// readConfig is all there is.
var relayed = {};
var relayActive = false;
function setting(key, def) {
    if (relayActive) return (key in relayed) ? relayed[key] : def;
    return readConfig(key, def);
}
function readFileCfg() {
    return {
        tilingEnabled: toBool(setting("tilingEnabled", true), true),
        gap: toInt(setting("gap", 8), 8, 0, 100),
        marginTop: toInt(setting("marginTop", 8), 8, 0, 400),
        marginBottom: toInt(setting("marginBottom", 8), 8, 0, 400),
        marginLeft: toInt(setting("marginLeft", 8), 8, 0, 400),
        marginRight: toInt(setting("marginRight", 8), 8, 0, 400),
        resizeEdges: toBool(setting("resizeEdges", false), false),
        insertInActive: toBool(setting("insertInActive", false), false),
        newWindowFirst: toBool(setting("newWindowFirst", false), false),
        dragDelay: toInt(setting("dragDelay", 80), 80, 0, 1000),
        barHeight: toInt(setting("barHeight", 30), 30, 20, 60),
        ignoreClass: toList(setting("ignoreClass", DEFAULT_IGNORE_CLASS)),
        ignoreTitle: toList(setting("ignoreTitle", "")),
        autoTabClass: toList(setting("autoTabClass", "")),
        autoTabTitle: toList(setting("autoTabTitle", "")),
        noAutoTabClass: toList(setting("noAutoTabClass", "")),
        noAutoTabTitle: toList(setting("noAutoTabTitle", ""))
    };
}
// Adopt the settings file's values only when the file itself changed, so the
// toggle-tiling shortcut is not undone by the next poll.
function checkConfig(initial) {
    var f = readFileCfg(), sig = JSON.stringify(f);
    if (sig === fileSig) return;
    fileSig = sig;
    var oldBar = BAR_H;
    cfg = f;
    BAR_H = cfg.barHeight;
    log("settings:", sig);
    if (initial) return;
    reconcileTiling();
    if (BAR_H !== oldBar) {                       // bars and content areas change size: lay every group out again
        reapplyGroups();
        later(400, reapplyGroups);                // the app resizes its bar windows a moment after it sees the setting
    }
}
function reapplyGroups() {
    Object.keys(groups).forEach(function (gid) { if (groups[gid].rect) applyGroup(gid, true); });
}

// ---- window helpers -------------------------------------------------------
function idOf(w) { return String(w.internalId); }
function low(s) { return String(s || "").toLowerCase(); }
function isOwn(w) { return low(w.resourceClass).indexOf(OWN) >= 0 || low(w.desktopFileName).indexOf(OWN) >= 0; }
function isBar(w) { return isOwn(w) && String(w.caption).indexOf("tabsandtiling-bar:") === 0; }
function barGid(w) { return parseInt(String(w.caption).split(":")[1], 10); }
function isOverlay(w) { return isOwn(w) && String(w.caption).indexOf("tabsandtiling-overlay") === 0; }
// Real application windows only: not our own bars/overlays, and not tooltips, popups, OSDs or
// other short-lived windows (a decoration tooltip such as "Close" must never be tiled).
function managed(w) {
    if (!w || !w.normalWindow || isOwn(w)) return false;
    // strict === true: a property that is missing or not a plain boolean must never hide a real window
    var flags = ["internal", "popupWindow", "tooltip", "notification", "criticalNotification",
                 "onScreenDisplay", "dndIcon", "splash", "dropdownMenu", "popupMenu", "comboBox"];
    for (var i = 0; i < flags.length; i++) if (w[flags[i]] === true) return false;
    return true;
}

// A dialog is not a "normal window" to KWin, but auto tab must see it (qBittorrent's download
// dialog): it is tracked and can be a tab, but it is never tiled.
function dialogOk(w) {
    if (!w || isOwn(w) || w.dialog !== true) return false;
    var flags = ["internal", "popupWindow", "tooltip", "notification", "criticalNotification",
                 "onScreenDisplay", "dndIcon", "splash", "dropdownMenu", "popupMenu", "comboBox"];
    for (var i = 0; i < flags.length; i++) if (w[flags[i]] === true) return false;
    return true;
}
function known(w) { return managed(w) || dialogOk(w); }

function findWindow(id) {
    var l = workspace.windowList();
    for (var i = 0; i < l.length; i++) if (idOf(l[i]) === id) return l[i];
    return null;
}
function findBar(gid) {
    var l = workspace.windowList();
    for (var i = 0; i < l.length; i++) if (isBar(l[i]) && barGid(l[i]) === gid) return l[i];
    return null;
}
function findOverlay(kind) {          // kind: "tab" or "tile"
    var l = workspace.windowList();
    for (var i = 0; i < l.length; i++) if (isOverlay(l[i]) && String(l[i].caption) === "tabsandtiling-overlay:" + kind) return l[i];
    return null;
}

function rectOf(w) {
    var g = w.frameGeometry;
    return { x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.width), h: Math.round(g.height) };
}
// Assign the whole rect at once; partial updates are unreliable (KDE bug 469834).
function setRect(w, r) {
    w.frameGeometry = { x: r.x, y: r.y, width: r.w, height: r.h,
                        left: r.x, right: r.x + r.w, top: r.y, bottom: r.y + r.h };
}
function sameRect(a, b) {
    return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
}
function copyRect(r) { return { x: r.x, y: r.y, w: r.w, h: r.h }; }
function setMin(w, v) {
    if (w.minimized === v) return;
    internal++;
    try { w.minimized = v; } finally { internal--; }
}
function contentOf(r) { return { x: r.x, y: r.y + BAR_H, w: r.w, h: Math.max(r.h - BAR_H, 80) }; }
function raise(w) { if (workspace.raiseWindow) workspace.raiseWindow(w); }
function onThisDesktop(w) {
    try {
        if (w.onAllDesktops) return true;
        var d = w.desktops;
        return !d || d.length === 0 || d.indexOf(workspace.currentDesktop) >= 0;
    } catch (e) { return true; }
}

// ---- transport ------------------------------------------------------------
function send(obj, done) {
    callDBus(SERVICE, PATH, IFACE, "Event", JSON.stringify(obj), function (reply) {
        onReply(reply);
        if (done) { try { done(); } catch (e) { log("callback failed:", e); } }
    });
}
function onReply(reply) {
    lastReply = Date.now();
    if (Array.isArray(reply)) reply = reply[0];
    if (reply === undefined || reply === null || reply === "") return;
    var cmds;
    try { cmds = JSON.parse(String(reply)); } catch (e) { log("bad reply:", e); return; }
    cmds.forEach(function (c) {
        try { run(c); } catch (e) { log("command failed:", JSON.stringify(c), e); }
    });
}
function run(c) {
    switch (c.c) {
    case "snapshot": return snapshot();
    case "config": relayed = c.values || {}; relayActive = true; return checkConfig(false);
    case "group": return handleGroup(c);
    case "ungroup": return handleUngroup(c);
    case "follow": return handleFollow(c);
    case "followStop": return finishSession();
    }
}

// ==== tiling ===================================================================
// One binary tree per (output, virtual desktop), built the way Polonium builds its own.
// Leaves hold a unit key: a window id, or "g<gid>" for a tab group. Splits hold the share
// given to the first child. Their orientation is NOT stored: it alternates with depth (root
// side by side, its children stacked, and so on), so it follows the layout and flips when a
// subtree moves up a level after a window leaves. `dir` is only filled in by layoutNode.
var trees = {};        // key -> {key, output, desktop, root}
var unitTree = {};     // unit key -> tree that holds it
var floating = {};     // unit -> true: the user floated it with the shortcut

function unitKey(id) { return memberOf[id] !== undefined ? "g" + memberOf[id] : id; }
function isGroupUnit(u) { return u.charAt(0) === "g"; }
function gidOfUnit(u) { return parseInt(u.substr(1), 10); }

function listHas(list, v) {
    v = low(v);
    return v.length > 0 && list.indexOf(v) >= 0;
}
function ignored(w) {
    if (listHas(cfg.ignoreClass, w.resourceClass) || listHas(cfg.ignoreClass, w.resourceName)) return true;
    var t = low(w.caption);
    for (var i = 0; i < cfg.ignoreTitle.length; i++) if (t.indexOf(cfg.ignoreTitle[i]) >= 0) return true;
    return false;
}
function ruleMatch(classes, titles, w) {
    if (listHas(classes, w.resourceClass) || listHas(classes, w.resourceName)) return true;
    var t = low(w.caption);
    for (var i = 0; i < titles.length; i++) if (t.indexOf(titles[i]) >= 0) return true;
    return false;
}
// A new window gets NO tile until the app has said whether it becomes a tab: the app checks the
// Auto tab rules first (in Python), and only a window that is not tabbed gets a tile of its own.
var held = {};      // window id -> true: waiting for the app's answer to "added"
function tileAfterAnswer(w) {
    var id = idOf(w);
    held[id] = true;
    var release = function () {
        if (!held[id]) return;               // already released
        delete held[id];
        if (memberOf[id] === undefined && findWindow(id)) tilingAddWin(w);
    };
    later(1500, release);                    // the app did not answer: tile it so it is never left out
    return release;
}
function tileable(w, ignoreMin, ignoreFloat) {
    if (!cfg.tilingEnabled || !managed(w)) return false;
    if (!ignoreFloat && floating[idOf(w)]) return false;
    if (ignored(w)) return false;
    if (!ignoreMin && w.minimized) return false;
    if (w.fullScreen || w.dialog || w.transient) return false;
    if (w.resizeable === false) return false;
    return true;
}

function desktopOf(w) {
    try {
        if (w.onAllDesktops || !w.desktops || w.desktops.length === 0) return workspace.currentDesktop;
        return w.desktops[0];
    } catch (e) { return workspace.currentDesktop; }
}
function outputAt(pt, fallback) {
    try {
        if (workspace.screenAt) { var o = workspace.screenAt(pt); if (o) return o; }
    } catch (e) { /* use fallback */ }
    return fallback;
}
function treeFor(output, desktop) {
    var key = String(output ? output.name : "") + "|" + String(desktop ? desktop.id : "");
    var tree = trees[key];
    if (!tree) return (trees[key] = { key: key, outputName: String(output ? output.name : ""), output: output, desktop: desktop, root: null });
    // A monitor that sleeps or is unplugged comes back under the same name as a new object.
    if (output) tree.output = output;
    if (desktop) tree.desktop = desktop;
    return tree;
}
// The connected output a layout belongs to, or null while its monitor is gone. A stored output
// object dies with its monitor, so it is looked up again by name.
function liveOutput(tree) {
    var l = workspace.screens;
    if (!l || l.length === undefined) return tree.output;        // no list in this KWin build
    for (var i = 0; i < l.length; i++) if (l[i] && String(l[i].name) === tree.outputName) return l[i];
    return null;
}
// The work area of a layout's screen, or null when it has none (monitor gone): never a guess.
function areaOf(tree) {
    var out = liveOutput(tree), r = null;
    if (!out) return null;
    tree.output = out;
    try { r = workspace.clientArea(AREA, out, tree.desktop); } catch (e) { log("no work area for", tree.key + ":", e); }
    if (!r || !(r.width > 0)) r = out.geometry;
    if (!r || !(r.width > 0)) return null;
    return { x: r.x, y: r.y, w: r.width, h: r.height };
}

function eachLeaf(node, fn) {
    if (!node) return;
    if (node.unit !== undefined) { fn(node); return; }
    eachLeaf(node.a, fn);
    eachLeaf(node.b, fn);
}
function findLeaf(root, unit) {
    var found = null;
    eachLeaf(root, function (l) { if (l.unit === unit) found = l; });
    return found;
}
function splitLeaf(tree, target, leaf, newFirst) {       // the new leaf goes second unless newFirst
    var split = { dir: "h", ratio: 0.5, a: newFirst ? leaf : target, b: newFirst ? target : leaf, parent: target.parent, rect: null };
    if (target.parent) {
        if (target.parent.a === target) target.parent.a = split; else target.parent.b = split;
    } else {
        tree.root = split;
    }
    target.parent = split;
    leaf.parent = split;
}
function removeLeaf(tree, leaf) {
    var p = leaf.parent;
    if (!p) { tree.root = null; return; }
    var sib = p.a === leaf ? p.b : p.a;
    sib.parent = p.parent;
    if (!p.parent) tree.root = sib;
    else if (p.parent.a === p) p.parent.a = sib;
    else p.parent.b = sib;
}
// New units go where Polonium puts them ("shallow" insertion): the shallowest tile, searching
// breadth first and left before right, is split; its window stays first, the new one goes second.
// Setting "insert next to the active window" splits the focused tile instead; "new window first"
// puts the newcomer before the existing one rather than after it.
function insertUnit(unit, tree, nearActive) {
    var leaf = { unit: unit, parent: null, rect: null };
    unitTree[unit] = tree;
    if (!tree.root) { tree.root = leaf; return; }
    if (nearActive && cfg.insertInActive) {
        var aw = workspace.activeWindow, au = aw && managed(aw) ? unitKey(idOf(aw)) : null;
        var al = au && au !== unit && unitTree[au] === tree ? findLeaf(tree.root, au) : null;
        if (al) { splitLeaf(tree, al, leaf, cfg.newWindowFirst); return; }
    }
    var queue = [tree.root];
    while (queue.length > 0) {
        var n = queue.shift();
        if (n.unit !== undefined) { splitLeaf(tree, n, leaf, cfg.newWindowFirst); return; }
        queue.push(n.a, n.b);
    }
}
function removeUnit(unit) {
    var tree = unitTree[unit];
    if (!tree) return null;
    var leaf = findLeaf(tree.root, unit);
    if (leaf) removeLeaf(tree, leaf);
    delete unitTree[unit];
    return tree;
}

function inset(a) {                 // the screen's work area minus the per-side margins
    return { x: a.x + cfg.marginLeft, y: a.y + cfg.marginTop,
             w: Math.max(0, a.w - cfg.marginLeft - cfg.marginRight),
             h: Math.max(0, a.h - cfg.marginTop - cfg.marginBottom) };
}
function layoutNode(node, r, depth) {
    node.rect = r;
    if (node.unit !== undefined) return;
    node.dir = depth % 2 === 0 ? "h" : "v";
    var gap = cfg.gap, a, b;
    if (node.dir === "h") {
        var aw = Math.round(Math.max(0, r.w - gap) * node.ratio);
        a = { x: r.x, y: r.y, w: aw, h: r.h };
        b = { x: r.x + aw + gap, y: r.y, w: Math.max(0, r.w - gap - aw), h: r.h };
    } else {
        var ah = Math.round(Math.max(0, r.h - gap) * node.ratio);
        a = { x: r.x, y: r.y, w: r.w, h: ah };
        b = { x: r.x, y: r.y + ah + gap, w: r.w, h: Math.max(0, r.h - gap - ah) };
    }
    layoutNode(node.a, a, depth + 1);
    layoutNode(node.b, b, depth + 1);
}
function placeUnit(unit, r) {
    if (moveInfo && unitKey(moveInfo.id) === unit) return;          // being dragged right now
    if (session && unitKey(session.id) === unit) return;
    if (isGroupUnit(unit)) {
        var gid = gidOfUnit(unit), g = groups[gid];
        if (!g) return;
        g.rect = copyRect(r);
        applyGroup(gid, true);                                       // true: do not steal focus
        return;
    }
    var w = findWindow(unit);
    if (!w || w.fullScreen) return;
    try { w.setMaximize(false, false); } catch (e) { /* not maximized */ }
    if (!sameRect(rectOf(w), r)) setRect(w, r);
}
function retile(tree) {
    if (!tree || !tree.root) return;
    try {
        var area = areaOf(tree);
        if (!area) return;                      // laid out again when the monitor is back
        layoutNode(tree.root, inset(area), 0);
        eachLeaf(tree.root, function (l) { placeUnit(l.unit, l.rect); });
    } catch (e) { log("retile failed:", e); }
}

function tilingAddWin(w, pt) {
    var id = idOf(w);
    if (unitTree[id] || memberOf[id] !== undefined || held[id] || !tileable(w)) return;
    var out = pt ? outputAt(pt, w.output) : w.output;           // `pt` only picks the screen
    var tree = treeFor(out, pt ? workspace.currentDesktop : desktopOf(w));
    insertUnit(id, tree, !!pt || !starting);
    retile(tree);
}
function tilingRemoveUnit(unit) { retile(removeUnit(unit)); }

// A window changed in a way that may make it (in)eligible: title, fullscreen, minimized.
function reevaluate(w) {
    var id = idOf(w);
    if (memberOf[id] !== undefined) return;
    if (session && session.id === id) return;
    if (moveInfo && moveInfo.id === id) return;
    var tiled = !!unitTree[id], want = tileable(w);
    if (tiled && !want) tilingRemoveUnit(id);
    else if (!tiled && want) tilingAddWin(w);
}
var followingGroup = false;
// The visible tab of a group was sent to another desktop or screen: the bar, the hidden tabs and the
// group's tile all go with it (otherwise the bar stays behind and the other tabs reappear on the old desktop).
function deskSig(w) {
    try {
        if (w.onAllDesktops) return "all";
        return (w.desktops || []).map(function (d) { return String(d.id); }).sort().join(",");
    } catch (e) { return ""; }
}
// Every window of a group, and its bar, belong on the active window's desktop. If any does not (a tab was
// dragged to another desktop in Overview, say), bring it back in line.
function reconcileGroup(gid) {
    var g = groups[gid], a = g && findWindow(g.active);
    if (!a) return;
    var sig = deskSig(a), bad = false;
    g.members.map(findWindow).concat([findBar(gid)]).forEach(function (m) { if (m && deskSig(m) !== sig) bad = true; });
    if (bad) groupFollows(a);
}
function groupFollows(w) {
    var id = idOf(w), gid = memberOf[id], g = groups[gid];
    if (!g || followingGroup) return;
    if (g.active !== id) {                          // a hidden tab was moved on its own: it goes back to the group's desktop
        var act = findWindow(g.active);
        if (act && deskSig(act) !== deskSig(w)) reconcileGroup(gid);
        return;
    }
    if ((session && session.id === id) || (moveInfo && moveInfo.id === id)) return;
    followingGroup = true;
    try {
        var targets = g.members.map(findWindow).concat([findBar(gid)]);
        targets.forEach(function (m) {
            if (!m || m === w) return;
            try {
                if (w.onAllDesktops) m.onAllDesktops = true;
                else { if (m.onAllDesktops) m.onAllDesktops = false; m.desktops = w.desktops.slice(); }
            } catch (e) { log("group: could not move", String(m.caption), "to the desktop:", e); }
            try {
                if (workspace.sendClientToScreen && m.output !== w.output) workspace.sendClientToScreen(m, w.output);
            } catch (e) { log("group: could not move", String(m.caption), "to the screen:", e); }
        });
        var unit = "g" + gid, tree = unitTree[unit];
        var dbg = treeFor(w.output, desktopOf(w));
        var leaves = [];
        eachLeaf(dbg.root, function (l) { leaves.push(l.unit); });
        log("group", gid, "follow: tile in layout", tree ? tree.key : "NONE", "; target layout", dbg.key, "already holds", leaves.join(",") || "nothing");
        if (tree) {
            var dest = dbg;
            if (dest !== tree) {
                removeUnit(unit);
                insertUnit(unit, dest);
                retile(tree);
                retile(dest);
                var after = [];
                eachLeaf(dest.root, function (l) { after.push(l.unit + "=" + (l.rect ? [l.rect.x, l.rect.y, l.rect.w, l.rect.h].join(":") : "?")); });
                log("group", gid, "moved with its active tab to another desktop or screen; layout now", after.join(" "));
            }
        }
        placeBar(gid);
    } finally { followingGroup = false; }
}
// The layout of a desktop is applied when you arrive on it: KWin does not resize windows that are on a
// desktop you are not looking at, so a group sent there would otherwise keep its old size until clicked.
function onArriveAtDesktop() {
    Object.keys(groups).forEach(reconcileGroup);        // fix any window or bar that is on the wrong desktop
    var cur = workspace.currentDesktop;
    Object.keys(trees).forEach(function (k) {
        var t = trees[k];
        if (!t || !t.root || !t.desktop || t.desktop.id !== cur.id) return;
        eachLeaf(t.root, function (l) {
            if (!isGroupUnit(l.unit)) return;
            var g = groups[gidOfUnit(l.unit)], a = g && findWindow(g.active);
            if (a) log("arrived on a desktop: group", gidOfUnit(l.unit), "active window is", JSON.stringify(rectOf(a)), "layout wants", JSON.stringify(l.rect));
        });
        retile(t);
    });
}
function onPlacementChanged(w) {            // moved to another output or desktop
    var id = idOf(w), tree = unitTree[id];
    if (memberOf[id] !== undefined) { groupFollows(w); return; }
    if (!tree) return;
    if ((session && session.id === id) || (moveInfo && moveInfo.id === id)) return;
    var dest = treeFor(w.output, desktopOf(w));
    if (dest === tree) return;
    removeUnit(id);
    insertUnit(id, dest);
    retile(tree);
    retile(dest);
}

// A group takes over the tile of whichever member was tiled; other members' own tiles go.
function tilingOnGroup(gid) {
    if (!cfg.tilingEnabled || floating["g" + gid]) return false;
    var g = groups[gid], unit = "g" + gid, tree = unitTree[unit], changed = false;
    if (!tree) {
        var keep = null;
        g.members.forEach(function (id) { if (!keep && unitTree[id]) keep = id; });
        if (!keep) return false;                                     // none of them was tiled
        tree = unitTree[keep];
        findLeaf(tree.root, keep).unit = unit;
        unitTree[unit] = tree;
        delete unitTree[keep];
        changed = true;
    }
    var others = [];     // a joining window may sit in another screen's layout: that one needs tidying too
    g.members.forEach(function (id) {
        if (unitTree[id]) { var t = removeUnit(id); if (t && t !== tree && others.indexOf(t) < 0) others.push(t); changed = true; }
    });
    others.forEach(retile);
    if (changed) {
        retile(tree);
    } else {
        var lf = findLeaf(tree.root, unit);
        if (lf && lf.rect) g.rect = copyRect(lf.rect);
    }
    return true;
}
// A group is going away: its tile passes to a remaining member (the rest split off it).
function tilingDissolve(unit, remaining, ignoreMin) {
    var tree = unitTree[unit];
    if (!tree) return null;
    var leaf = findLeaf(tree.root, unit);
    delete unitTree[unit];
    if (!leaf) return tree;
    var wins = remaining.filter(function (id) {
        var w = findWindow(id);
        return w && tileable(w, ignoreMin);
    });
    if (wins.length === 0) { removeLeaf(tree, leaf); return tree; }
    leaf.unit = wins[0];
    unitTree[wins[0]] = tree;
    var target = leaf;                               // the rest share the group's old tile
    wins.slice(1).forEach(function (id) {
        var nl = { unit: id, parent: null, rect: null };
        unitTree[id] = tree;
        splitLeaf(tree, target, nl);
        target = nl;
    });
    return tree;
}

// A dragged window released over no target: move it to the layout of the screen it is on,
// or snap back into its tile. Untiled (floating) windows stay wherever they were dropped.
function tilingMoved(id, w) {
    var unit = unitKey(id), tree = unitTree[unit];
    if (!tree) return;
    var pt = workspace.cursorPos;
    var dest = treeFor(outputAt(pt, w.output), desktopOf(w));
    if (dest !== tree) {
        removeUnit(unit);
        insertUnit(unit, dest);
        retile(tree);
        retile(dest);
        return;
    }
    retile(tree);
}
// ---- dropping on a tile (Polonium's placeWindow) -----------------------------------
// The dragged unit leaves its old place first (its sibling takes over the parent's space),
// then the target tile is split. How it is split depends on the layout, not on the pointer:
// the orientation is fixed by the target's depth after the removal; the pointer only decides
// which side the dragged unit takes (right half for side-by-side, bottom half for stacked).
function depthOf(node) {
    var d = 0;
    for (var n = node; n.parent; n = n.parent) d++;
    return d;
}
function dropSecond(depth, rightHalf, bottomHalf) { return depth % 2 === 0 ? rightHalf : bottomHalf; }
function tilingDrop(s, t) {
    var tree = unitTree[t.unit];
    var target = tree ? findLeaf(tree.root, t.unit) : null;
    if (!target) return;
    var old = removeUnit(s.unit);
    delete floating[s.unit];                          // dragging a floated window or group into a tile re-tiles it
    var leaf = { unit: s.unit, parent: null, rect: null };
    unitTree[s.unit] = tree;
    splitLeaf(tree, target, leaf, !dropSecond(depthOf(target), t.rightHalf, t.bottomHalf));
    retile(tree);
    if (old && old !== tree) retile(old);
}
function cloneNode(n, parent) {
    var c = n.unit !== undefined ? { unit: n.unit, parent: parent, rect: null }
                                 : { ratio: n.ratio, dir: n.dir, parent: parent, rect: null };
    if (n.unit === undefined) { c.a = cloneNode(n.a, c); c.b = cloneNode(n.b, c); }
    return c;
}
// Where the dragged unit would land if dropped now: the same steps run on a copy of the tree.
function previewDrop(tree, s, targetUnit, rightHalf, bottomHalf) {
    var area = areaOf(tree);
    if (!area) return null;
    var copy = { root: cloneNode(tree.root, null) };
    if (unitTree[s.unit] === tree) {
        var mine = findLeaf(copy.root, s.unit);
        if (mine) removeLeaf(copy, mine);
    }
    var target = findLeaf(copy.root, targetUnit);
    if (!target) return null;
    var leaf = { unit: s.unit, parent: null, rect: null };
    splitLeaf(copy, target, leaf, !dropSecond(depthOf(target), rightHalf, bottomHalf));
    layoutNode(copy.root, inset(area), 0);
    return leaf.rect ? copyRect(leaf.rect) : null;
}

// Dragging an edge changes the split ratio of the nearest split on that edge.
function adjustEdge(leaf, dir, side, delta) {
    if (Math.abs(delta) < 2) return;
    for (var node = leaf; node.parent; node = node.parent) {
        var p = node.parent;
        if (p.dir === dir && ((side === "a" && p.a === node) || (side === "b" && p.b === node))) {
            var span = (dir === "h" ? p.rect.w : p.rect.h) - cfg.gap;
            if (span > 0) p.ratio = Math.max(0.1, Math.min(0.9, p.ratio + delta / span));
            return;
        }
    }
}
function tilingResized(id, w) {
    var unit = unitKey(id), tree = unitTree[unit];
    if (!tree) return;
    var leaf = findLeaf(tree.root, unit);
    if (!leaf || !leaf.rect) return;
    if (!cfg.resizeEdges) { retile(tree); return; }      // setting off: snap back
    var now;
    if (isGroupUnit(unit)) {
        var g = groups[gidOfUnit(unit)];
        if (!g || !g.rect) { retile(tree); return; }
        now = g.rect;
    } else {
        now = rectOf(w);
    }
    var old = leaf.rect;
    adjustEdge(leaf, "h", "a", (now.x + now.w) - (old.x + old.w));
    adjustEdge(leaf, "h", "b", now.x - old.x);
    adjustEdge(leaf, "v", "a", (now.y + now.h) - (old.y + old.h));
    adjustEdge(leaf, "v", "b", now.y - old.y);
    retile(tree);
}

function rebuildTiling() {
    trees = {};
    unitTree = {};
    if (!cfg.tilingEnabled) return;
    Object.keys(groups).forEach(function (gid) {
        var g = groups[gid], a = g && findWindow(g.active);
        if (!a || a.fullScreen || floating["g" + gid]) return;
        var tree = treeFor(a.output, desktopOf(a));
        insertUnit("g" + gid, tree);
        retile(tree);
    });
    workspace.windowList().forEach(function (w) { tilingAddWin(w); });
}

// A settings change adjusts the layout in place (new ignore rules, new gap) rather
// than rebuilding it, so the user's arrangement and resized splits survive.
function reconcileTiling() {
    if (!cfg.tilingEnabled || Object.keys(unitTree).length === 0) { rebuildTiling(); return; }
    Object.keys(unitTree).forEach(function (u) {
        if (isGroupUnit(u)) return;
        var w = findWindow(u);
        if (!w || !tileable(w)) tilingRemoveUnit(u);
    });
    workspace.windowList().forEach(function (w) { tilingAddWin(w); });
    retileAll();
}

// A monitor was connected, removed, resized or rescaled. Panels return a moment after their
// monitor and shrink the work area, so the layouts are applied once more after they settle.
function retileAll() { Object.keys(trees).forEach(function (k) { retile(trees[k]); }); }
var screensPending = false;
function onScreensChanged() {
    if (screensPending) return;
    screensPending = true;
    later(SCREENS_SETTLE_MS, function () { screensPending = false; retileAll(); });
}

function toggleTiling() {
    cfg.tilingEnabled = !cfg.tilingEnabled;
    rebuildTiling();
}
// Meta+Shift+F: a tiled window (or group) is floated and its neighbours grow into the space;
// a floated one is put back into the layout. Ignore rules are always obeyed: a window that
// matches one is never tiled, so the shortcut does nothing for it.
function toggleFloat() {
    var w = workspace.activeWindow;
    if (!managed(w)) { log("float: no active window to toggle"); return; }
    var id = idOf(w), unit = unitKey(id);          // a tab group floats and tiles as one
    if (unitTree[unit]) {
        floating[unit] = true;
        tilingRemoveUnit(unit);
        log("float:", unit, "floated");
        return;
    }
    if (!isGroupUnit(unit) && ignored(w)) { log("float:", id, "matches an ignore rule; never tiled"); return; }
    delete floating[unit];
    if (!isGroupUnit(unit)) {
        if (!tileable(w)) { log("float:", id, "cannot be tiled (fullscreen, dialog, fixed size or tiling off)"); return; }
        tilingAddWin(w);
        log("float:", id, unitTree[id] ? "tiled" : "not tiled");
        return;
    }
    var g = groups[gidOfUnit(unit)], a = g && findWindow(g.active);
    if (!a || !cfg.tilingEnabled) return;
    var tree = treeFor(a.output, desktopOf(a));
    insertUnit(unit, tree, true);
    retile(tree);
    log("float:", unit, "tiled");
}

// ---- groups -----------------------------------------------------------------
function prepBar(w) {
    w.skipTaskbar = true; w.skipSwitcher = true; w.skipPager = true;
}
function placeBar(gid) {
    var g = groups[gid], bar = findBar(gid);
    if (!g || !g.rect || !bar) return;   // bar not mapped yet: placed when it appears
    var want = { x: g.rect.x, y: g.rect.y, w: g.rect.w, h: BAR_H };
    if (!sameRect(rectOf(bar), want)) setRect(bar, want);
}
function release(gid, id) {
    var g = groups[gid];
    if (g && g.rect) sizeHint[id] = { w: g.rect.w, h: Math.max(g.rect.h - BAR_H, 80) };
    if (memberOf[id] === gid) delete memberOf[id];
}
function handleGroup(cmd) {
    var gid = cmd.gid;
    var g = groups[gid], existed = !!g;
    if (!g) { g = groups[gid] = { members: [], active: null, rect: null }; }
    var before = g.members.slice();
    g.members.forEach(function (id) { if (cmd.members.indexOf(id) < 0) release(gid, id); });
    g.members = cmd.members.slice();
    g.active = cmd.active;
    g.members.forEach(function (id) { memberOf[id] = gid; });
    var fresh = cmd.members.filter(function (id) { return before.indexOf(id) < 0; });
    if (existed && g.rect && fresh.length === 0 && before.length === cmd.members.length && !cmd.rect && !cmd.rectFrom) {
        switchTab(gid);          // only the active tab changed: nothing may move or resize
        return;
    }
    if (existed && g.rect && fresh.length > 0 && !cmd.rect && !cmd.rectFrom) {
        joinTabs(gid, fresh);    // a tab joins a group that stays exactly where it is
        return;
    }
    if (cmd.rect) g.rect = { x: cmd.rect[0], y: cmd.rect[1], w: cmd.rect[2], h: cmd.rect[3] };
    if (!g.rect && cmd.rectFrom) {                 // auto tab: take over the older window's place
        var rw = findWindow(cmd.rectFrom);
        if (rw) { var rr = rectOf(rw); g.rect = { x: rr.x, y: rr.y - BAR_H, w: rr.w, h: rr.h + BAR_H }; }
    }
    if (!g.rect) {
        var a = findWindow(g.active);
        if (!a) return;
        var r = rectOf(a);
        g.rect = { x: r.x, y: r.y - BAR_H, w: r.w, h: r.h + BAR_H };
    }
    tilingOnGroup(gid);          // may replace g.rect with the group's tile
    applyGroup(gid);
    if (fresh.length > 0) {      // a window joined: it may have been given its own tile a moment ago; make sure it is gone
        log("group", gid, "gained", fresh.join(","), "members", g.members.join(","), "tile:", !!unitTree["g" + gid]);
        pruneTiles("after a group formed");
        later(300, function () {
            var gg = groups[gid];
            if (!gg) return;
            var stray = gg.members.some(function (id) { return !!unitTree[id]; });
            if (stray || !unitTree["g" + gid]) { log("group", gid, "auto tab: fixing the tiles afterwards"); tilingOnGroup(gid); applyGroup(gid, true); }
        });
    }
}
// Switching tabs: only which window is visible changes. Nothing is re-tiled and no other window
// is touched. The window being shown is placed only if it is not already where the group is
// (it stayed behind if the group was moved while it was hidden).
function switchTab(gid) {
    var g = groups[gid];
    if (!g || g.minimized) return;
    var content = contentOf(g.rect), shown = findWindow(g.active);
    if (shown && !sameRect(rectOf(shown), content)) setRect(shown, content);
    g.members.forEach(function (id) {
        var w = findWindow(id);
        if (w) setMin(w, id !== g.active);
    });
    placeBar(gid);
    var act = findWindow(g.active);
    if (act) {
        workspace.activeWindow = act;
        var bar = findBar(gid);
        if (bar) { setMin(bar, false); raise(bar); }
    }
}
// Safety sweep: drop every tile whose window is gone, is now a tab of a group, or can no longer be
// tiled, and close the gap it leaves. Logs what it removed so a leftover tile can be traced.
function pruneTiles(why) {
    var touched = [];
    Object.keys(unitTree).forEach(function (u) {
        var bad = false;
        if (isGroupUnit(u)) {
            bad = !groups[gidOfUnit(u)];
        } else {
            var w = findWindow(u);
            bad = !w || memberOf[u] !== undefined || (!tileable(w, true, true));
        }
        if (!bad) return;
        var t = removeUnit(u);
        log("pruned a leftover tile:", u, "(" + why + ")");
        if (t && touched.indexOf(t) < 0) touched.push(t);
    });
    touched.forEach(retile);
    return touched.length;
}

// A window joins an existing group: the group does not move and the other tabs are not touched.
// Only the new window is put in the group's content area; if it had been given a tile it is released.
function joinTabs(gid, fresh) {
    var g = groups[gid];
    if (!g) return;
    var stray = [];
    fresh.forEach(function (id) { if (unitTree[id]) { var t = removeUnit(id); if (t && stray.indexOf(t) < 0) stray.push(t); } });
    var content = contentOf(g.rect);
    fresh.forEach(function (id) {
        var w = findWindow(id);
        if (!w) return;
        if (w.fullScreen) w.fullScreen = false;
        try { w.setMaximize(false, false); } catch (e) { /* not maximized */ }
        setRect(w, content);
    });
    g.members.forEach(function (id) {
        var w = findWindow(id);
        if (w) setMin(w, id !== g.active);
    });
    stray.forEach(retile);       // only if the new window had a tile: the others then close the gap
    placeBar(gid);
    var act = findWindow(g.active);
    if (act) {
        workspace.activeWindow = act;
        var bar = findBar(gid);
        if (bar) { setMin(bar, false); raise(bar); }
    }
    log("group", gid, "gained", fresh.join(","), "(group not moved)");
    pruneTiles("after a tab joined");
    later(400, function () { pruneTiles("after a tab joined, later"); });
}
function applyGroup(gid, noFocus) {
    var g = groups[gid];
    if (!g || g.minimized) return;                 // a minimised group stays exactly as the user left it
    var content = contentOf(g.rect);
    g.members.forEach(function (id) {
        var w = findWindow(id);
        if (!w) return;
        if (w.fullScreen) w.fullScreen = false;
        try { w.setMaximize(false, false); } catch (e) { /* not available or not maximized */ }
        setRect(w, content);                    // hidden members keep the same geometry
        setMin(w, id !== g.active);             // inactive members are minimized
    });
    placeBar(gid);
    if (noFocus) return;
    var act = findWindow(g.active);
    if (act) {
        workspace.activeWindow = act;
        var bar = findBar(gid);
        if (bar) { setMin(bar, false); raise(bar); }
    }
}
function handleUngroup(cmd) {
    var g = groups[cmd.gid];
    if (!g) return;
    var gone = cmd.gone || [];
    var content = g.rect ? contentOf(g.rect) : null;
    var remaining = g.members.filter(function (id) { return gone.indexOf(id) < 0; });
    var tree = tilingDissolve("g" + cmd.gid, remaining, true);   // hidden members count: they are about to be restored
    g.members.slice().forEach(function (id) {
        if (gone.indexOf(id) >= 0) { release(cmd.gid, id); return; }
        delete memberOf[id];
        var w = findWindow(id);
        if (w) { setMin(w, false); if (content) setRect(w, content); }
    });
    delete groups[cmd.gid];
    delete floating["g" + cmd.gid];
    retile(tree);
}
function resetGroups() {
    Object.keys(groups).forEach(function (gid) { handleUngroup({ gid: gid, gone: [] }); });
}
// Watchdog path: forget the groups but leave every window exactly as it is
// (hidden members stay minimized; the user brings them back when they want them).
function releaseAllKeepMinimized() {
    var touched = [];
    Object.keys(groups).forEach(function (gid) {
        var g = groups[gid];
        var visible = g.members.filter(function (id) { var w = findWindow(id); return w && !w.minimized; });
        var tree = tilingDissolve("g" + gid, visible, false);
        if (tree && touched.indexOf(tree) < 0) touched.push(tree);
        g.members.forEach(function (id) { delete memberOf[id]; });
        delete groups[gid];
        delete floating["g" + gid];
    });
    touched.forEach(retile);
}
function snapshot() {
    resetGroups();
    var list = workspace.windowList().filter(known).map(function (w) {
        return { id: idOf(w), caption: String(w.caption), rclass: String(w.resourceClass) };
    });
    send({ t: "snapshot", windows: list });
}

// ---- drag sessions (title-bar drag => "window", tab drag => "tab") -----------
var tickTimer = null, pollTimer = null, cfgTimer = null;
function makeTimer(ms, fn) {
    if (typeof QTimer === "undefined") { log("QTimer is not available in this KWin build"); return null; }
    var t = new QTimer();
    t.interval = ms;
    t.timeout.connect(fn);
    return t;
}
var pending = [];
function later(ms, fn) {           // one-shot timer (kept in `pending` so it is not collected early)
    var t = makeTimer(ms, function () { t.stop(); pending.splice(pending.indexOf(t), 1); fn(); });
    if (!t) return;
    pending.push(t);
    t.start();
}
function placeOverlay(kind, r) {
    var o = findOverlay(kind);
    if (!o) { if (r) log("overlay", kind, "NOT PLACED: window not found"); return; }
    if (!r) { setRect(o, { x: 0, y: 0, w: 1, h: 1 }); return; }
    prepOverlayOnce(o);
    setRect(o, r);
    raise(o);
    var g = o.frameGeometry;
    log("overlay", kind, "placed at", r.x + "," + r.y, r.w + "x" + r.h, "-> KWin now has", g.x + "," + g.y, g.width + "x" + g.height,
        "keepAbove", o.keepAbove, "minimized", o.minimized);
}
// The drop targets must be the topmost things on screen, above tab bars too. They are only
// "keep above" while a drag is in progress, so an idle overlay never sits over a fullscreen app.
function overlaysAbove(on) {
    ["tile", "tab"].forEach(function (k) { var o = findOverlay(k); if (o) o.keepAbove = on; });
}
function raiseOverlays(t) {
    if (t.tileRect) { var a = findOverlay("tile"); if (a) raise(a); }
    if (t.tabRect) { var b = findOverlay("tab"); if (b) raise(b); }       // tab strip drawn over the tile area
}
function showOverlays(tabRect, tileRect) { placeOverlay("tile", tileRect); placeOverlay("tab", tabRect); }   // tab drawn on top
function hideOverlay() { placeOverlay("tile", null); placeOverlay("tab", null); }

// ---- drag targets ---------------------------------------------------------------
// Every unit under a dragged window offers two zones, both drawn as translucent overlays:
//   tile: the half of the tile nearest the pointer. Dropping splits that tile and puts the
//         dragged window there, like Polonium.
//   tab:  the strip along the top of the tile (its title bar). Dropping groups the dragged
//         window with it as a tab.
// Over an untiled window only the tab strip is a target; below it nothing is offered.
function topUnitAt(s, pt) {
    var order = workspace.stackingOrder || workspace.windowList();
    for (var i = order.length - 1; i >= 0; i--) {
        var w = order[i];
        if (!w || w.minimized || idOf(w) === s.id || isOverlay(w) || !onThisDesktop(w)) continue;
        var g = w.frameGeometry;
        if (pt.x < g.x || pt.x >= g.x + g.width || pt.y < g.y || pt.y >= g.y + g.height) continue;
        if (isBar(w)) {
            var gid = barGid(w);
            if (!groups[gid]) continue;                      // stale bar of a group that is gone
            return { unit: "g" + gid, win: w, bar: true };
        }
        if (!w.normalWindow) continue;                       // panels, desktop, popups do not count
        return { unit: unitKey(idOf(w)), win: w, bar: false };
    }
    return null;
}
function zonesFor(s, t, pt) {
    var R = t.rect;
    if (t.tileOk) {
        t.rightHalf = pt.x >= R.x + R.w / 2;
        t.bottomHalf = pt.y >= R.y + R.h / 2;
        if (!previewDrop(t.tree, s, t.unit, t.rightHalf, t.bottomHalf)) t.tileOk = false;
    }
    var stripH = Math.min(BAR_H, Math.floor(R.h / 3));            // the title bar strip is as tall as a tab bar
    if (t.tileOk) t.tileRect = { x: R.x, y: R.y + stripH, w: R.w, h: R.h - stripH };   // the tile target is the window below it
    var inStrip = false;
    if (t.tabOk) {
        // The tab target is only ever the title-bar strip along the top, never the whole window.
        t.tabRect = { x: R.x, y: R.y, w: R.w, h: stripH };
        inStrip = pt.y < t.tabRect.y + t.tabRect.h;
    }
    if (t.tabOk && inStrip) t.zone = "tab";
    else if (t.tileOk) t.zone = "tile";
    else t.zone = null;                                // untiled window, pointer below its title bar: nothing on offer
}
function why(s, msg) {                  // diagnostics: log a reason once per change, not every tick
    if (s.why === msg) return;
    s.why = msg;
    log("drag:", msg);
}
function findTarget(s, pt) {
    var hit = topUnitAt(s, pt);
    if (!hit) { why(s, "pointer is over no window"); return null; }
    if (hit.unit === s.unit) return null;
    var unit = hit.unit, isGroup = isGroupUnit(unit), gid = isGroup ? gidOfUnit(unit) : null;
    var tree = unitTree[unit], leaf = tree ? findLeaf(tree.root, unit) : null;
    var R = null;
    if (leaf && leaf.rect) R = copyRect(leaf.rect);
    else if (isGroup) R = (groups[gid] && groups[gid].rect) ? copyRect(groups[gid].rect) : null;
    else R = rectOf(hit.win);
    if (!R) return null;
    var tileOk = !!(leaf && leaf.rect) && s.canTile;
    var tabOk = !s.groupDrag && !(isGroup && s.origin === gid);   // groups cannot be merged; no re-adding to the origin
    if (!tabOk && !tileOk) { why(s, "over " + unit + ": no targets (canTile=" + s.canTile + " tiled=" + !!(leaf && leaf.rect) + " groupDrag=" + s.groupDrag + ")"); return null; }
    var t = { unit: unit, key: unit, kind: isGroup ? "group" : "window", id: isGroup ? undefined : unit,
              gid: gid, rect: R, tabOk: tabOk, tileOk: tileOk, tree: tree };
    zonesFor(s, t, pt);
    if (!t.zone) { why(s, "over " + unit + ": pointer is below its title strip and the window is not tiled/droppable"); return null; }
    if (!t.tabOk) t.tabRect = null;
    why(s, "over " + unit + ": zone " + t.zone + " tab=" + t.tabOk + " tile=" + t.tileOk);
    return t;
}
function showTarget(s, t) {
    s.shown = t;
    var sig = t.zone + "|" + t.unit + "|" + JSON.stringify(t.tileRect || null);
    if (s.shownSig === sig) return;
    s.shownSig = sig;
    showOverlays(t.tabRect || null, t.tileRect || null);
    raiseOverlays(t);
    send({ t: "target", zone: t.zone, tab: !!t.tabRect, tile: !!t.tileRect });
}
function tick() {
    var s = session;
    if (!s) return;
    var pt = workspace.cursorPos;
    if (s.synthetic && s.win) {
        setRect(s.win, { x: pt.x - s.ox, y: pt.y - s.oy, w: s.w, h: s.h });
    }
    var t = findTarget(s, pt);
    var key = t ? t.key : null;
    var now = Date.now();
    if (key !== s.candKey) {
        s.candKey = key; s.candSince = now;
        if (s.shown) {
            s.shown = null; s.shownSig = null;
            hideOverlay();
            send({ t: "target", zone: null, tab: false, tile: false });
        }
        return;
    }
    if (!t) return;
    if (s.shown || now - s.candSince >= cfg.dragDelay) showTarget(s, t);   // the delay stops a fly-over from offering anything
}
function startSession(s) {
    s.candKey = null; s.candSince = 0; s.shown = null; s.shownSig = null;
    session = s;
    s.why = null;
    overlaysAbove(true);
    if (!tickTimer) tickTimer = makeTimer(TICK_MS, tick);
    if (tickTimer) tickTimer.start();
}
// Returns the target that was being offered when the drag ended (or null).
function finishSession() {
    var s = session;
    if (!s) return null;
    tick();                                   // settle the zone at the release position
    session = null;
    if (tickTimer) tickTimer.stop();
    hideOverlay();
    overlaysAbove(false);
    var t = s.shown;                          // only a target the user was actually shown counts
    var tabDrop = !!(t && t.zone === "tab");
    send({ t: "dragEnd", id: s.id, mode: s.mode,
           target: tabDrop ? { kind: t.kind, id: t.id, gid: t.gid, rect: [t.rect.x, t.rect.y, t.rect.w, t.rect.h] } : null });
    if (t && t.zone === "tile") tilingDrop(s, t);
    else if (s.synthetic && !tabDrop && s.win) tilingAddWin(s.win, workspace.cursorPos);   // a released tab becomes a tile
    return t;
}
function handleFollow(cmd) {
    var w = findWindow(cmd.id);
    if (!w) return;
    var r = rectOf(w);
    var hint = sizeHint[cmd.id] || { w: r.w, h: r.h };
    setMin(w, false);
    workspace.activeWindow = w;
    raise(w);
    var s = { id: cmd.id, unit: cmd.id, mode: cmd.mode || "tab", origin: cmd.origin === undefined ? null : cmd.origin,
              synthetic: true, win: w, groupDrag: false, canTile: tileable(w, true, true),
              w: hint.w, h: hint.h, ox: Math.min(Math.floor(hint.w / 2), 140), oy: 12 };
    startSession(s);
    tick();
}

// ---- per-window hooks -------------------------------------------------------
function onCaption(w) {
    if (isBar(w)) { prepBar(w); placeBar(barGid(w)); return; }
    if (isOverlay(w)) { prepOverlayOnce(w); return; }
    if (known(w)) {
        send({ t: "caption", id: idOf(w), caption: String(w.caption) });
        if (managed(w)) reevaluate(w);                       // a title may start or stop matching an ignore rule
    }
}
function prepOverlayOnce(w) { w.skipTaskbar = true; w.skipSwitcher = true; w.skipPager = true; }
function onGeometry(w) {
    var id = idOf(w), gid = memberOf[id];
    if (gid === undefined) return;
    var g = groups[gid];
    if (!g || g.active !== id || g.minimized || w.minimized) return;   // a minimised window's geometry is not real
    var r = rectOf(w);
    var want = { x: r.x, y: r.y - BAR_H, w: r.w, h: r.h + BAR_H };   // the bar strip rides above the window
    if (g.rect && sameRect(want, g.rect)) return;
    g.rect = want;
    placeBar(gid);
}
function onMinimized(w) {
    if (internal > 0) return;
    var id = idOf(w), gid = memberOf[id];
    if (gid === undefined) { if (managed(w)) reevaluate(w); return; }
    var g = groups[gid];
    if (g.active !== id) return;
    if (w.minimized) {                      // the user minimised the group: it leaves the layout until restored
        g.minimized = true;
        g.minAt = Date.now();
        var bar = findBar(gid);
        if (bar) setMin(bar, true);
        if (unitTree["g" + gid]) { g.wasTiled = true; tilingRemoveUnit("g" + gid); }
    } else {
        groupRestored(gid, w);
    }
}
// The group is visible again (its active window was restored, or a hidden tab was activated).
function groupRestored(gid, w) {
    var g = groups[gid];
    if (!g || !g.minimized) return;
    g.minimized = false;
    var bar = findBar(gid);
    if (bar) { setMin(bar, false); raise(bar); }
    if (g.wasTiled && cfg.tilingEnabled && !floating["g" + gid]) {
        g.wasTiled = false;
        var tree = treeFor(w.output, desktopOf(w));
        insertUnit("g" + gid, tree, false);
        retile(tree);
    } else {
        g.wasTiled = false;
        applyGroup(gid, true);
    }
}
// If a drop-target window is missing the targets cannot be drawn. Say which windows of ours KWin
// does have, and ask the app to create its overlay windows again (at most every 3 s).
var lastOverlayAsk = 0;
function checkOverlays() {
    if (findOverlay("tab") && findOverlay("tile")) return;
    var now = Date.now();
    if (now - lastOverlayAsk < 3000) return;
    lastOverlayAsk = now;
    var own = [];
    workspace.windowList().forEach(function (x) {
        if (isOwn(x) || String(x.caption).indexOf("tabsandtiling") >= 0)
            own.push(JSON.stringify({ caption: String(x.caption), cls: String(x.resourceClass), file: String(x.desktopFileName) }));
    });
    log("overlay window missing (tab:", !!findOverlay("tab"), "tile:", !!findOverlay("tile"), "); our windows:", own.join(" "));
    send({ t: "needOverlay" });
}
function onDragStarted(w) {
    if (!managed(w)) { log("drag: window not managed:", w.caption, "class", w.resourceClass, "normal", w.normalWindow); return; }
    var id = idOf(w);
    var mode = w.resize ? "resize" : (w.move ? "move" : null);
    moveInfo = { id: id, mode: mode };
    if (mode !== "move" || session) return;
    var unit = unitKey(id), isGroup = memberOf[id] !== undefined;
    // Dragging a group's window moves the whole group: it can be tiled elsewhere but not merged.
    var canTile = isGroup ? (cfg.tilingEnabled && (!!unitTree[unit] || !!floating[unit])) : tileable(w, true, true);
    log("drag start:", w.caption, "canTile", canTile, "tiling", cfg.tilingEnabled, "ignored", ignored(w),
        "overlays", !!findOverlay("tab"), !!findOverlay("tile"));
    checkOverlays();
    startSession({ id: id, unit: unit, mode: "window", origin: null, synthetic: false, win: null,
                   groupDrag: isGroup, canTile: canTile });
}
function onDragFinished(w) {
    dragFinished(w);
    var gid = memberOf[idOf(w)];
    if (gid !== undefined) reconcileGroup(gid);      // it may have been dropped on another desktop (Overview)
}
function dragFinished(w) {
    var id = idOf(w), info = moveInfo, handled = false;
    moveInfo = null;
    if (session && session.id === id && !session.synthetic) handled = !!finishSession();   // dropped on a target
    if (!info || info.id !== id || handled || !managed(w)) return;
    if (info.mode === "resize") tilingResized(id, w);
    else if (info.mode === "move") tilingMoved(id, w);
}
function track(w) {
    var id = idOf(w);
    if (tracked[id]) return;
    tracked[id] = true;
    w.captionChanged.connect(function () { onCaption(w); });
    w.frameGeometryChanged.connect(function () { onGeometry(w); });
    w.minimizedChanged.connect(function () { onMinimized(w); });
    w.interactiveMoveResizeStarted.connect(function () { onDragStarted(w); });
    w.interactiveMoveResizeFinished.connect(function () { onDragFinished(w); });
    if (w.fullScreenChanged) w.fullScreenChanged.connect(function () { if (managed(w)) reevaluate(w); });
    if (w.outputChanged) w.outputChanged.connect(function () { onPlacementChanged(w); });
    if (w.desktopsChanged) w.desktopsChanged.connect(function () { onPlacementChanged(w); });
    if (isBar(w)) { prepBar(w); placeBar(barGid(w)); }
    else if (isOverlay(w)) { prepOverlayOnce(w); hideOverlay(); }
    else if (known(w)) {
        var release = (!starting && managed(w)) ? tileAfterAnswer(w) : null;
        send({ t: "added", id: id, caption: String(w.caption), rclass: String(w.resourceClass) }, release);
    }
}

workspace.windowAdded.connect(track);
if (workspace.screensChanged) workspace.screensChanged.connect(onScreensChanged);
if (workspace.virtualScreenGeometryChanged) workspace.virtualScreenGeometryChanged.connect(onScreensChanged);
if (workspace.currentDesktopChanged) workspace.currentDesktopChanged.connect(onArriveAtDesktop);
workspace.windowRemoved.connect(function (w) {
    var id = idOf(w);
    delete tracked[id];
    delete floating[id];
    if (moveInfo && moveInfo.id === id) moveInfo = null;
    if (session && session.id === id) {
        session = null;
        if (tickTimer) tickTimer.stop();
        hideOverlay();
        overlaysAbove(false);
    }
    if (known(w)) {
        if (unitTree[id]) tilingRemoveUnit(id);      // grouped windows are handled by the app's reply
        send({ t: "removed", id: id });
    }
    later(300, function () { pruneTiles("after a window closed"); });
});
workspace.windowActivated.connect(function (w) {
    if (!w) return;
    if (isBar(w)) {                       // clicking a bar must not steal focus from the content
        var bg = groups[barGid(w)];
        if (bg && bg.minimized) return;          // never restore a minimised group by focusing its bar
        var a = bg && findWindow(bg.active);
        if (a && !a.minimized) workspace.activeWindow = a;     // never un-minimise through the bar
        return;
    }
    var gid = memberOf[idOf(w)];
    if (gid === undefined) return;
    var mg = groups[gid];
    // Right after the user minimises a group, KWin hands focus to some other window of it. That is
    // not a request to show that tab: the whole group stays minimised.
    if (mg.minimized && mg.active !== idOf(w) && (w.minimized || Date.now() - (mg.minAt || 0) < 500)) return;
    if (mg.active !== idOf(w)) {                                                // Alt-Tab / taskbar picked a hidden tab
        if (groups[gid].minimized) { groups[gid].active = idOf(w); groupRestored(gid, w); }
        send({ t: "activated", id: idOf(w) });
    }
    else { var bar = findBar(gid); if (bar) raise(bar); }
});

// ---- start ----------------------------------------------------------------
checkConfig(true);
workspace.windowList().forEach(track);
starting = false;
rebuildTiling();

if (typeof registerShortcut === "function") {
    registerShortcut("Tab Groups: Toggle tiling", "Tab Groups: Toggle tiling", "Meta+Shift+T", toggleTiling);
    registerShortcut("Tab Groups: Float or tile active window", "Tab Groups: Float or tile active window", "Meta+Shift+F", toggleFloat);
}

pollTimer = makeTimer(POLL_MS, function () {
    // If the app vanished, never leave windows stranded in the minimized state.
    if (Date.now() - lastReply > DEAD_APP_MS && Object.keys(groups).length > 0) {
        log("app not answering; releasing all groups (members stay as they are)");
        releaseAllKeepMinimized();
        lastReply = Date.now();
    }
    send({ t: "poll" });
});
if (pollTimer) pollTimer.start();
cfgTimer = makeTimer(CONFIG_MS, function () { checkConfig(false); });
if (cfgTimer) cfgTimer.start();
send({ t: "hello" });      // a (re)loaded script asks the app to resend the settings
log("loaded");
