"""Verify the preview through loopback without forwarding credentials."""
import json
import os
from html import unescape
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, HTTPRedirectHandler, ProxyHandler, Request


class LocalOnly(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("Unexpected redirect during login verification")


def verify(env, browser=None):
    base = "http://127.0.0.1:8069"
    if browser is None:
        browser = build_opener(ProxyHandler({}), LocalOnly(), HTTPCookieProcessor(CookieJar()))
    with browser.open(base + "/web/health?db_server_status=1", timeout=15) as result:
        health = json.load(result)
        if health.get("status") != "pass" or not health.get("db_server_status"):
            raise RuntimeError("Database unavailable")
    credentials = dict(db=env.get("ORBIT_DATABASE") or env["PGDATABASE"],
                       login=env["ORBIT_ADMIN_LOGIN"], password=env["ORBIT_ADMIN_PASSWORD"])
    request = Request(base + "/web/session/authenticate", json.dumps({
        "jsonrpc": "2.0", "method": "call", "params": credentials, "id": 1
    }).encode(), headers={"Content-Type": "application/json"})
    with browser.open(request, timeout=45) as result:
        reply = json.load(result)
        uid = (reply.get("result") or {}).get("uid")
        if reply.get("error") or type(uid) is not int or uid <= 0:
            raise RuntimeError("Administrator login failed")
    try:
        with browser.open(base + "/fieldhub", timeout=45) as result:
            body = result.read().decode()
            if "<h1>Project overview</h1>" not in body or env["ORBIT_COMPANY"] not in unescape(body):
                raise RuntimeError("Unexpected workspace or company")
    finally:
        logout = Request(base + "/web/session/destroy", b'{"jsonrpc":"2.0","method":"call","params":{},"id":2}',
                         headers={"Content-Type": "application/json"})
        with browser.open(logout, timeout=15) as result:
            if json.load(result).get("error"):
                raise RuntimeError("Verification session cleanup failed")


if __name__ == "__main__":
    verify(os.environ)
    print("Authenticated workspace and database readiness passed")
