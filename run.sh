#!/usr/bin/env bash
# Start the app with its own virtual environment (created on first run).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"
if [ ! -x .venv/bin/python ]; then
    echo "Creating .venv ..."
    python3 -m venv .venv
fi
if ! .venv/bin/python -c "import PySide6.QtWidgets, PySide6.QtDBus" 2>/dev/null; then
    echo "Installing PySide6 into .venv (first run only) ..."
    .venv/bin/pip install PySide6-Essentials
fi
exec .venv/bin/python -m tabsandtiling "$@"
