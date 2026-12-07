// Runs kwinscript/contents/code/main.js against a fake KWin (workspace, windows, QTimer, callDBus).
// This checks the script's logic, NOT real KWin behaviour. Usage: node tests/mock_kwin.js
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const assert = require("assert");

let clock = 1000;
const timers = [];
const sent = [];            // events the script sent to the "app"
let nextReply = [];         // commands the "app" returns on the next call

function signal() {
  const fns = [];
  return { connect: (f) => fns.push(f), emit: (...a) => fns.forEach((f) => f(...a)) };
}
let uuid = 0;
function win(caption, rect, opts = {}) {
  const w = {
    internalId: `{w${++uuid}}`, caption, resourceClass: opts.cls || "app", desktopFileName: "",
    normalWindow: opts.normal !== false, minimized: false, move: false, fullScreen: false,
    onAllDesktops: true, skipTaskbar: false, skipSwitcher: false, skipPager: false, keepAbove: false,
    setMaximize() {},
    captionChanged: signal(), frameGeometryChanged: signal(), minimizedChanged: signal(),
    interactiveMoveResizeStarted: signal(), interactiveMoveResizeFinished: signal(),
  };
  let g = { x: rect[0], y: rect[1], width: rect[2], height: rect[3] };
  Object.defineProperty(w, "frameGeometry", {
    get: () => g,
    set: (v) => { g = { x: v.x, y: v.y, width: v.width, height: v.height }; w.frameGeometryChanged.emit(); },
  });
  let min = false;
  Object.defineProperty(w, "minimized", { get: () => min, set: (v) => { min = v; w.minimizedChanged.emit(); } });
  return w;
}
const list = [];
const workspace = {
  windowList: () => list.slice(), get stackingOrder() { return list.slice(); },
  activeWindow: null, cursorPos: { x: 0, y: 0 }, currentDesktop: 1,
  windowAdded: signal(), windowRemoved: signal(), windowActivated: signal(),
  raiseWindow(w) { list.splice(list.indexOf(w), 1); list.push(w); },
};
function add(w) { list.push(w); workspace.windowAdded.emit(w); return w; }

const ctx = {
  workspace, print: (...a) => { if (process.env.VERBOSE) console.log(...a); },
  readConfig: (k, d) => (k === "tilingEnabled" ? false : d),
  Date: { now: () => clock },
  QTimer: function () { this.interval = 0; this.timeout = signal(); this.start = () => { this.on = true; }; this.stop = () => { this.on = false; }; timers.push(this); },
  callDBus(svc, p, iface, method, payload, cb) {
    const ev = JSON.parse(payload);
    sent.push(ev);
    const out = nextReply; nextReply = [];
    if (cb) cb(JSON.stringify(out));
  },
};
vm.createContext(ctx);

// existing windows before the script loads
const A = add(win("Editor", [100, 100, 800, 600]));
const B = add(win("Terminal", [100, 100, 800, 600]));
const C = add(win("Browser", [1000, 100, 600, 500]));
const D = add(win("Files", [1000, 100, 600, 500]));
workspace.windowList().forEach(() => {});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../kwinscript/contents/code/main.js"), "utf8"), ctx);

const pollT = timers[0];
const id = (w) => String(w.internalId);
const rect = (w) => [w.frameGeometry.x, w.frameGeometry.y, w.frameGeometry.width, w.frameGeometry.height];
const last = (t) => sent.filter((e) => e.t === t).pop();
function poll(cmds = []) { nextReply = cmds; clock += 50; pollT.timeout.emit(); }
function tickN(n, ms = 25) { const t = timers.find((x) => x.interval === 25); for (let i = 0; i < n; i++) { clock += ms; t.timeout.emit(); } }

// 1. app asks for a snapshot
poll([{ c: "snapshot" }]);
assert.strictEqual(last("snapshot").windows.length, 4, "snapshot lists the 4 windows");

// 2. group A+B at A's rect; bar window appears afterwards and gets placed
poll([{ c: "group", gid: 1, members: [id(B), id(A)], active: id(A), rect: [100, 100, 800, 600] }]);
assert.deepStrictEqual(rect(A), [100, 130, 800, 570], "active content sits below the bar strip");
assert.deepStrictEqual(rect(B), [100, 130, 800, 570]);
assert.strictEqual(B.minimized, true, "inactive member hidden");
assert.strictEqual(A.minimized, false);
const bar1 = add(win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
assert.deepStrictEqual(rect(bar1), [100, 100, 800, 30], "bar placed over the group");
assert.strictEqual(bar1.skipTaskbar, true);

// 3. moving the active window drags the bar with it
A.frameGeometry = { x: 300, y: 250, width: 800, height: 570 };
assert.deepStrictEqual(rect(bar1), [300, 220, 800, 30], "bar follows the group");

// 4. Alt-Tab to a hidden member is reported
workspace.windowActivated.emit(B);
assert.deepStrictEqual(last("activated"), { t: "activated", id: id(B) });
poll([{ c: "group", gid: 1, members: [id(B), id(A)], active: id(B) }]);
assert.strictEqual(B.minimized, false); assert.strictEqual(A.minimized, true);
assert.deepStrictEqual(rect(B), [300, 250, 800, 570], "switch keeps the group's current position");

// 5. clicking the bar hands focus back to the active member
workspace.windowActivated.emit(bar1);
assert.strictEqual(workspace.activeWindow, B);

// 6. title-bar drag of a free window C over free window D: overlay after dwell, drop reports target
const overlay = add(win("tabsandtiling-overlay:tab", [0, 0, 1, 1], { cls: "tabs-and-tiling" }));
const tick = timers.find((x) => x.interval === 25);
C.move = true; C.interactiveMoveResizeStarted.emit();
workspace.cursorPos = { x: 1200, y: 300 };         // over D's body (C is excluded as the dragged window)
tickN(20);
assert.ok(!last("target"), "the body of an untiled window offers nothing: only its title bar strip does");
assert.deepStrictEqual(rect(overlay), [0, 0, 1, 1]);
workspace.cursorPos = { x: 1200, y: 110 };         // over D's title bar strip
tickN(2);                                          // 50 ms: below the 80 ms drag delay
assert.ok(!last("target"), "no indicator before dwell");
assert.deepStrictEqual(rect(overlay), [0, 0, 1, 1]);
tickN(15);
assert.deepStrictEqual(last("target"), { t: "target", zone: "tab", tab: true, tile: false });
assert.deepStrictEqual(rect(overlay), [1000, 100, 600, 30], "overlay is only the title bar strip");
C.interactiveMoveResizeFinished.emit();
const end = last("dragEnd");
assert.strictEqual(end.id, id(C)); assert.strictEqual(end.target.kind, "window"); assert.strictEqual(end.target.id, id(D));
assert.deepStrictEqual(end.target.rect, [1000, 100, 600, 500]);
assert.deepStrictEqual(rect(overlay), [0, 0, 1, 1], "overlay hidden on release");

// 7. dragging across a window without dwelling does not group
const E = add(win("Other", [1000, 700, 400, 300]));
C.move = true; C.interactiveMoveResizeStarted.emit();
workspace.cursorPos = { x: 1100, y: 710 }; tickN(2);
workspace.cursorPos = { x: 5000, y: 5000 }; tickN(3);
C.interactiveMoveResizeFinished.emit();
assert.strictEqual(last("dragEnd").target, null, "fly-over is not a drop");

// 8. tab drag: group C+D, then pull D's tab out and onto group 1's bar
poll([{ c: "group", gid: 2, members: [id(D), id(C)], active: id(C), rect: [1000, 100, 600, 500] }]);
const bar2 = add(win("tabsandtiling-bar:2", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
poll([{ c: "group", gid: 2, members: [id(D), id(C)], active: id(C) }]);
// pull C (active in group 2) out: app dissolves group 2 and tells script to follow
poll([{ c: "ungroup", gid: 2, gone: [id(C)] }, { c: "follow", id: id(C), mode: "tab", origin: 2 }]);
assert.strictEqual(D.minimized, false, "remaining member restored");
workspace.cursorPos = { x: 500, y: 400 };          // over a plain window (A/B group content)
const before = sent.length;
tickN(20);
assert.ok(!sent.slice(before).some((e) => e.t === "target"), "a tab over a window never offers grouping");
assert.deepStrictEqual(rect(C).slice(2), [600, 470], "follows with its content size");
workspace.cursorPos = { x: 400, y: 230 };          // over group 1's bar (bar at x300..1100, y220..250)
tickN(10);                                         // 250 ms > drag delay
assert.deepStrictEqual(last("target"), { t: "target", zone: "tab", tab: true, tile: false });
poll([{ c: "followStop" }]);
const tend = last("dragEnd");
assert.strictEqual(tend.mode, "tab"); assert.strictEqual(tend.target.kind, "group"); assert.strictEqual(tend.target.gid, 1);

// 9. release over nothing leaves it floating, no target
poll([{ c: "follow", id: id(C), mode: "tab", origin: null }]);
workspace.cursorPos = { x: 3000, y: 3000 }; tickN(20);
poll([{ c: "followStop" }]);
assert.strictEqual(last("dragEnd").target, null);

// 10. dead-app watchdog releases groups
clock += 5000;
ctx.callDBus = () => {};   // app gone: no replies
pollT.timeout.emit();
assert.strictEqual(B.minimized, false); assert.strictEqual(A.minimized, true, "hidden member stays minimized");
workspace.windowActivated.emit(A);
assert.ok(!sent.slice(-1)[0] || sent.slice(-1)[0].t !== "activated", "released windows are no longer treated as grouped");

console.log("mock KWin checks passed");
