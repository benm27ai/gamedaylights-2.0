"""A one-shot call to Home Assistant's websocket API, for the few things its REST API can't answer
(Limelight's show status is only on the websocket). Standard library only: connect, log in, send the
commands, read their results, hang up. RFC 6455 framing, text frames only, no extensions.
"""
import base64
import hashlib
import json
import os
import socket
import ssl
import struct
import time
from urllib.parse import urlparse

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


class WSError(Exception):
    pass


def ws_url(api_url):
    """The REST base URL (homeassistant.base_url) -> its websocket address."""
    if api_url.rstrip("/") == "http://supervisor/core":
        return "ws://supervisor/core/websocket"
    return api_url.rstrip("/").replace("http", "ws", 1) + "/api/websocket"


class Connection:
    def __init__(self, url, timeout=3.0):
        u = urlparse(url)
        secure = u.scheme == "wss"
        host, port = u.hostname, u.port or (443 if secure else 80)
        self.deadline = time.monotonic() + timeout
        self.sock = socket.create_connection((host, port), timeout=timeout)
        if secure:
            self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=host)
        self.buf = b""
        key = base64.b64encode(os.urandom(16)).decode()
        path = u.path or "/"
        hostport = host if u.port is None else f"{host}:{u.port}"
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: {hostport}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = self._until(b"\r\n\r\n").decode("latin-1")
        status = head.split("\r\n", 1)[0]
        if " 101 " not in status + " ":
            raise WSError(f"no websocket here ({status.strip() or 'no answer'})")
        want = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        accept = next((l.split(":", 1)[1].strip() for l in head.split("\r\n") if l.lower().startswith("sec-websocket-accept:")), "")
        if accept != want:
            raise WSError("bad websocket handshake")

    # ---- bytes ----
    def _fill(self):
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise WSError("timed out")
        self.sock.settimeout(left)
        chunk = self.sock.recv(65536)
        if not chunk:
            raise WSError("connection closed")
        self.buf += chunk

    def _read(self, n):
        while len(self.buf) < n:
            self._fill()
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _until(self, mark):
        while mark not in self.buf:
            if len(self.buf) > 65536:
                raise WSError("handshake too long")
            self._fill()
        i = self.buf.index(mark) + len(mark)
        out, self.buf = self.buf[:i], self.buf[i:]
        return out

    # ---- frames ----
    def _frame(self, opcode, payload=b""):
        n = len(payload)
        head = bytes([0x80 | opcode])
        if n < 126:
            head += bytes([0x80 | n])
        elif n < 65536:
            head += bytes([0x80 | 126]) + struct.pack("!H", n)
        else:
            head += bytes([0x80 | 127]) + struct.pack("!Q", n)
        mask = os.urandom(4)   # a client masks every frame
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def send(self, msg):
        self._frame(0x1, json.dumps(msg).encode())

    def recv(self):
        """The next JSON message (answers pings, joins fragments)."""
        parts = []
        while True:
            b0, b1 = self._read(2)
            fin, opcode = b0 & 0x80, b0 & 0x0F
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack("!H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", self._read(8))[0]
            if n > 16 * 1024 * 1024:
                raise WSError("message too big")
            mask = self._read(4) if b1 & 0x80 else None
            data = self._read(n)
            if mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if opcode == 0x8:
                raise WSError("closed by Home Assistant")
            if opcode == 0x9:
                self._frame(0xA, data)
                continue
            if opcode == 0xA:
                continue
            parts.append(data)
            if fin:
                return json.loads(b"".join(parts))

    def close(self):
        try:
            self._frame(0x8, struct.pack("!H", 1000))
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


def call(api_url, token, commands, timeout=3.0):
    """Log in and run each command ({"type": ...}); returns [(success, result or error)] in order."""
    c = Connection(ws_url(api_url), timeout)
    try:
        first = c.recv()
        if first.get("type") == "auth_required":
            c.send({"type": "auth", "access_token": token or ""})
            got = c.recv()
            if got.get("type") != "auth_ok":
                raise WSError("Home Assistant didn't accept the token")
        for i, cmd in enumerate(commands, 1):
            c.send(dict(cmd, id=i))
        out = {}
        while len(out) < len(commands):
            m = c.recv()
            if m.get("type") == "result" and m.get("id") in range(1, len(commands) + 1):
                out[m["id"]] = (bool(m.get("success")), m.get("result") if m.get("success") else (m.get("error") or {}))
        return [out[i] for i in range(1, len(commands) + 1)]
    finally:
        c.close()
