"""Verify the actual local Odoo session and protected workspace on a disposable install."""
import json
import os
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor

base = "http://127.0.0.1:8069"
browser = build_opener(HTTPCookieProcessor(CookieJar()))
with browser.open(base + "/web/health?db_server_status=1", timeout=15) as result:
    assert json.load(result)["db_server_status"]
credentials = dict(db=os.environ["ORBIT_DATABASE"], login=os.environ["ORBIT_ADMIN_LOGIN"],
                   password=os.environ["ORBIT_ADMIN_PASSWORD"])
browser.addheaders = [("Content-Type", "application/json")]
with browser.open(base + "/web/session/authenticate", json.dumps({
        "jsonrpc": "2.0", "method": "call", "params": credentials, "id": 1
}).encode(), timeout=45) as result:
    assert json.load(result)["result"]["uid"]
browser.addheaders = []
with browser.open(base + "/fieldhub", timeout=45) as result:
    body = result.read().decode()
    assert "Project overview" in body and os.environ["ORBIT_COMPANY"] in body
print("Authenticated workspace and database readiness passed")
