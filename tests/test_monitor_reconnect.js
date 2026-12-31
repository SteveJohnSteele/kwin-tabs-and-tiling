// A monitor that sleeps comes back as a new output object with the same name; the layouts must use it.
// Usage: node tests/test_monitor_reconnect.js
const assert = require("assert");
const { createMock } = require("./kwin_mock");

const rectangle = (width, height) => ({ x: 0, y: 0, width, height });
const signal = () => { const fns = []; return { connect: (f) => fns.push(f), emit: () => fns.forEach((f) => f()) }; };

function setup() {
  const m = createMock({ gap: 8, ignoreClass: "", ignoreTitle: "" });
  const ws = m.workspace;
  let panel = 40;
  const monitor = (name, w, h) => ({ name, geometry: rectangle(w, h) });
  // KWin refuses an output object that is no longer connected.
  ws.clientArea = (area, out) => {
    if (ws.screens.indexOf(out) < 0) throw new TypeError("Could not convert argument 1 to KWin::LogicalOutput*");
    return rectangle(out.geometry.width, out.geometry.height - panel);
  };
  ws.screensChanged = signal();
  const connect = (out, wins) => {
    ws.screens.forEach((o) => { delete o.geometry; });
    ws.screens = [out];
    ws.screenAt = () => out;
    wins.forEach((w) => { w.output = out; });
    wins.forEach((w) => w.outputChanged.emit());
    ws.screensChanged.emit();
  };
  const first = monitor("HDMI-A-1", 3200, 1800);
  ws.screens = [first];
  const windows = ["A", "B"].map((n) => { const w = m.win(n, [10, 10, 300, 300]); w.output = first; return m.add(w); });
  m.load();
  return { m, ws, windows, monitor, connect, setPanel: (h) => { panel = h; } };
}
const FULL = [[8, 8, 1588, 1744], [1604, 8, 1588, 1744]];
const sorted = (m, ws) => ws.map(m.rect).sort((a, b) => a[0] - b[0]);

{ // free windows: off, placeholder, on again; the panel returns late
  const { m, windows, monitor, connect, setPanel } = setup();
  assert.deepStrictEqual(sorted(m, windows), FULL, "before");
  setPanel(0);
  connect(monitor("Placeholder-1", 1920, 1080), windows);
  connect(monitor("HDMI-A-1", 3200, 1800), windows);
  setPanel(40);
  const settle = m.timer(1500);
  assert.ok(settle, "a monitor change schedules a new layout");
  settle.timeout.emit();
  assert.deepStrictEqual(sorted(m, windows), FULL, "after the monitor and the panel are back");
  const C = m.win("C", [10, 10, 300, 300]);
  C.output = m.workspace.screens[0];
  m.add(C);
  assert.ok(m.rect(C)[1] + m.rect(C)[3] > 1700 || m.rect(C)[0] + m.rect(C)[2] > 3100, "a new window uses the whole screen");
}
{ // a tab group
  const { m, windows: [A, B], monitor, connect } = setup();
  m.poll([{ c: "group", gid: 1, members: [m.id(A), m.id(B)], active: m.id(A), rectFrom: m.id(A) }]);
  connect(monitor("Placeholder-1", 1920, 1080), [A, B]);
  connect(monitor("HDMI-A-1", 3200, 1800), [A, B]);
  assert.deepStrictEqual(m.rect(A), [8, 38, 3184, 1714], "the group fills the screen, bar strip on top");
}
{ // while the monitor is gone and nothing replaced it, windows keep their place
  const { m, ws, windows } = setup();
  ws.screens = [];
  ws.screensChanged.emit();
  m.timer(1500).timeout.emit();
  assert.deepStrictEqual(sorted(m, windows), FULL, "no guessed work area");
}
console.log("monitor reconnect checks passed");
