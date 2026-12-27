"""Evaluate a small DOM probe in the active Android WebView over CDP.

Usage (inside WSL while `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` is active):
    python3 android/scripts/android-cdp-eval.py [port]

Prints `pathname|title|body innerText` for the first page whose URL contains
`/resume` (else the first page). The handshake intentionally omits Origin,
matching Chrome DevTools' local WebSocket policy.
"""

import base64
import json
import os
import socket
import struct
import sys
import urllib.parse
import urllib.request

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 9222
EXPRESSION = "location.pathname + '|' + document.title + '|' + document.body.innerText.replace(/\\s+/g, ' ').trim()"


def main() -> int:
    pages = json.load(urllib.request.urlopen(f"http://localhost:{PORT}/json", timeout=5))
    if not pages:
        print("no WebView CDP pages", file=sys.stderr)
        return 1
    page = next((p for p in pages if "/resume" in p.get("url", "")), pages[0])
    ws_url = page.get("webSocketDebuggerUrl", "")
    if not ws_url:
        print("CDP page has no webSocketDebuggerUrl", file=sys.stderr)
        return 1
    u = urllib.parse.urlparse(ws_url)
    sock = socket.create_connection(("127.0.0.1", u.port or 80), timeout=8)
    key = base64.b64encode(os.urandom(16)).decode()
    request = (
        f"GET {u.path or '/'} HTTP/1.1\r\n"
        f"Host: localhost:{u.port or 80}\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    )
    sock.sendall(request.encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = sock.recv(4096)
        if not chunk:
            print("CDP handshake closed", file=sys.stderr)
            return 1
        buf += chunk
    head, remainder = buf.split(b"\r\n\r\n", 1)
    status = head.split(b"\r\n", 1)[0]
    if b"101" not in status:
        print(f"CDP handshake failed: {status.decode(errors='replace')}", file=sys.stderr)
        return 1

    payload = json.dumps({
        "id": 1,
        "method": "Runtime.evaluate",
        "params": {"expression": EXPRESSION, "returnByValue": True},
    }).encode()
    mask = os.urandom(4)
    frame = bytearray([0x81])
    if len(payload) < 126:
        frame.append(0x80 | len(payload))
    elif len(payload) < 65536:
        frame.append(0x80 | 126)
        frame += struct.pack(">H", len(payload))
    else:
        frame.append(0x80 | 127)
        frame += struct.pack(">Q", len(payload))
    frame += mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    sock.sendall(bytes(frame))

    pending = remainder

    def read_exact(n: int) -> bytes:
        nonlocal pending
        out = pending[:n]
        pending = pending[n:]
        while len(out) < n:
            chunk = sock.recv(n - len(out))
            if not chunk:
                raise EOFError("CDP socket closed")
            out += chunk
        return out

    for _ in range(20):
        h = read_exact(2)
        op = h[0] & 0x0F
        length = h[1] & 0x7F
        if length == 126:
            length = struct.unpack(">H", read_exact(2))[0]
        elif length == 127:
            length = struct.unpack(">Q", read_exact(8))[0]
        masked = bool(h[1] & 0x80)
        mask_bytes = read_exact(4) if masked else b""
        data = read_exact(length)
        if masked:
            data = bytes(b ^ mask_bytes[i % 4] for i, b in enumerate(data))
        if op != 1:
            continue
        message = json.loads(data.decode("utf-8", "replace"))
        if message.get("id") == 1:
            value = message.get("result", {}).get("result", {}).get("value")
            if value is None:
                print(f"CDP evaluate returned no value: {message}", file=sys.stderr)
                return 1
            print(value)
            return 0
    print("CDP evaluate timed out", file=sys.stderr)
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"CDP evaluate failed: {exc}", file=sys.stderr)
        sys.exit(1)
