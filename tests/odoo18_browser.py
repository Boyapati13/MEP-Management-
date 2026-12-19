"""Run only after odoo18_smoke.py on a local disposable database."""

import os, xmlrpc.client, base64, io
from playwright.sync_api import sync_playwright

url = os.environ["ODOO_URL"]
if (
    not url.startswith("http://127.0.0.1:")
    or os.environ.get("FIELDHUB_TEST_DISPOSABLE") != "1"
):
    raise RuntimeError("Requires disposable database")
db = os.environ["ODOO_DB"]
pw = os.environ["ODOO_API_KEY"]
uid = xmlrpc.client.ServerProxy(url + "/xmlrpc/2/common").authenticate(
    db, "admin", pw, {}
)


def rpc(model, method, *args):
    return xmlrpc.client.ServerProxy(url + "/xmlrpc/2/object").execute_kw(
        db, uid, pw, model, method, args
    )


from reportlab.pdfgen.canvas import Canvas

buf = io.BytesIO()
c = Canvas(buf)
c.drawString(50, 650, "Install chilled water branch")
c.showPage()
c.save()
pid = rpc("project.project", "search", [])[0]
rid = rpc(
    "mep.document",
    "create",
    dict(
        name="Test plan",
        project_id=pid,
        attachment_name="drawing.pdf",
        attachment_data=base64.b64encode(buf.getvalue()).decode(),
    ),
)
aid = rpc("ir.actions.act_window", "search", [["res_model", "=", "mep.document"]])[0]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("ERP_CHROME"))
    page = b.new_page()
    page.on("pageerror", lambda e: print("ERROR", str(e)[:165]))
    page.on(
        "console", lambda m: print("LOG", m.text[:168]) if m.type == "error" else None
    )
    page.goto(url + "/web/login")
    print("LOGIN", page.title(), page.locator("body").inner_text()[:140])
    page.locator("#login").fill("admin")
    page.locator("#password").fill(pw)
    page.locator("button[type=submit]").first.click()
    page.wait_for_load_state("load")
    page.wait_for_timeout(4500)
    page.goto(f"{url}/odoo/action-{aid}/{rid}", timeout=80000)
    page.wait_for_timeout(3500)
    print(page.title(), page.locator("body").inner_text()[:385])
    page.get_by_text("Open saved PDF", exact=True).first.click(timeout=6500)
    page.wait_for_timeout(2000)
    print(page.locator("body").inner_text()[-300:])
    box = page.locator("canvas[aria-label]").first.bounding_box()
    assert box["height"] > 160
    page.mouse.move(box["x"] + 16, box["y"] + 12)
    page.mouse.down()
    page.mouse.move(box["x"] + 120, box["y"] + 140)
    page.mouse.up()
    page.get_by_text("Save marked sheet", exact=True).click(timeout=5000)
    page.wait_for_timeout(2000)
    assert rpc("mep.document", "read", [rid], ["markup"])[0]["markup"]
    print("PASS OWL PDF drawing saved")
    b.close()
