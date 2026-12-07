// A window that auto tabs must not move or resize the group it joins. Usage: node tests/test_autotab_tiling.js
const assert=require("assert");
const { createMock } = require("./kwin_mock");
const m = createMock({ gap: 8, margin: 8, ignoreClass: "", ignoreTitle: "", autoTabClass: "konsole" });
const { win, add, rect, id, poll } = m;
const K1 = add(win("k1",[100,100,400,300],{cls:"konsole"})); const K2 = add(win("k2",[200,200,400,300],{cls:"konsole"})); const X=add(win("other",[1,1,10,10],{cls:"firefox"}));
m.load();
poll([{c:"group", gid:1, members:[id(K1), id(K2)], active:id(K2), rectFrom:id(K1)}]);
const bar = add(win("tabsandtiling-bar:1",[0,0,480,30],{cls:"tabs-and-tiling"}));
const snap=()=>[K1,K2,X,bar].map(w=>rect(w).join(":")).join(" | ");
const s0 = snap();
// The app answers the "added" event straight away with the join command: the window never gets a tile.
const K3 = win("k3",[300,300,300,200],{cls:"konsole"});
m.reply([{c:"group", gid:1, members:[id(K1), id(K2), id(K3)], active:id(K3)}]);
add(K3);
assert.strictEqual(snap(), s0, "group did not move");
assert.deepStrictEqual(rect(K3), rect(K2));
// the app says nothing (not a tab): the window gets its tile once the answer is in
const L = add(win("l",[1,1,50,50],{cls:"other"}));
assert.notDeepStrictEqual(rect(L), [1,1,50,50], "a window that is not tabbed is tiled");
// a different program still tiles at once
const F = add(win("f2",[5,5,100,100],{cls:"firefox"}));
console.log("auto tab tiling checks passed");
