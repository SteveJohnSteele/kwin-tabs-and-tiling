# Why this is a Python + KWin tool (the KWin-only experiments)

The Python version was the prototype. It took fewer than 10 tries to get a working, stable
version (0.3.0), and 0.4.0 is the one first published.

Later we looked at a KWin-only version (everything in the KWin script, no separate app). After
more than 50 experiments and versions, across several LLMs, it turned out not to be practical,
for these reasons:

## 1. Script-created windows are not part of the normal window stack

Windows created by a KWin script (the tab bars, drop targets, previews) are owned by KWin and
treated as internal windows. They are not part of the normal window stack: they sit in a layer
above every normal window, so they are always topmost. What we measured:

- `keepBelow` has no effect on them.
- In a test spike we got the stacking to behave: the dragged window went over a bar, and
  `Workspace.constrain()` could pin a bar below other windows. It needs `constrain()` to be kept
  up for every bar, window and move.
- In practice, in the real tab bar, it did not hold: the tab bar stayed on top of regular
  windows, which fits the rule above that KWin's own windows are always above regular ones.
  A bar is then drawn over the windows it should sit behind.

In the Python version the bars are ordinary windows in the normal stack, so the script can stack
them like any other window, and this problem does not exist.

## 2. Other costs

- QML and the KWin scripting API are poorly documented, and errors are silent or only show in
  the journal (for example, a function named `short` is a reserved word and the whole script
  failed to load).
- Each experiment needed a reload and a manual look, and results were hard to repeat.
- Settings handled by KWin are cached and do not refresh after Apply, which is why settings
  now live in the Python app.

## Decision

After more than three days and about 50 tries, Steve decided the KWin-only path was not worth
continuing and went back to the Python + KWin design: Python holds the logic and the windows
and settings, and the KWin script does only what Python cannot do on Wayland (moving and
stacking other applications' windows). The two sides talk over D-Bus.

The experiment code is not part of this repository or the install; it is kept locally by the author.
