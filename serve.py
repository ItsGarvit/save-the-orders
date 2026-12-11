"""Local server for Save the Orders.

Some Windows setups serve .mjs files as text/plain, which browsers refuse to
run as JavaScript modules. This server sets the correct type.

Usage: python serve.py [port]    (default port 8000)
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".woff2": "font/woff2",
    }


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print(f"Serving on http://127.0.0.1:{port}/  (Ctrl+C to stop)")
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
