"""Run only on the dedicated restored QA database with cron disabled."""
import json
import os
import uuid
from http.cookiejar import CookieJar
from urllib.request import build_opener, HTTPCookieProcessor, ProxyHandler, Request
from urllib.parse import urlencode
from urllib.error import HTTPError

base = "http://127.0.0.1:8078"
if os.getenv("FIELDHUB_TEST_DISPOSABLE") != "fh_ui_162":
    raise RuntimeError("QA copy required")
client = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))

def call(path, form=None):
    data = urlencode(form).encode() if form is not None else None
    with client.open(base + "/fieldhub/api/" + path, data=data, timeout=90) as response:
        return json.load(response)

def denied(path, form=None):
    try:
        call(path, form)
    except HTTPError as exc:
        assert exc.code in (400,403,404), exc.code
        return
    raise AssertionError(path)

credentials = dict(db="fh_ui_162", login=os.environ["ORBIT_ADMIN_LOGIN"], password=os.environ["ORBIT_ADMIN_PASSWORD"])
req = Request(base+"/web/session/authenticate", json.dumps(dict(jsonrpc="2.0",method="call",id=1,params=credentials)).encode(), headers={"Content-Type":"application/json"})
with client.open(req,timeout=90) as res:
    assert json.load(res)["result"]["uid"]
workspace = call("workspace")
print("Available", *workspace["registers"], flush=True)
for key in workspace["registers"]:
    assert "rows" in call("register/"+key), key
denied("register/res.users")
denied("create/projects", {"name":"Missing token"})
denied("create/payroll", {"name":"Invalid", "csrf_token":workspace["csrf"]})
denied("register/tasks?project=999999999")
project = ""
for key in ("projects","tasks","updates","punchlist","rfis","incidents"):
    label = "UI QA "+uuid.uuid4().hex[:12]
    body = dict(project=project, name=label, csrf_token=workspace["csrf"],detail="QA",notes="QA fixture",due="2028-03-04")
    record = call("create/"+key,body)
    if key=="projects":
        project=record["id"]
    result=call("register/"+key+"?"+urlencode({"q":label,"project":project}))
    assert result["total"]==1 and result["rows"][0]["id"]==record["id"]
    if key=="tasks":
        assert result["rows"][0]["date_deadline"]=="2028-03-04"
    print(key,"create and read passed",flush=True)
assert call("workspace?project="+str(project))["stats"]["mine"]==1
print("Project filter, CSRF, unknown model and disallowed writes passed")
