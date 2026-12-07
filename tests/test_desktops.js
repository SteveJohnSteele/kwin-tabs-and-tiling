// A tab group follows its active tab to another desktop: bar, hidden tabs and tile.
// Usage: node tests/test_desktops.js
const assert = require("assert");
const { createMock } = require("./kwin_mock");
const m = createMock({ gap: 8, margin: 8, ignoreClass: "", ignoreTitle: "" });
const { win, add, rect, id, poll } = m;
const A = add(win("A", [100, 100, 400, 300])); const B = add(win("B", [200, 200, 400, 300]));
const C = add(win("C", [300, 300, 400, 300])); const X = add(win("X", [10, 10, 300, 300]));
m.load();
poll([{ c: "group", gid: 1, members: [id(A), id(B), id(C)], active: id(A), rectFrom: id(A) }]);
const bar = add(win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
const d2 = { id: "d2" };
A.desktops = [d2];                         // the user sends the visible tab to desktop 2
A.desktopsChanged.emit();
assert.deepStrictEqual(B.desktops, [d2], "hidden tab followed");
assert.deepStrictEqual(C.desktops, [d2], "hidden tab followed");
assert.deepStrictEqual(bar.desktops, [d2], "bar followed");
assert.deepStrictEqual(X.desktops, [m.desktop], "other windows stay");
const full = rect(X);
assert.ok(full[2] > 900, "the window left behind grows into the freed space: " + full.join(":"));
console.log("A on desktop 2:", rect(A).join(":"), "bar:", rect(bar).join(":"));
assert.deepStrictEqual(rect(A), [8, 38, 1904, 1034], "alone on desktop 2: the group fills the screen (bar strip on top)");
// switching tab on the new desktop shows the right window there
poll([{ c: "group", gid: 1, members: [id(A), id(B), id(C)], active: id(B) }]);
assert.deepStrictEqual(B.desktops, [d2]);
console.log("desktop follow checks passed");

// --- Overview: a window is dragged to another desktop on its own ---
{
  const m2 = createMock({ gap: 8, margin: 8, ignoreClass: "", ignoreTitle: "" });
  const A2 = m2.add(m2.win("A", [100, 100, 400, 300])); const B2 = m2.add(m2.win("B", [200, 200, 400, 300]));
  m2.load();
  m2.poll([{ c: "group", gid: 1, members: [m2.id(A2), m2.id(B2)], active: m2.id(A2), rectFrom: m2.id(A2) }]);
  const bar2 = m2.add(m2.win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
  const d3 = { id: "d3" };
  // 1) the active window is dragged: KWin reports a move in progress while the desktop changes
  A2.move = true; A2.interactiveMoveResizeStarted.emit();
  A2.desktops = [d3]; A2.desktopsChanged.emit();
  assert.deepStrictEqual(bar2.desktops, [m2.desktop], "nothing follows during the move");
  A2.move = false; A2.interactiveMoveResizeFinished.emit();
  assert.deepStrictEqual(bar2.desktops, [d3], "after the drop the bar follows");
  assert.deepStrictEqual(B2.desktops, [d3], "after the drop the hidden tab follows");
  // 2) a hidden tab is moved on its own: it goes back to the group's desktop
  const d4 = { id: "d4" };
  B2.desktops = [d4]; B2.desktopsChanged.emit();
  assert.deepStrictEqual(B2.desktops, [d3], "a hidden tab cannot leave its group's desktop");
  console.log("overview drag checks passed");
}
