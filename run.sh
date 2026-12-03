#!/usr/bin/env bash
# Serve the game locally (any static server works; this uses Python).
# Responses are sent with `Cache-Control: no-store` so the browser never mixes a
# cached copy of one JS module with a fresh copy of another after an edit —
# a mismatch there breaks the module graph and leaves every button dead.
cd "$(dirname "$0")"
PORT="${1:-8000}"
echo "Serving 'Place the Country' at http://localhost:$PORT"
echo "Open that URL in your browser. Press Ctrl+C to stop."
exec python3 - "$PORT" <<'PY'
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

ThreadingHTTPServer(("", int(sys.argv[1])), NoCache).serve_forever()
PY
