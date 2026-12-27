"""The password of a copy of RedPen that is on the internet.

On your own computer REDPEN_PASSWORD is not set and nothing is asked. A hosted
copy (Render sets RENDER itself) refuses to work until a password is set,
because it holds students' names, papers and marks."""
import asyncio
import base64
import binascii
import hmac
import os
import secrets
import time
from collections import deque

shortest = 8


def _refusal(status: int, text: str, headers: list | None = None):
    async def send_it(scope, send):
        if scope["type"] == "websocket":
            return await send({"type": "websocket.close", "code": 1008})
        body = text.encode()
        await send({"type": "http.response.start", "status": status, "headers": [
            (b"content-type", b"text/plain; charset=utf-8"), (b"content-length", str(len(body)).encode()),
            (b"cache-control", b"no-store"), *(headers or [])]})
        await send({"type": "http.response.body", "body": body})
    return send_it


def _on(name: str) -> bool:
    """A switch from the environment. Empty, 0, false, no or off mean off, so a host
    that asks for a value can be given 0."""
    return os.environ.get(name, "").strip().lower() not in ("", "0", "false", "no", "off")


class Password:
    """Asks with the browser's own sign in box, then keeps a session cookie,
    which the live updates (a WebSocket) can also carry."""

    def __init__(self, app):
        self.app = app
        self.session = secrets.token_urlsafe(32)
        self.failures: deque = deque()

    def _has_cookie(self, headers: dict) -> bool:
        for part in headers.get(b"cookie", b"").split(b";"):
            name, _, value = part.strip().partition(b"=")
            if name == b"redpen_session" and hmac.compare_digest(value, self.session.encode()):
                return True
        return False

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket") or scope["path"] == "/healthz":
            return await self.app(scope, receive, send)
        secret = os.environ.get("REDPEN_PASSWORD", "")
        hosted = _on("RENDER") or _on("REDPEN_REQUIRE_PASSWORD")
        if not secret and not hosted:
            return await self.app(scope, receive, send)
        if len(secret) < shortest:
            return await _refusal(503, f"Set REDPEN_PASSWORD (at least {shortest} characters) on the server, "
                                       "then restart it.")(scope, send)

        headers = dict(scope["headers"])
        if self._has_cookie(headers):
            return await self.app(scope, receive, send)

        kind, _, given = headers.get(b"authorization", b"").partition(b" ")
        if kind.lower() == b"basic":
            now = time.monotonic()
            while self.failures and now - self.failures[0] > 60:
                self.failures.popleft()
            if len(self.failures) >= 20:          # slows down someone guessing
                return await _refusal(429, "Too many wrong passwords. Wait a minute.")(scope, send)
            try:
                word = base64.b64decode(given, validate=True).partition(b":")[2]
            except (binascii.Error, ValueError):
                word = b""
            if hmac.compare_digest(word, secret.encode()):
                secure = "; Secure" if headers.get(b"x-forwarded-proto") == b"https" else ""
                cookie = f"redpen_session={self.session}; Path=/; HttpOnly; SameSite=Strict{secure}".encode()

                async def with_cookie(message):
                    if message["type"] == "http.response.start":
                        message = {**message, "headers": [*message.get("headers", []), (b"set-cookie", cookie)]}
                    await send(message)

                return await self.app(scope, receive, with_cookie if scope["type"] == "http" else send)
            self.failures.append(now)
            await asyncio.sleep(1)

        return await _refusal(401, "Password needed.",
                              [(b"www-authenticate", b'Basic realm="RedPen", charset="UTF-8"')])(scope, send)
