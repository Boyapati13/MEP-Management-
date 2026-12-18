"""Run built-in tests by default. Use ERP_TEST_BINDING only with a disposable engine."""

import json
import os
import secrets
import subprocess
import tempfile
import time
import urllib.request
import urllib.error
from pathlib import Path
from contextlib import contextmanager

base = "http://127.0.0.1:36339"
password = "Demo!" + secrets.token_hex(18)
binding = json.loads(os.getenv("ERP_TEST_BINDING", "{}"))
native = not binding


def call(path, body, token="", status=200):
    req = urllib.request.Request(
        base + "/api/" + path,
        data=json.dumps(body).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
        },
    )
    try:
        response = urllib.request.urlopen(req, timeout=25)
    except urllib.error.HTTPError as error:
        response = error
    result = json.load(response)
    assert response.status == status or (status == 200 and response.status == 201), (
        path,
        response.status,
        result.get("error"),
    )
    return result


@contextmanager
def server(users):
    env = dict(
        os.environ,
        NODE_ENV="production",
        RAILWAY_SERVICE_ID="test",
        PORT="36339",
        MEP_DB_PATH=db,
        MEP_BOOTSTRAP_ADMIN_PASSWORD=password,
        FIELDHUB_ERP_USERS=json.dumps(users),
    )
    if native:
        for key in ["ODOO_URL", "ORBIT_DATABASE", "FIELDHUB_ERP_USERS"]:
            env.pop(key, None)
    p = subprocess.Popen(
        ["node", "dist/server.cjs"], env=env, stdout=subprocess.DEVNULL
    )
    try:
        for i in range(100):
            assert p.poll() is None
            try:
                urllib.request.urlopen(base + "/api/ready", timeout=1)
                break
            except OSError:
                time.sleep(0.15)
        yield call(
            "login",
            {"username": "operator" if users else "admin", "password": password},
        )["token"]
    finally:
        p.terminate()
        p.wait(timeout=10)


with tempfile.TemporaryDirectory() as temp:
    db = temp + "/hub.db"
    with server([]) as admin:
        org = call(
            "companies",
            dict(name="Test contractor", type="Main Contractor", status="Active"),
            admin,
        )["id"]
        user = call(
            "users",
            dict(
                username="operator",
                name="Operator",
                company_id=org,
                role="Admin",
                password=password,
            ),
            admin,
        )["id"]
        if native:
            other = call(
                "companies",
                dict(name="Other", type="Main Contractor", status="Active"),
                admin,
            )["id"]
            call(
                "users",
                dict(
                    username="other",
                    name="Other",
                    role="Admin",
                    company_id=other,
                    password=password,
                ),
                admin,
            )
        else:
            call("erp/work", {"action": "read"}, admin, 403)
        binding.update(user=user, organisation=org)
    if not native:
        with server([dict(binding, organisation="other")]) as admin:
            call("erp/work", {"action": "read"}, admin, 403)
        assert Path(db + ".before-1.6.0").is_file()
        with server([dict(binding, actor=binding["actor"] + 999)]) as admin:
            call("erp/work", {"action": "read"}, admin, 403)
    with server([binding]) as admin:

        def work(action, data=None, status=200):
            return call(
                "erp/work",
                {"action": action, "data": data or {}, "company": 999, "actor": 1},
                admin,
                status,
            )

        snapshot = work("read")
        if native:
            assert snapshot["native"] and not snapshot["personal"]
            assert Path(db + ".before-1.6.0").is_file()
        else:
            assert snapshot["company"] == binding["company"]
            assert binding["key"] not in json.dumps(snapshot)
        work("logout", status=422)
        work("projects", {"ref": "missing"}, 422 if native else 403)
        pid = call(
            "projects",
            dict(
                name="Valletta HVAC",
                currency="EUR",
                client="Client",
                status="Active",
                start_date="2026-01-01",
                end_date="2026-12-31",
                budget=3200,
            ),
            admin,
        )["id"]
        call(
            "users",
            dict(
                username="visitor",
                name="Client",
                role="Client",
                password=password,
                project_ids=[pid],
            ),
            admin,
        )
        client = call("login", dict(username="visitor", password=password))["token"]
        call("erp/work", {"action": "read"}, client, 403)
        partner = work("customers", {"name": "Harbour " + secrets.token_hex(3)})["id"]
        if native:
            other_token = call("login", dict(username="other", password=password))[
                "token"
            ]
            assert (
                call("erp/work", {"action": "read"}, other_token)["views"]["customers"]
                == []
            )
            call(
                "erp/work",
                {
                    "action": "pipeline",
                    "data": {"name": "Forbidden", "amount": 2, "partner": partner},
                },
                other_token,
                403,
            )
            assert not work("read")["views"]["projects"]
            call("projects/" + pid + "/companies", {"company_id": org}, admin)
            assert work("read")["views"]["projects"][0]["name"] == "Valletta HVAC"
            print("PASS FieldHub company isolation and live project register")
        else:
            data = {"ref": pid, "partner": str(partner), "name": "spoof"}
            work("projects", data, 403)
            call("projects/" + pid + "/companies", {"company_id": org}, admin)
            project = work("projects", data)["id"]
            assert project == work("projects", data)["id"]
            task = work("tasks", {"name": "Air balancing", "project": str(project)})[
                "id"
            ]
            views = work("read")["views"]
            assert any(
                p["id"] == project and p["name"] == "Valletta HVAC"
                for p in views["projects"]
            )
            assert any(
                t["id"] == task and t["project_id"][0] == project
                for t in views["tasks"]
            )
            print("PASS account, role, company, project link, repeat and task")
        item = work("products", dict(name="Survey", kind="service", price=560))["id"]
        lead = work("pipeline", dict(name="Lighting", partner=partner, amount=1120))[
            "id"
        ]
        line = dict(product=item, qty=2, price=560, vat=18)
        if native:
            work("quotes", dict(partner=partner, product=item, qty=1, price=10), 422)
            work(
                "quotes",
                dict(partner=partner, product=item, qty=1, price=10, vat=-1),
                422,
            )
            work("move", dict(id=lead, stage=2))
            assert work("read")["views"]["pipeline"][0]["stage_id"][0] == 2
        quote = work("quotes", dict(partner=partner, lead=lead, **line))["id"]

        def confirmation():
            row = next(r for r in work("read")["views"]["quotes"] if r["id"] == quote)
            return dict(id=quote, version=row["write_date"])

        work("confirm_quote", confirmation(), 403)
        work("confirm_quote", dict(confirmed=True, **confirmation()))
        sale = dict(confirmed=True, **confirmation())
        invoice = work("invoice_order", sale)["id"]
        work("invoice_order", sale, 422)
        vendor = work("vendors", {"name": "Supplier"})["id"]
        order = work("orders", dict(partner=vendor, **line))["id"]
        views = work("read")["views"]
        assert any(
            r["id"] == invoice and r["state"] == "draft" and r["amount_total"] == 1321.6
            for r in views["invoices"]
        )
        assert any(r["id"] == order and r["state"] == "draft" for r in views["orders"])
        assert work("excel", {"view": "quotes"})["file"].startswith("UEs")
        csv = "name,email,phone\nAcme," + secrets.token_hex(6) + "@example.org,12345"
        preview = work("import_customers", dict(csv=csv))
        assert (
            work("import_customers", dict(csv=csv, confirm=preview["token"]))["created"]
            == 1
        )
        print(
            "PASS opportunity, order, invoice, duplicate rejection, purchasing, CSV and XLSX"
        )
        if native:
            import sqlite3

            def entry(action, status=200, token=admin, **fields):
                return call(
                    "erp/postings",
                    dict(action=action, confirmed=True, **fields),
                    token,
                    status,
                )

            entry("read", 403, client)
            entry("post", 403, other_token, id=str(invoice))
            entry("post", id=str(invoice))
            entry("post", 409, id=str(invoice))
            entry("settle", id=str(invoice), ref="bank1", amount="100.00")
            entry("settle", 409, id=str(invoice), ref="bank1", amount="100.00")
            entry("settle", 409, id=str(invoice), ref="bank2", amount="1221.61")
            entry("settle", id=str(invoice), ref="bank2", amount="1221.60")
            assert work("read")["views"]["invoices"][0]["state"] == "paid"
            bill = work("bills", dict(partner=vendor, **line))["id"]
            entry("post", id=str(bill))
            with sqlite3.connect(db) as conn:
                conn.execute(
                    "INSERT INTO workers(id,name,company_id,status) VALUES('w1','Team member',?,'Active')",
                    (org,),
                )
                for sku, qty, cost in [("IN1", 10, 3), ("IN2", 5, 4), ("OUT", 0, 0)]:
                    conn.execute(
                        "INSERT INTO warehouse_stock(id,owner,sku,material,unit,current_stock,unit_cost) VALUES(?,?,?,?,'pc',?,?)",
                        (sku, org, sku, sku, qty, cost),
                    )
            batch = dict(
                ref="m1",
                output="OUT",
                quantity="2",
                inputs=[dict(id="IN1", quantity="2"), dict(id="IN2", quantity="1")],
            )
            entry(
                "production",
                409,
                **dict(
                    batch, inputs=[batch["inputs"][0], dict(id="IN2", quantity="6")]
                ),
            )
            with sqlite3.connect(db) as conn:
                conn.execute("INSERT INTO site_reservations VALUES ('site-1','IN2',5)")
            entry("production", 409, **batch)
            with sqlite3.connect(db) as conn:
                conn.execute("DELETE FROM site_reservations WHERE order_id='site-1'")
            entry("production", **batch)
            entry("production", 409, **batch)
            with sqlite3.connect(db) as conn:
                assert conn.execute(
                    "SELECT id,current_stock,unit_cost FROM warehouse_stock WHERE owner=? ORDER BY id",
                    (org,),
                ).fetchall() == [("IN1", 8, 3), ("IN2", 4, 4), ("OUT", 2, 5)]
                assert (
                    conn.execute(
                        "SELECT count(*) FROM warehouse_ledger WHERE owner=?", (org,)
                    ).fetchone()[0]
                    == 3
                )
            payroll = dict(
                worker="w1",
                period="2026-11",
                hours="160",
                rate="10",
                overtime="4",
                extraRate="15",
                bonus="40",
                tax="150",
                social="120",
                employer="130",
            )
            pay = entry("preview", **payroll)["pay"]
            assert pay["gross"] == 170000 and pay["net"] == 143000
            payroll["review"] = json.dumps(pay, separators=(",", ":"))
            entry("payroll", 409, **dict(payroll, bonus="90"))
            entry("payroll", **payroll)
            entry("payroll", 409, **payroll)
            ledger = entry("read")
            assert sum(r["balance"] for r in ledger["trial"]) == 0
            assert len(ledger["entries"]) == 6
            assert not entry("read", token=other_token)["entries"]
            print(
                "PASS posting, settlement, stock rollback, payroll preview and isolation"
            )
        if os.getenv("ERP_CHROME"):
            from playwright.sync_api import sync_playwright

            with sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.environ["ERP_CHROME"], args=["--no-sandbox"]
                )
                page = browser.new_page(viewport={"width": 1450, "height": 920})
                page.set_default_timeout(5000)
                page.goto(base)
                page.locator("#mep-login-username").fill("operator")
                page.locator("#mep-login-password").fill(password)
                page.locator("#mep-login-password").press("Enter")
                page.wait_for_timeout(1300)

                page.locator("#sidebar-project-select").select_option(pid)
                page.get_by_text("Commercial", exact=True).first.click()
                if native:
                    worker = call(
                        "users",
                        dict(
                            username="receiver",
                            name="Receiver",
                            role="Worker",
                            company_id=org,
                            password=password,
                            project_ids=[pid],
                        ),
                        admin,
                    )["id"]
                    with sqlite3.connect(db) as conn:
                        conn.execute(
                            "UPDATE workers SET user_id=?,project_id=? WHERE id='w1'",
                            (worker, pid),
                        )
                    page.get_by_text("Warehouse", exact=True).first.click()
                    page.get_by_role("button", name="Assign to project").first.click()
                    page.get_by_label("Job", exact=True).select_option(pid)
                    page.get_by_label("Delivery location").fill("Level 3")
                    page.get_by_label("Receiving employee").select_option(worker)
                    page.get_by_role("button", name="Create transfer").click()
                    page.locator("summary").filter(has_text="WH-").first.wait_for()
                    assert (
                        "WH-"
                        in page.locator(".store-ticket summary").first.inner_text()
                    )
                    print("PASS warehouse assignment and generated transfer number")
                    with sqlite3.connect(db) as conn:
                        order, lines = conn.execute(
                            "SELECT id,lines FROM site_orders WHERE project_id=?",
                            (pid,),
                        ).fetchone()
                    route = "projects/" + pid + "/store-orders/" + order + "/"
                    call(route + "accept", dict(version=1), admin)
                    receiver = call(
                        "login", dict(username="receiver", password=password)
                    )["token"]
                    call(
                        route + "receive",
                        dict(
                            version=2,
                            quantities=[
                                dict(
                                    id=json.loads(lines)[0]["id"],
                                    quantity=1,
                                    checked=True,
                                )
                            ],
                            signature=[[[1, 1], [43, 120], [100, 30]]],
                        ),
                        receiver,
                    )
                    page.on("dialog", lambda dialog: dialog.accept())
                    page.get_by_text("Inventory", exact=True).first.click()
                    page.get_by_label("Original warehouse delivery").select_option(
                        index=1
                    )
                    page.get_by_label("Return quantity").fill("0.5")
                    page.get_by_label("Return reason").fill("Surplus, unopened")
                    page.get_by_role(
                        "button", name="Send to warehouse", exact=True
                    ).click()
                    page.get_by_text("RTN-", exact=False).first.wait_for()
                    page.get_by_text("Warehouse", exact=True).first.click()
                    page.get_by_role("button", name="Returns", exact=True).click()
                    page.get_by_role("button", name="Receive into warehouse").click()
                    page.get_by_text(
                        "Received into warehouse", exact=False
                    ).first.wait_for()
                    print("PASS project dispatch and warehouse confirmation in browser")
                page.get_by_text("Business ERP", exact=True).first.click()
                if native:
                    panel = page.locator(".posting")
                    panel.get_by_text("Trial balance · EUR").wait_for()
                    with page.expect_download() as downloaded:
                        panel.get_by_text("Export balance to Excel").click()
                    assert downloaded.value.path().read_bytes().startswith(b"PK")
                    panel.get_by_text("Payroll", exact=True).click()
                    panel.locator("select[name=worker]").select_option("w1")
                    panel.get_by_label("Month").fill("2026-12")
                    panel.get_by_label("Regular hours").fill("10")
                    panel.get_by_label("Hourly rate").fill("12")
                    panel.get_by_text("Review pay").click()
                    panel.get_by_text("Post payroll", exact=True).wait_for()
                    panel.get_by_text("Manufacturing", exact=True).click()
                    panel.get_by_text("Add component").click()
                    assert panel.locator("select[name=component]").count() == 2
                    panel.get_by_text("Journal", exact=True).click()
                    panel.get_by_text("BUILD/M1", exact=False).first.wait_for()
                    panel.locator("summary").filter(has_text="PAY/2026-11").click()
                    with page.expect_download() as downloaded:
                        panel.get_by_text("Export pay breakdown").click()
                    assert downloaded.value.path().read_bytes().startswith(b"PK")
                    page.get_by_label("ERP module").select_option("invoices")
                    page.get_by_text(
                        "INV-DRAFT-" + str(invoice), exact=True
                    ).first.wait_for()
                else:
                    page.get_by_label("ERP module").select_option("projects")
                    page.get_by_role("button", name="Link FieldHub project").click()
                    page.locator("dialog[open]").get_by_text(
                        "Valletta HVAC", exact=True
                    ).wait_for()
                    page.locator("dialog[open] select[name=partner]").select_option(
                        str(partner)
                    )
                    page.get_by_role("button", name="Save", exact=True).click()
                    page.locator("dialog[open]").wait_for(state="hidden")
                    page.get_by_text("Saved in Projects", exact=True).wait_for()
                    print("PASS repeat project link via FieldHub sidebar")
                page.get_by_label("ERP module").select_option("customers")
                page.get_by_text("New customer", exact=True).first.click()
                name = "Dockyard " + secrets.token_hex(4)
                page.locator("dialog[open] input[name=name]").fill(name)
                page.get_by_role("button", name="Save", exact=True).click()
                page.get_by_text(name, exact=True).first.wait_for()
                page.reload()
                page.wait_for_timeout(900)
                if not page.get_by_label("ERP module").count():
                    page.get_by_text("Commercial", exact=True).first.click()
                    page.get_by_text("Business ERP", exact=True).first.click()
                page.get_by_label("ERP module").select_option("customers")
                page.set_viewport_size({"width": 390, "height": 840})
                page.get_by_text(name, exact=True).first.wait_for()
                assert page.evaluate(
                    "document.documentElement.scrollWidth <= innerWidth"
                )
                print("PASS browser")
                browser.close()
