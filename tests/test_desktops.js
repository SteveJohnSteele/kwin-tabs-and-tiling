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
const bar = add(win("tabgroups-bar:1", [0, 0, 480, 30], { cls: "kwin-tabgroups" }));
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
