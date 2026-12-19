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


def call(path, body, token="", status=200, method=None):
    if path == "users" and body:
        body = dict(body, password=secrets.token_hex(18))
    req = urllib.request.Request(
        base + "/api/" + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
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
    if status is None:
        return response.status
    assert response.status == status or (status == 200 and response.status == 201), (
        path,
        response.status,
        result.get("error"),
    )
    if path == "users" and response.status == 201:
        session = call("login", dict(username=body["username"], password=body["password"]))
        assert session["must_change_password"]
        call("me/password", dict(current_password=body["password"], new_password=password),
             session["token"], method="PUT")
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


def check_admin_navigation():
    from playwright.sync_api import sync_playwright
    from urllib.parse import urlparse

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.environ["ERP_CHROME"], args=["--no-sandbox"]
        )
        page = browser.new_page(viewport={"width": 1480, "height": 960})
        page.set_default_timeout(6000)
        failures = []
        page.on("pageerror", lambda error: failures.append(str(error)))
        page.on("response", lambda r: failures.append((r.status, urlparse(r.url).path))
                if r.status >= 400 and r.url.startswith(base + "/api/") else None)
        page.goto(base)
        page.locator("#mep-login-username").fill("admin")
        page.locator("#mep-login-password").fill(password)
        page.locator("#mep-login-password").press("Enter")
        nav = page.locator('nav[aria-label="Primary Navigation"]:visible').first
        nav.wait_for()
        page.get_by_text("FieldHub dashboard", exact=True).first.wait_for()
        nav.get_by_text("Settings", exact=True).click()
        page.get_by_role("button", name="Company licensing", exact=True).click()
        page.get_by_role("button", name="Dashboard", exact=True).click()
        nav.wait_for()
        page.get_by_text("FieldHub dashboard", exact=True).first.wait_for()
        print("PASS first administrator login, licensing and return to dashboard")
        # Use a fresh project so a broken empty state cannot hide behind demo data.
        if os.getenv("FIELDHUB_TEST_NAVIGATION"):
            manager = call("login", dict(username="admin", password=password))["token"]
            pid = call("projects", dict(name="Menu check", client="Test", currency="EUR",
                       budget=4000, start_date="2026-01-01", end_date="2026-12-31",
                       status="Active"), manager)["id"]
            page.reload()
            page.locator("#sidebar-project-select").select_option(pid)
            groups = nav.locator(":scope > div")
            seen = set()
            for index in range(groups.count()):
                group = groups.nth(index)
                top = group.locator(":scope > button")
                if not top.count():
                    continue
                if top.get_attribute("aria-expanded") != "true":
                    top.click()
                group.locator("div button").first.wait_for()
                for title in group.locator("div button").all_text_contents():
                    link = group.get_by_text(title, exact=True).last
                    if not link.is_visible():
                        group.locator("details:not([open]) summary").click()
                    link.click()
                    nav.locator('button[aria-current="page"]').get_by_text(title, exact=True).or_(
                        nav.locator('button[aria-current="page"]').filter(has_text=title)
                    ).first.wait_for()
                    page.wait_for_timeout(350)
                    content = page.locator("main").first.inner_text().strip()
                    assert content and "Something went wrong" not in content, title
                    assert title not in seen, title
                    seen.add(title)
            assert len(seen) >= 45, seen
            print("PASS", len(seen), "administrator menu screens")
        browser.close()
        assert not failures, failures


if native and os.environ.get("ERP_CHROME"):
    with tempfile.TemporaryDirectory() as isolated:
        db = isolated + "/first-run.db"
        with server([]):
            check_admin_navigation()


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
        if native:
            work("equipment", {"name": "invalid"}, 422)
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
        marker = secrets.token_hex(6)
        customer = dict(name="Harbour " + marker, email=marker + "@example.invalid")
        partner = work("customers", customer)["id"]
        work(
            "customers",
            dict(customer, email=customer["email"].upper()),
            422 if native else 409,
        )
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
            work("tasks", {"name": "Air balancing", "project": project}, 409)
            views = work("read")["views"]
            assert any(r["id"] == project for r in views["archive_projects"])
            assert [r["name"] for r in views["projects"]] == ["Valletta HVAC"]
            assert work("excel", dict(view="archive_projects"))["file"].startswith("UEs")
            print("PASS project linked once, reference export and duplicate route blocked")
            if os.getenv("FIELDHUB_TEST_OPERATIONS"):
                extra = set(
                    "warehouses lots reorder scrap landed agreements boms centres workorders equipment maintenance repairs fleet services departments jobs applicants journals entries payments creditnotes pos sessions stores websites weborders events campaigns surveys".split()
                )
                assert extra <= views.keys(), sorted(extra - views.keys())
                suffix = secrets.token_hex(4)
                import sqlite3

                with sqlite3.connect(db) as conn:
                    for idx, unit in enumerate(["m", "pc", "unknown"]):
                        conn.execute(
                            "INSERT INTO warehouse_stock(id,owner,sku,material,unit,current_stock) VALUES(?,?,?,?,?,100)",
                            (
                                suffix + str(idx),
                                org,
                                "WH_" + suffix + str(idx),
                                "Pipe " + suffix + str(idx),
                                unit,
                            ),
                        )

                def catalogue(ids, status=200):
                    preview = work("warehouse_catalogue", dict(ids=ids))
                    return work(
                        "warehouse_catalogue",
                        dict(ids=ids, digest=preview["digest"], confirmed=True),
                        status,
                    )

                ids = [suffix + "0"]
                work("warehouse_catalogue", dict(ids=["missing"]), 403)
                work(
                    "warehouse_catalogue",
                    dict(ids=ids, confirmed=True, digest="stale"),
                    409,
                )
                catalogue(ids + [suffix + "2"], 422)
                assert catalogue(ids)["created"] == 1
                assert catalogue(ids)["unchanged"] == 1
                with sqlite3.connect(db) as conn:
                    assert (
                        conn.execute(
                            "SELECT SUM(current_stock) FROM warehouse_stock WHERE owner=?",
                            (org,),
                        ).fetchone()[0]
                        == 300
                    )
                print(
                    "PASS warehouse product links, rollback, replay and unchanged stock"
                )

                def add(action, **data):
                    return work(action, data)["id"]

                dept = add("departments", name="Service " + suffix)
                add("jobs", name="Fitter " + suffix, department=dept)
                work("people", dict(name="Installer " + suffix, department=dept), 409)
                work("timesheets", dict(hours=2.5, project=project), 409)
                call("warehouse/receive", dict(id=ids[0], quantity=10, reference="REC-"+suffix), admin)
                assert next(r for r in work("read")["views"]["inventory"] if r["sku"]=="WH_"+ids[0])["available"] == 110
                asset = add("equipment", name="Tester " + suffix, serial=suffix)
                ticket = add("maintenance", name="Calibrate", equipment=asset)
                add("surveys", name="Handover " + suffix)
                add("centres", name="Assembly " + suffix, code=suffix)
                part, output = [
                    add("products", name=n + suffix, kind="goods", price=10)
                    for n in ("Elbow ", "Kit ")
                ]
                bom = dict(code=suffix, product=output, qty=1)
                work("boms", dict(bom, components=[dict(product=output, qty=1)]), 422)
                recipe = add("boms", **bom, components=[dict(product=part, qty=2)])
                work("manufacturing", dict(product=part, qty=1, bom=recipe), 422)
                order_id = add("manufacturing", product=output, qty=3, bom=recipe)
                refreshed = work("read")["views"]
                assert any(
                    r["id"] == ticket and r["equipment_id"][0] == asset
                    for r in refreshed["maintenance"]
                )
                assert any(
                    r["id"] == order_id and r["state"] == "draft"
                    for r in refreshed["manufacturing"]
                )
                assert work("excel", {"view": "equipment"})["file"].startswith("UEs")
                work("excel", {"view": "res.users"}, 422)
                print(
                    "PASS 29 additional registers, workforce, hours, maintenance, surveys and production drafts"
                )
        product = dict(name="Survey " + marker, kind="service", price=560)
        item = work("products", product)["id"]
        work("products", dict(product, name="  SURVEY   " + marker), 409)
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
        supplier = {"name": "Supplier " + marker}
        vendor = work("vendors", supplier)["id"]
        work("vendors", supplier, 409)
        order = work("orders", dict(partner=vendor, **line))["id"]
        work("orders", dict(partner=str(vendor), **dict(line, qty="2.00")), 409)
        work("orders", dict(partner=vendor, reference="PO-" + marker, **line))
        work(
            "orders",
            dict(partner=vendor, reference="po-" + marker, **dict(line, price=11)),
            409,
        )
        bill = dict(partner=vendor, reference="Bill-" + marker, **line)
        from concurrent.futures import ThreadPoolExecutor

        race = dict(partner=vendor, reference="race-" + marker, **line)

        def submit(_):
            return call("erp/work", {"action": "orders", "data": race}, admin, None)

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = sorted(pool.map(submit, range(2)))
        assert outcomes[0] in (200, 201) and outcomes[1] == 409, outcomes
        print("PASS concurrent order submissions", outcomes)
        work("bills", bill)
        work("bills", dict(bill, price=800), 409)
        work("quotes", dict(partner=partner, lead=lead, **line), 409)
        print(
            "PASS normalized identities and repeated documents, separate references accepted"
        )
        import sqlite3
        call("tasks", dict(project_id=pid, title="Air balancing", trade="HVAC",
                           status="Open", start="2026-12-01", end="2026-12-05", progress=0), admin)
        with sqlite3.connect(db) as conn:
            conn.execute("INSERT INTO workers(id,name,company_id,project_id) VALUES('tech','Installer',?,?)", (org,pid))
            task_id = conn.execute("SELECT id FROM tasks WHERE project_id=? AND title='Air balancing'",(pid,)).fetchone()[0]
            conn.execute("INSERT INTO work_packages(id,project_id,name,code,discipline) VALUES('duct',?,'Duct installation','D-01','HVAC')",(pid,))
            conn.execute("UPDATE tasks SET work_package_id='duct' WHERE id=?",(task_id,))
            conn.execute("INSERT INTO attendance(id,project_id,user_id,worker_id,worker,work_date,punch_in,punch_out) VALUES('punch',?,?,'tech','Previous name','2026-12-01','08:00','13:00')",(pid,user))
        allocation = dict(worker_id="tech",project_id=pid,work_date="2026-12-01",hours=2.5,task_id=task_id)
        call("worker_time_allocations", dict(allocation,work_package_id="wrong"), admin,409)
        call("worker_time_allocations", dict(allocation,attendance_id="punch",work_date="2026-12-03"), admin,422)
        call("worker_time_allocations", allocation, admin)
        assert call("worker_time_allocations?project_id="+pid, None, admin)[0]["hours"] == 2.5
        call("worker_time_allocations", allocation, admin, 409)
        call("worker_time_allocations", dict(allocation,hours=22), admin, 409)
        call("worker_time_allocations", dict(allocation,hours=25), admin, 422)
        if native:
            call("worker_time_allocations", allocation, other_token, 403)
            assert not call("worker_time_allocations", None, other_token)
            call("worker_time_allocations/options?project_id="+pid,None,other_token,403)
        counts = work("summary")["counts"]
        assert counts["customers"] >= 1 and counts["quotes"] >= 1
        assert counts["tasks"] == counts["people"] == 1
        assert work("excel", dict(view="inventory"))["file"].startswith("UEs")
        if native:
            assert call("erp/work", {"action":"summary"},other_token)["counts"]["tasks"] == 0
            assert not call("erp/work", {"action":"read"},other_token)["views"]["people"]
        views = work("read")["views"]
        assert views["tasks"][0]["name"] == "Air balancing"
        assert views["packages"][0]["tasks"] == 1
        assert views["attendance"][0]["worker"] == "Installer"
        assert views["timesheets"][0]["punch_in"] == "08:00"
        assert views["tasks"][0]["work_package"] == views["timesheets"][0]["work_package"] == "Duct installation"
        assert views["timesheets"][0]["name"] == "Installer" and views["timesheets"][0]["hours"] == 2.5
        print("PASS shared project, worker, hours, Excel and dashboard")
        assert any(
            r["id"] == invoice and r["state"] == "draft" and r["amount_total"] == 1321.6
            for r in views["invoices"]
        )
        assert any(r["id"] == order and r["state"] == "draft" for r in views["orders"])
        if not native and os.getenv("FIELDHUB_TEST_OPERATIONS"):
            for register, oid in [("orders", order), ("manufacturing", order_id)]:
                target = dict(register=register, id=oid)
                review = work("review_order", target)
                assert review["summary"] and len(review["digest"]) == 64
                work("approve_order", target, 403)
                work("approve_order", dict(target, confirmed=True, digest="stale"), 422)
                approved = dict(target, confirmed=True, digest=review["digest"])
                assert work("approve_order", approved)["state"] in (
                    "purchase",
                    "confirmed",
                )
                work("approve_order", approved, 422)
            print(
                "PASS purchase and manufacturing confirmation, stale and duplicate rejection"
            )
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

                page.get_by_role("button", name="Project tasks").click()
                assert page.get_by_label("ERP module").input_value() == "tasks"
                page.get_by_text("Air balancing", exact=True).first.wait_for()
                page.locator(".fh-erp header").get_by_role("button", name="Dashboard").click()
                page.get_by_role("button", name="Warehouse items").wait_for()
                print("PASS one login, dashboard to live tasks and back")
                page.locator("#sidebar-project-select").select_option(pid)
                page.get_by_text("Commercial", exact=True).first.click()
                page.get_by_text("Material Orders",exact=True).first.click()
                page.get_by_role("button", name="Request material", exact=True).click()
                page.get_by_placeholder("Chilled Water Air Handling Unit").fill("Isolation valve")
                page.get_by_placeholder("Full technical specification",exact=False).fill("DN25 PN16")
                page.get_by_role("button", name="Submit Material Request").click()
                page.get_by_role("button", name="Review order",exact=True).click()
                page.get_by_label("Order supplier").fill("Malta Mechanical")
                page.get_by_label("Net order value").fill("75.35")
                page.get_by_role("button", name="Approve and issue order").click()
                page.get_by_text("Approved and issued PO-",exact=False).first.wait_for()
                issued=work("read")["views"]["projectOrders"]
                assert len(issued)==1 and issued[0]["amount"]==75.35
                assert issued[0]["vendor"]=="Malta Mechanical"
                print("PASS single reviewed request to purchase order and shared register")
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
                menu = page.get_by_label("ERP module")
                menu.select_option("timesheets")
                page.get_by_role("button", name="New time entry").click()
                dialog = page.locator("dialog[open]")
                dialog.locator("select[name=worker_id]").select_option("tech")
                dialog.locator("select[name=task_id]").select_option(task_id)
                dialog.locator("input[name=work_date]").fill("2026-12-02")
                dialog.locator("input[name=hours]").fill("3.25")
                dialog.get_by_role("button", name="Save", exact=True).click()
                dialog.wait_for(state="hidden")
                page.locator(".fh-erp td").filter(has_text="3.25").first.wait_for()
                saved=work("read")["views"]["timesheets"][0]
                assert saved["hours"] == 3.25 and saved["work_package"]=="Duct installation"
                assert saved["task"]=="Air balancing"
                print("PASS one workforce time entry through FieldHub")
                if native:
                    menu.select_option("postings")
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
                    if os.getenv("FIELDHUB_TEST_OPERATIONS"):
                        menu = page.get_by_label("ERP module")
                        menu.select_option("products")
                        page.get_by_text(
                            "Import warehouse products", exact=True
                        ).click()
                        dialog = page.locator("dialog[open]")
                        dialog.get_by_label("Find warehouse product").fill(
                            "WH_" + suffix + "1"
                        )
                        dialog.locator("input[type=checkbox]").check()
                        dialog.get_by_text("Review selection (1)").click()
                        dialog.get_by_text("Confirm import (1)").click()
                        page.get_by_text(
                            "WH_" + suffix + "1", exact=True
                        ).first.wait_for()
                        print("PASS browser warehouse catalogue")
                        for key in sorted(extra):
                            menu.select_option(key)
                            assert menu.input_value() == key
                        menu.select_option("equipment")
                        page.get_by_text("New equipment", exact=True).first.click()
                        form = page.locator("dialog[open]")
                        machine = "Pump " + suffix
                        form.locator("input[name=name]").fill(machine)
                        form.get_by_text("Save", exact=True).click()
                        page.get_by_text(machine, exact=True).first.wait_for()
                        menu.select_option("maintenance")
                        page.get_by_text(
                            "New maintenance request", exact=True
                        ).first.click()
                        form.locator("input[name=name]").fill("Service " + machine)
                        form.locator("select[name=equipment]").select_option(
                            label=machine
                        )
                        form.get_by_text("Save", exact=True).click()
                        page.get_by_text(
                            "Service " + machine, exact=True
                        ).first.wait_for()
                        menu.select_option("boms")
                        page.get_by_text(
                            "New bill of materials", exact=True
                        ).first.click()
                        form.locator("input[name=code]").fill("KIT-" + suffix)
                        form.locator("select[name=product]").select_option(str(output))
                        form.locator("input[name=qty]").fill("2")
                        form.get_by_text("Add component").click()
                        form.get_by_text("Remove component").last.click()
                        form.locator("select[name=component0]").select_option(str(part))
                        form.locator("input[name=quantity0]").fill("4")
                        form.get_by_text("Save", exact=True).click()
                        page.get_by_text("KIT-" + suffix, exact=True).first.wait_for()
                        print("PASS browser registers, equipment, maintenance and BOM")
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
                if native:
                    page.set_viewport_size({"width": 1450, "height": 920})
                    page.get_by_text("Settings", exact=True).first.click()
                    page.get_by_text("Users", exact=True).first.click()
                    page.get_by_role("button", name="Create user").first.click()
                    form = page.locator("form").filter(has=page.get_by_label("Account role"))
                    form.locator("input").first.fill("Test Supervisor")
                    form.locator("input[type=email]").fill("lead@example.test")
                    form.get_by_placeholder("Auto from email").fill("test_lead")
                    form.locator("input[type=password]").fill(password)
                    roles = form.get_by_label("Account role")
                    assert set(roles.locator("option").evaluate_all("opts => opts.map(o => o.value)")) == {
                        "SiteSupervisor", "SiteEngineer", "Worker", "CommercialManager",
                        "ProjectManager", "QAQC", "SafetyOfficer", "Subcontractor", "Client", "Consultant"
                    }
                    roles.select_option("SiteSupervisor")
                    form.get_by_label("Project scope").select_option(pid)
                    with page.expect_response("**/api/admin/assign-hierarchy") as submission:
                        form.locator("button[type=submit]").click()
                    assert submission.value.status == 201
                    page.get_by_text("@test_lead", exact=True).wait_for()
                    phone = browser.new_page(viewport={"width": 390, "height": 840})
                    phone.set_default_timeout(6000)
                    phone.goto(base)
                    phone.locator("#mep-login-username").fill("test_lead")
                    phone.locator("#mep-login-password").fill(password)
                    phone.locator("#mep-login-password").press("Enter")
                    phone.get_by_role("heading", name="Change your password").wait_for()
                    phone.locator("input[autocomplete=current-password]").fill(password)
                    personal = secrets.token_hex(18)
                    phone.locator("input[autocomplete=new-password]").fill(personal)
                    with phone.expect_response("**/api/me/password") as changed:
                        phone.get_by_role("button", name="Change password").click()
                    assert changed.value.ok
                    phone.locator("input[autocomplete=new-password]").wait_for(state="detached")
                    signed = call("login", dict(username="lead@example.test", password=personal))
                    assert signed["role"] == "SiteSupervisor" and not signed["must_change_password"]
                    row = page.get_by_role("row").filter(has_text="@test_lead")
                    row.get_by_role("button", name="Reset password").click()
                    dialog = page.get_by_role("dialog", name="Reset password")
                    dialog.get_by_label("Temporary password").fill(password)
                    dialog.get_by_role("button", name="Reset password").click()
                    row.get_by_text("Password change due").wait_for()
                    call("me", None, signed["token"], 401)
                    row.get_by_role("button", name="Suspend").click()
                    row.get_by_role("button", name="Activate").click()
                    row.get_by_role("button", name="Suspend").wait_for()
                    assert call("login", dict(username="test_lead", password=password))["must_change_password"]
                    print("PASS supervisor creation, mobile activation, email login, password reset and suspension")
                browser.close()

    with server([binding]) as fresh:
        call("erp/work", {"action": "orders", "data": race}, fresh, 409)
        print("PASS duplicate prevention after server restart")
