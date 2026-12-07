// Tiling tests: main.js against a fake KWin. Usage: node tests/test_tiling.js
// The layout rules are Polonium's: orientation alternates with depth, new windows go to the
// shallowest tile, and a drop removes the window from its old place before splitting the target.
const assert = require("assert");
const { createMock } = require("./kwin_mock");

const m = createMock({ gap: 8, margin: 8, ignoreClass: "krunner,plasmashell", ignoreTitle: "", resizeEdges: true });
const { win, add, remove, rect, id, tickN, poll } = m;
const eq = (w, r, msg) => assert.deepStrictEqual(rect(w), r, msg);

const A = add(win("A", [100, 100, 400, 300]));
const B = add(win("B", [200, 200, 400, 300]));
const C = add(win("C", [300, 300, 400, 300]));
m.load();
const ovTab = add(win("tabsandtiling-overlay:tab", [0, 0, 1, 1], { cls: "tabs-and-tiling" }));
const ovTile = add(win("tabsandtiling-overlay:tile", [0, 0, 1, 1], { cls: "tabs-and-tiling" }));
const hidden = () => { eq(ovTab, [0, 0, 1, 1], "tab overlay hidden"); eq(ovTile, [0, 0, 1, 1], "tile overlay hidden"); };
assert.ok(!("Tab Groups: Group on next drag" in m.shortcuts), "no modifier-style shortcut any more");

// 1. startup: A fills the screen, B splits it side by side, C splits the first (shallowest) tile, stacked
eq(A, [8, 8, 948, 528], "A top-left");
eq(B, [964, 8, 948, 1064], "B right half");
eq(C, [8, 544, 948, 528], "C bottom-left");

// 2. a new window splits the shallowest tile (breadth first, left to right); closing gives space back
const D = add(win("D", [50, 50, 300, 200]));
eq(B, [964, 8, 948, 528]); eq(D, [964, 544, 948, 528]);
remove(D);
eq(B, [964, 8, 948, 1064], "space returned on close");

// 3. ignore by class
const K = add(win("Launcher", [500, 500, 300, 100], { cls: "KRunner" }));
eq(K, [500, 500, 300, 100], "ignored class is left alone");
eq(B, [964, 8, 948, 1064]);
remove(K);

// 4. ignore by title (settings are re-read on a timer), including a title that changes later
m.config.ignoreTitle = "picture-in-picture";
m.pollConfig();
eq(A, [8, 8, 948, 528], "layout unchanged by the settings change");
const P = add(win("Picture-in-Picture", [700, 700, 300, 200]));
eq(P, [700, 700, 300, 200], "ignored title is left alone");
const E = add(win("Editor E", [10, 10, 300, 200]));
eq(E, [964, 544, 948, 528], "normal window tiles");
E.caption = "Picture-in-Picture"; E.captionChanged.emit();
eq(B, [964, 8, 948, 1064], "title now matches: tile released");
remove(E); remove(P);

// 5. float shortcut
m.workspace.activeWindow = C;
m.shortcuts["Tab Groups: Float or tile active window"]();
eq(A, [8, 8, 948, 1064], "floated window leaves the layout");
m.shortcuts["Tab Groups: Float or tile active window"]();
eq(C, [8, 544, 948, 528], "tiled again");
eq(A, [8, 8, 948, 528]);
m.workspace.activeWindow = null;

// 6. a group takes one tile; the other member's tile is released
poll([{ c: "group", gid: 1, members: [id(B), id(C)], active: id(C), rect: [964, 8, 948, 1064] }]);
eq(A, [8, 8, 948, 1064], "A grows into the freed tile");
eq(C, [964, 38, 948, 1034], "active member sits under the bar strip in the group's tile");
eq(B, [964, 38, 948, 1034]);
assert.strictEqual(B.minimized, true);
const bar = add(win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
eq(bar, [964, 8, 948, 30], "bar placed on top of the tile");

// 7. dissolving the group: members share the group's old tile
poll([{ c: "ungroup", gid: 1, gone: [] }]);
remove(bar);
eq(B, [964, 8, 948, 528]); eq(C, [964, 544, 948, 528]);
assert.strictEqual(B.minimized, false);

// 8. tab dragged out of a group and released over a tile. Both targets are drawn; the pointer is
//    in A's lower half, A is a depth-1 (stacked) tile, so the dropped window goes below it.
poll([{ c: "group", gid: 1, members: [id(B), id(C)], active: id(C), rect: [964, 8, 948, 1064] }]);
poll([{ c: "ungroup", gid: 1, gone: [id(C)] }, { c: "follow", id: id(C), mode: "tab", origin: 1 }]);
eq(B, [964, 8, 948, 1064], "remaining member takes the whole tile");
m.workspace.cursorPos = { x: 300, y: 800 };
tickN(8);
assert.deepStrictEqual(m.last("target"), { t: "target", zone: "tile", tab: true, tile: true });
eq(ovTab, [8, 8, 948, 30], "tab target: the strip along the top of A");
eq(ovTile, [8, 38, 948, 1034], "tile target: the window below its title bar strip");
poll([{ c: "followStop" }]);
hidden();
assert.strictEqual(m.last("dragEnd").target, null, "a tile drop is not a group drop");
eq(A, [8, 8, 948, 528]); eq(C, [8, 544, 948, 528]); eq(B, [964, 8, 948, 1064]);

// 9. YOUR EXAMPLE, 2+1 >> 1+2: drag one of the pair onto the single window. It leaves the
//    pair (the other one expands), and the target is split with it on the side the pointer is on.
C.move = true; C.interactiveMoveResizeStarted.emit();
C.frameGeometry = { x: 900, y: 500, width: 948, height: 528 };       // the user drags it
m.workspace.cursorPos = { x: 1400, y: 800 };                          // lower half of B's tile
tickN(5);
assert.deepStrictEqual(m.last("target"), { t: "target", zone: "tile", tab: true, tile: true });
eq(ovTile, [964, 38, 948, 1034], "tile target: B below its title bar strip");
C.interactiveMoveResizeFinished.emit(); C.move = false;
hidden();
eq(A, [8, 8, 948, 1064], "the single window of the pair expanded");
eq(B, [964, 8, 948, 528]); eq(C, [964, 544, 948, 528]);

// 10. the layout decides, not the pointer: this is now 1+2. Dragging the single one onto the
//     lower tile removes it, which makes the pair the root, so it flips to side by side before the split.
A.move = true; A.interactiveMoveResizeStarted.emit();
m.workspace.cursorPos = { x: 1400, y: 1000 };                         // bottom of C's tile
tickN(5);
eq(ovTile, [964, 574, 948, 498], "tile target is the window below its title bar strip");
A.interactiveMoveResizeFinished.emit(); A.move = false;
eq(B, [8, 8, 948, 1064], "former pair is now side by side");
eq(C, [964, 8, 948, 528]); eq(A, [964, 544, 948, 528]);

// 11. the tab target is the strip along the top of the tile: dropping there groups
C.move = true; C.interactiveMoveResizeStarted.emit();
m.workspace.cursorPos = { x: 100, y: 20 };                            // B's title-bar strip
tickN(5);
assert.deepStrictEqual(m.last("target"), { t: "target", zone: "tab", tab: true, tile: true });
eq(ovTab, [8, 8, 948, 30]);
C.interactiveMoveResizeFinished.emit(); C.move = false;
const drop = m.last("dragEnd");
assert.strictEqual(drop.target.kind, "window"); assert.strictEqual(drop.target.id, id(B));
assert.deepStrictEqual(drop.target.rect, [8, 8, 948, 1064]);
poll([{ c: "group", gid: 2, members: [id(B), id(C)], active: id(C), rect: [8, 8, 948, 1064] }]);
eq(A, [964, 8, 948, 1064], "A takes the freed space");
eq(C, [8, 38, 948, 1034], "the group fills B's tile");

// 12. dragging a group moves the whole group; it can be tiled elsewhere but not merged
C.move = true; C.interactiveMoveResizeStarted.emit();                  // C is the group's active window
m.workspace.cursorPos = { x: 1500, y: 1000 };                         // right half of A's tile
tickN(5);
assert.deepStrictEqual(m.last("target"), { t: "target", zone: "tile", tab: false, tile: true });
eq(ovTab, [0, 0, 1, 1], "no tab target when dragging a group");
C.interactiveMoveResizeFinished.emit(); C.move = false;
eq(A, [8, 8, 948, 1064], "group went to the right of A");
eq(C, [964, 38, 948, 1034]);
poll([{ c: "ungroup", gid: 2, gone: [] }]);
eq(B, [964, 8, 948, 528]); eq(C, [964, 544, 948, 528]);

// 13. letting go over no target snaps back; a quick fly-over changes nothing
A.move = true; A.interactiveMoveResizeStarted.emit();
A.frameGeometry = { x: 400, y: 400, width: 500, height: 400 };
m.workspace.cursorPos = { x: 5000, y: 5000 };
tickN(5);
A.interactiveMoveResizeFinished.emit(); A.move = false;
eq(A, [8, 8, 948, 1064], "snapped back into its tile");

// 13b. a tab group floats and re-tiles as one (Meta+Shift+F on any of its windows)
poll([{ c: "group", gid: 3, members: [id(B), id(C)], active: id(C), rect: [964, 8, 948, 1064] }]);
eq(A, [8, 8, 948, 1064]); eq(C, [964, 38, 948, 1034], "group fills the right tile");
m.workspace.activeWindow = C;
m.shortcuts["Tab Groups: Float or tile active window"]();
eq(A, [8, 8, 1904, 1064], "floated group left the layout: A has the screen");
eq(C, [964, 38, 948, 1034], "the group itself stays where it was");
poll([{ c: "group", gid: 3, members: [id(B), id(C)], active: id(B) }]);   // switching tabs must not re-tile it
eq(A, [8, 8, 1904, 1064], "a floated group stays floating");
m.shortcuts["Tab Groups: Float or tile active window"]();
eq(A, [8, 8, 948, 1064], "re-tiled: back in the layout");
eq(B, [964, 38, 948, 1034]);
poll([{ c: "ungroup", gid: 3, gone: [] }]);
m.workspace.activeWindow = null;
eq(B, [964, 8, 948, 528]); eq(C, [964, 544, 948, 528]);

// 14. dragging a window edge changes the split ratio
A.resize = true; A.interactiveMoveResizeStarted.emit();
A.frameGeometry = { x: 8, y: 8, width: 1048, height: 1064 };         // right edge dragged 100px
A.interactiveMoveResizeFinished.emit(); A.resize = false;
eq(A, [8, 8, 1048, 1064]); eq(B, [1064, 8, 848, 528]); eq(C, [1064, 544, 848, 528]);

// 14b. resizing by edge is optional: with it off, the tile snaps back
m.config.resizeEdges = false;
m.pollConfig();
A.resize = true; A.interactiveMoveResizeStarted.emit();
A.frameGeometry = { x: 8, y: 8, width: 1148, height: 1064 };
A.interactiveMoveResizeFinished.emit(); A.resize = false;
eq(A, [8, 8, 1048, 1064], "edge drag is undone when the setting is off");
m.config.resizeEdges = true;
m.pollConfig();

// 15. settings: gap change relayouts in place; disabling stops tiling; the toggle survives the poll
m.config.gap = 0;
m.pollConfig();
eq(A, [8, 8, 1052, 1064], "gap 0: same arrangement and resized split, new spacing");
eq(B, [1060, 8, 852, 532]); eq(C, [1060, 540, 852, 532]);
m.config.tilingEnabled = false;
m.pollConfig();
const F = add(win("F", [20, 20, 321, 123]));
eq(F, [20, 20, 321, 123], "tiling off: new windows are left alone");
m.shortcuts["Tab Groups: Toggle tiling"]();
assert.notDeepStrictEqual(rect(F), [20, 20, 321, 123], "toggle shortcut turns tiling on");
const tiledRect = rect(F);
m.pollConfig();
assert.deepStrictEqual(rect(F), tiledRect, "the settings poll does not undo the shortcut");


// 16. settings relayed by the app win over KWin's cached copy, which here never changes
{
  const r = createMock({ gap: 8, margin: 8, ignoreClass: "krunner" });   // readConfig stays at these values
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300]));
  r.load();
  assert.deepStrictEqual(r.sent.filter((e) => e.t === "hello").length, 1, "script says hello when it loads");
  eq(a, [8, 8, 948, 1064]); eq(b, [964, 8, 948, 1064]);
  r.poll([{ c: "config", values: { gap: "0", marginTop: "0", marginBottom: "0", marginLeft: "0", marginRight: "0" } }]);
  eq(a, [0, 0, 960, 1080], "gap and margin from the relayed values");
  eq(b, [960, 0, 960, 1080]);
  r.poll([{ c: "config", values: { gap: "0", marginTop: "0", marginBottom: "0", marginLeft: "0", marginRight: "0", ignoreClass: "dolphin" } }]);
  const d = r.add(r.win("Files", [300, 300, 321, 123], { cls: "Dolphin" }));
  eq(d, [300, 300, 321, 123], "relayed ignore list applies to new windows");
  r.poll([{ c: "config", values: { gap: "0", marginTop: "0", marginBottom: "0", marginLeft: "0", marginRight: "0", ignoreClass: "app" } }]);
  eq(a, [0, 0, 960, 1080], "windows that now match an ignore rule are released and left where they are");
}

// 17. a setting set back to its default disappears from kwinrc: that means "default",
//     not "whatever KWin's stale copy says" (here the stale copy says gap 20)
{
  const r = createMock({ gap: 20, margin: 8 });
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300]));
  r.load();
  eq(a, [8, 8, 942, 1064], "before the app speaks, KWin's copy is used (gap 20)");
  r.poll([{ c: "config", values: { gap: "30" } }]);
  eq(a, [8, 8, 937, 1064]);
  r.poll([{ c: "config", values: {} }]);
  eq(a, [8, 8, 948, 1064], "gap key gone from kwinrc: back to the default of 8, not 20");
  eq(b, [964, 8, 948, 1064]);
}

// 18. float / unfloat: floating a tiled window lets the others grow into the space, unfloating re-tiles it
{
  const r = createMock({});
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300])), c = r.add(r.win("C", [300, 300, 400, 300]));
  r.load();
  eq(a, [8, 8, 948, 528]); eq(b, [964, 8, 948, 1064]); eq(c, [8, 544, 948, 528]);
  const toggle = r.shortcuts["Tab Groups: Float or tile active window"];
  r.workspace.activeWindow = c;
  toggle();
  eq(a, [8, 8, 948, 1064], "A grows into the space the floated window left");
  eq(c, [8, 544, 948, 528], "the floated window stays where it was");
  r.workspace.activeWindow = c;
  toggle();
  eq(a, [8, 8, 948, 528], "unfloat re-tiles it"); eq(c, [8, 544, 948, 528]);
  // a floated window stays floating when its title changes, and a new window does not re-tile it
  r.workspace.activeWindow = a; toggle();
  a.caption = "A renamed"; a.captionChanged.emit();
  eq(c, [8, 8, 948, 1064], "C took A's space; A is still floating");
  toggle();
}

// 19. the ignore list is always obeyed: the float shortcut does nothing for an ignored window
{
  const r = createMock({ ignoreClass: "dolphin" });
  const a = r.add(r.win("A", [100, 100, 400, 300]));
  const d = r.add(r.win("Files", [300, 300, 321, 123], { cls: "Dolphin" }));
  r.load();
  eq(a, [8, 8, 1904, 1064]); eq(d, [300, 300, 321, 123], "ignored: untouched");
  const toggle = r.shortcuts["Tab Groups: Float or tile active window"];
  r.workspace.activeWindow = d; toggle(); toggle();
  eq(d, [300, 300, 321, 123], "still ignored after the shortcut"); eq(a, [8, 8, 1904, 1064]);
}

// 20. per-side margins, the tab strip height, and a different bar height for groups
{
  const r = createMock({ marginTop: 40, marginBottom: 0, marginLeft: 10, marginRight: 20, gap: 0 });
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300]));
  r.load();
  eq(a, [10, 40, 945, 1040]); eq(b, [955, 40, 945, 1040], "margins differ per side");
  const o = r.add(r.win("tabsandtiling-overlay:tab", [0, 0, 1, 1], { cls: "tabs-and-tiling" }));
  r.add(r.win("tabsandtiling-overlay:tile", [0, 0, 1, 1], { cls: "tabs-and-tiling" }));
  const c = r.add(r.win("C", [1000, 500, 200, 200], { cls: "Dolphin" }));   // not tiled? make it free by config below
  r.poll([{ c: "config", values: { marginTop: "40", marginBottom: "0", marginLeft: "10", marginRight: "20", gap: "0",
                                    ignoreClass: "dolphin" } }]);
  c.move = true; c.interactiveMoveResizeStarted.emit();
  r.workspace.cursorPos = { x: 100, y: 60 };
  r.tickN(5);
  eq(o, [10, 40, 945, 30], "tab strip is as tall as the tab bar");
  c.interactiveMoveResizeFinished.emit();
}
{
  const r = createMock({});
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300]));
  r.load();
  r.add(r.win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
  r.poll([{ c: "group", gid: 1, members: [r.id(a), r.id(b)], active: r.id(b), rect: [8, 8, 1904, 1064] }]);
  eq(b, [8, 38, 1904, 1034], "bar height 30");
  r.poll([{ c: "config", values: { barHeight: "44" } }]);
  eq(b, [8, 52, 1904, 1020], "bar height setting resizes the group's content area");
  const bar = r.list.find((w) => w.caption === "tabsandtiling-bar:1");
  eq(bar, [8, 8, 1904, 44], "and the bar strip");
}

// 21. open new windows next to the active one
{
  const r = createMock({ insertInActive: true });
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300]));
  r.load();
  eq(a, [8, 8, 948, 1064]); eq(b, [964, 8, 948, 1064]);
  r.workspace.activeWindow = b;
  const d = r.add(r.win("D", [50, 50, 300, 200]));
  assert.ok(rect(d)[0] >= 964, "D opened inside B's half (next to the active window)");
  eq(a, [8, 8, 948, 1064], "A untouched");
}

// 22. minimising a tab group: it leaves the layout and stays put until restored
{
  const r = createMock({});
  const a = r.add(r.win("A", [100, 100, 400, 300])), b = r.add(r.win("B", [200, 200, 400, 300])), h = r.add(r.win("H", [300, 300, 400, 300]));
  r.load();
  const bar = r.add(r.win("tabsandtiling-bar:1", [0, 0, 480, 30], { cls: "tabs-and-tiling" }));
  r.poll([{ c: "group", gid: 1, members: [r.id(a), r.id(b)], active: r.id(b), rect: [8, 8, 948, 528] }]);
  eq(b, [8, 38, 948, 1034]); assert.strictEqual(a.minimized, true);
  b.minimized = true;                                        // the user minimises the group's window
  assert.strictEqual(bar.minimized, true, "bar goes with it");
  const hRect = rect(h);
  r.workspace.windowActivated.emit(a);                       // KWin hands focus to the hidden member
  assert.ok(!r.sent.some((e) => e.t === "activated"), "not treated as a tab switch");
  r.workspace.windowActivated.emit(bar);                     // focus falls on the bar: must not restore anything
  r.workspace.windowActivated.emit(h);
  r.poll([]);
  assert.strictEqual(b.minimized, true, "group stays minimised"); assert.strictEqual(a.minimized, true);
  b.frameGeometry = { x: 0, y: 0, width: 50, height: 20 };   // a minimised window reporting junk geometry
  assert.deepStrictEqual(rect(bar).slice(2), [948, 30], "bar not distorted");
  b.minimized = false;                                       // restored
  assert.strictEqual(bar.minimized, false); assert.strictEqual(a.minimized, true);
  assert.ok(rect(b)[2] > 400 && rect(b)[3] > 400, "content area restored to the tile size");
}

console.log("tiling checks passed");
