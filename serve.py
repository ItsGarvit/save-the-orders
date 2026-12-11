from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".js": "text/javascript",
    }

print("Serving on http://127.0.0.1:8000/")
ThreadingHTTPServer(("127.0.0.1", 8000), Handler).serve_forever()