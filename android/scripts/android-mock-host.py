"""Durable local HTTPS host for Android pairing / Resume smoke tests.

Serves the minimum Android pairing contract:
- POST /api/v1/pair            -> device + pages_session cookie
- GET  /api/v1/bootstrap       -> 200 + X-Pages-CSRF (fast, threaded)
- POST /api/v1/query           -> minimal session.state
- GET  /, /resume              -> deterministic HTML for WebView/CDP checks

This server is for the owner-run Android smoke script only; it never ships.
"""

import json
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG = sys.argv[1]
CERT = sys.argv[2]
KEY = sys.argv[3]
PORT = int(sys.argv[4]) if len(sys.argv) > 4 else 9445


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        with open(LOG, "a") as f:
            f.write("%s - %s\n" % (self.command, fmt % args))

    def _reply(self, status, body=b"", headers=None):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)
        self.close_connection = True

    def do_GET(self):
        with open(LOG, "a") as f:
            f.write("GET %s cookie=%s\n" % (self.path, self.headers.get("Cookie", "")))
        if self.path == "/api/v1/bootstrap":
            self._reply(200, '{"ok":true}', {
                "Content-Type": "application/json",
                "X-Pages-CSRF": "csrf-abc",
            })
            return
        if self.path in ("/", "/resume"):
            body = """<!doctype html><html><head><title>Zeta Android Smoke</title></head>
<body><h1>Zeta Android Smoke</h1><p id="route">%s</p>
<a href="/resume">Resume sessions</a></body></html>""" % self.path
            self._reply(200, body, {"Content-Type": "text/html; charset=utf-8"})
            return
        self._reply(404, "not found")

    def do_POST(self):
        n = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(n)
        with open(LOG, "a") as f:
            f.write("POST %s body=%s cookie=%s\n" % (
                self.path,
                raw.decode("utf-8", "replace"),
                self.headers.get("Cookie", ""),
            ))
        if self.path == "/api/v1/pair":
            result = {
                "csrf": "csrf-abc",
                "device": {
                    "id": "dev-1",
                    "token": "tok-1",
                    "binding": {"workspaceId": "ws-demo", "sessionId": "sess-1"},
                    "scopes": ["pages.read", "pages.write"],
                },
            }
            self._reply(200, json.dumps(result), {
                "Content-Type": "application/json",
                "Set-Cookie": "pages_session=session123; Path=/; Secure; HttpOnly; SameSite=Strict",
            })
            return
        if self.path == "/api/v1/query":
            self._reply(200, json.dumps({"ok": True, "result": {
                "sessionId": "sess-1", "isStreaming": False, "stateVersion": 1,
            }}), {"Content-Type": "application/json"})
            return
        self._reply(404, "not found")


server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CERT, KEY)
server.socket = ctx.wrap_socket(server.socket, server_side=True)
server.serve_forever()
