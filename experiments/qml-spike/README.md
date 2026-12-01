# QML spike: can a pure KWin script draw the tab bars?

A throw-away KWin script, separate from the real one. It tests whether the Python app could be
replaced by QML inside KWin. It does nothing to your windows; it only draws a test bar above the
active window and a test overlay.

Install:   `./install-spike.sh`      Remove:   `./uninstall-spike.sh`

## Tests (about a minute)

1. Click any normal window. A dark bar with three tabs should appear **above** it and follow it
   when you move or resize the window. *(questions 1 and 2)*
2. Click on the bar, then press the mouse on it and drag sideways. A light "dragging" tab should
   follow the pointer. Check whether the window below **keeps focus** (its title bar stays active).
   *(question 3)*
3. Press **Meta+Shift+O**. An amber translucent rectangle should cover the active window for
   three seconds, and clicks should pass through it to the window beneath. *(question 4)*
4. Run `journalctl --user -b | grep tabspike` and send me the whole output, plus a line on what
   you saw for each of the three tests above (worked / did not / something odd).

If nothing appears at all, the log still says why (or that the script never loaded).
