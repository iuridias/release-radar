#!/bin/sh
# Starts Release Radar on Linux and macOS. The first run installs the dependencies.
cd "$(dirname "$0")" || exit 1

if [ ! -x .venv/bin/pip ]; then
    echo "[Release Radar] Creating the Python virtual environment..."
    if ! python3 -m venv .venv; then
        echo "Could not create the virtual environment. Check that Python 3.11+ is installed (on Debian and Ubuntu, also python3-venv)."
        exit 1
    fi
fi

echo "[Release Radar] Checking dependencies..."
if ! .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt; then
    echo "Could not install the dependencies."
    exit 1
fi

[ -f .env ] || cp .env.example .env

PORT="${PORT:-8000}"
echo "[Release Radar] Running at http://127.0.0.1:$PORT  (press Ctrl+C to stop)"
exec .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
