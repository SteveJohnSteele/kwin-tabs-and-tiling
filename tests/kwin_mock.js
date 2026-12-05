// A fake KWin for running kwinscript/contents/code/main.js under node.
// It checks the script's logic, NOT real KWin behaviour.
const fs = require("fs");
const vm = require("vm");
const path = require("path");

function signal() {
  const fns = [];
  return { connect: (f) => fns.push(f), emit: (...a) => fns.forEach((f) => f(...a)) };
}

function createMock(config = {}) {
  let clock = 1000;
  let uuid = 0;
  const timers = [];
  const sent = [];          // events the script sent to the "app"
  const shortcuts = {};     // registered shortcut title -> callback
  const list = [];
  const output = { name: "DP-1", geometry: { x: 0, y: 0, width: 1920, height: 1080 } };
  const desktop = { id: "d1" };
  let nextReply = [];

  function win(caption, rect, opts = {}) {
    const w = {
      internalId: `{w${++uuid}}`, caption, resourceClass: opts.cls || "app", resourceName: opts.cls || "app",
      desktopFileName: "", normalWindow: opts.normal !== false, move: false, resize: false, fullScreen: false,
      dialog: false, transient: false, resizeable: true, onAllDesktops: false, desktops: [desktop], output,
      skipTaskbar: false, skipSwitcher: false, skipPager: false, keepAbove: false,
      setMaximize() {},
      captionChanged: signal(), frameGeometryChanged: signal(), minimizedChanged: signal(),
      interactiveMoveResizeStarted: signal(), interactiveMoveResizeFinished: signal(),
      fullScreenChanged: signal(), outputChanged: signal(), desktopsChanged: signal(),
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

  const workspace = {
    windowList: () => list.slice(),
    get stackingOrder() { return list.slice(); },
    activeWindow: null, cursorPos: { x: 0, y: 0 }, currentDesktop: desktop,
    windowAdded: signal(), windowRemoved: signal(), windowActivated: signal(),
    raiseWindow(w) { list.splice(list.indexOf(w), 1); list.push(w); },
    clientArea: () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
    screenAt: () => output,
  };
  const add = (w) => { list.push(w); workspace.windowAdded.emit(w); return w; };
  const remove = (w) => { list.splice(list.indexOf(w), 1); workspace.windowRemoved.emit(w); };

  const ctx = {
    workspace, KWin: { PlacementArea: 0 },
    print: (...a) => { if (process.env.VERBOSE) console.log(...a); },
    readConfig: (k, d) => (k in config ? config[k] : d),
    registerShortcut: (title, text, keys, cb) => { shortcuts[title] = cb; },
    Date: { now: () => clock },
    QTimer: function () {
      this.interval = 0; this.timeout = signal(); this.on = false;
      this.start = () => { this.on = true; }; this.stop = () => { this.on = false; };
      timers.push(this);
    },
    callDBus(svc, p, iface, method, payload, cb) {
      sent.push(JSON.parse(payload));
      const out = nextReply; nextReply = [];
      if (cb) cb(JSON.stringify(out));
    },
  };
  vm.createContext(ctx);

  const m = {
    config, list, sent, shortcuts, workspace, output, desktop, win, add, remove,
    load() {
      vm.runInContext(fs.readFileSync(path.join(__dirname, "../kwinscript/contents/code/main.js"), "utf8"), ctx);
    },
    timer: (ms) => timers.find((t) => t.interval === ms),
    id: (w) => String(w.internalId),
    rect: (w) => [w.frameGeometry.x, w.frameGeometry.y, w.frameGeometry.width, w.frameGeometry.height],
    last: (t) => sent.filter((e) => e.t === t).pop(),
    reply(cmds) { nextReply = cmds; },     // what the app answers to the next event the script sends
    poll(cmds = []) { nextReply = cmds; clock += 50; m.timer(50).timeout.emit(); },
    tickN(n, ms = 25) { const t = m.timer(25); for (let i = 0; i < n; i++) { clock += ms; t.timeout.emit(); } },
    pollConfig() { clock += 2000; m.timer(2000).timeout.emit(); },
  };
  return m;
}

module.exports = { createMock };
