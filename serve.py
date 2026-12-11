"""Local server for Save the Orders.

Some Windows setups serve .mjs files as text/plain, which browsers refuse to
run as JavaScript modules. This server sets the correct type.

The Disruption Planner report (out/report.html) is rebuilt every time the server
starts, so it always uses the latest data/forecast.json.

Usage: python serve.py [port]    (default port 8000)
"""
import contextlib
import io
import sys
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
        ".woff2": "font/woff2",
    }


def build_report():
    # Rebuild the Disruption Planner report. The desk still works if this fails.
    try:
        import plan
        with contextlib.redirect_stdout(io.StringIO()):
            code = plan.main([])
        print("Disruption Planner report rebuilt: out/report.html" if code == 0 else "Could not build out/report.html")
    except Exception as exc:  # noqa: BLE001
        print(f"Could not build out/report.html: {exc}")


root = Path(__file__).resolve().parent
if Path.cwd().resolve() == root:
    build_report()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print(f"Serving on http://127.0.0.1:{port}/  (Ctrl+C to stop)")
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
