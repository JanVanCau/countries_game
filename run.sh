#!/usr/bin/env bash
# Serve the game locally (any static server works; this uses Python).
cd "$(dirname "$0")"
PORT="${1:-8000}"
echo "Serving 'Place the Country' at http://localhost:$PORT"
echo "Open that URL in your browser. Press Ctrl+C to stop."
exec python3 -m http.server "$PORT"
