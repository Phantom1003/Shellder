#!/usr/bin/env python3
"""The other end of Tests/task-clients.sh: serves probe.js to the two
copies of the app (SHELLDER_PROBE) with where to answer in front of it,
prints what their pages say, and holds a request for a step (`/until`)
until the other page has said it. Ends when the page says DONE (0), when it says FAIL (1),
or after SECONDS (1).

    serve.py PORT SECONDS
"""
import http.server
import json
import os
import sys
import threading
import time
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))


def main():
    port, seconds = int(sys.argv[1]), float(sys.argv[2])
    door = {"origin": f"http://127.0.0.1:{port}"}
    over = threading.Event()
    failed = []
    steps = {}
    lock = threading.Lock()

    def step(name):
        with lock:
            return steps.setdefault(name, threading.Event())

    def heard(line):
        if not line:
            return
        print(line, flush=True)
        if line.startswith("STEP "):
            step(line[5:]).set()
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
            if url.path == "/wait":
                time.sleep(0.04)
            if url.path == "/until":
                step(urllib.parse.parse_qs(url.query)["s"][0]).wait(40)
            if url.path == "/say":
                heard(urllib.parse.parse_qs(url.query).get("l", [""])[0])
            self.send_response(204)
            self.end_headers()

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if not over.wait(seconds):
        print("the page did not finish in time", file=sys.stderr)
        sys.exit(1)
    for f in failed:
        print(f, file=sys.stderr)
    sys.exit(1 if failed else 0)


main()
