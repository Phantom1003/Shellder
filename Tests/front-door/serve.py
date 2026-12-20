#!/usr/bin/env python3
"""The other end of Tests/front-door.sh: serves probe.js to the app
(SHELLDER_PROBE) with where to answer in front of it, prints what the
pages say, and holds them to the order of things: the Console first,
the main window only once the Console asked for it. Ends when a page
says DONE (0), when one says FAIL or the main window came unasked (1),
or after SECONDS (1).

    serve.py PORT SECONDS
"""
import http.server
import json
import os
import sys
import threading
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    port, seconds = int(sys.argv[1]), float(sys.argv[2])
    door = {"origin": f"http://127.0.0.1:{port}"}
    over = threading.Event()
    said = []
    failed = []

    def heard(line):
        if not line:
            return
        print(line, flush=True)
        if line == "page main" and "asking for the Host Settings window" not in said:
            failed.append("the main window opened by itself")
        if line == "page tray" and "asking for the menu bar panel" not in said:
            failed.append("the menu bar panel opened by itself")
        if line == "page main" and not any(l.startswith("page console-") for l in said):
            failed.append("the main window came before any Console")
        said.append(line)
        if line.startswith("FAIL"):
            failed.append(line)
        if line == "DONE" or failed:
            over.set()

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            url = urllib.parse.urlparse(self.path)
            if url.path == "/probe.js":
                with open(os.path.join(HERE, "probe.js"), "rb") as f:
                    body = f"window.__DOOR = {json.dumps(door)};\n".encode() + f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if url.path == "/say":
                heard(urllib.parse.parse_qs(url.query).get("l", [""])[0])
            self.send_response(204)
            self.end_headers()

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if not over.wait(seconds):
        print("the pages did not finish in time", file=sys.stderr)
        sys.exit(1)
    for f in failed:
        print(f, file=sys.stderr)
    sys.exit(1 if failed else 0)


main()
