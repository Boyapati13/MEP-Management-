import json
from pathlib import Path
from odoo import http, fields
from odoo.addons.mep_workforce.models.records import STAGES
from odoo.http import request
from odoo.exceptions import AccessDenied, AccessError, UserError

ROLES = json.loads(Path(__file__).with_name("roles.json").read_text())
REGISTERS = {
    "documents": (
        "mep.document",
        "documents",
        "name category revision date_added visibility attachment_name",
    ),
    "change_orders": (
        "mep.change.order",
        "change_orders",
        "number title:name cost_impact status:state visibility",
    ),
    "dailylogs": ("mep.dailylog", "dailylogs", "name weather crew notes date"),
    "punchlist": ("mep.snag", "punchlist", "item:name location priority status:stage"),
    "rfis": ("mep.rfi", "rfis", "subject:name due_date status:stage"),
    "submittals": ("mep.submittal", "submittals", "item:name due_date status:stage"),
    "ncrs": ("mep.ncr", "ncrs", "name location due_date status:stage"),
    "safety_incidents": (
        "mep.incident",
        "safety_incidents",
        "name location date status:stage",
    ),
    "risks": ("mep.risk", "risks", "name priority due_date status:stage"),
    "commissioning": (
        "mep.commissioning",
        "commissioning",
        "name location ready status:stage",
    ),
    "handover": ("mep.handover", "handover", "name due_date status:stage"),
    "sites": ("mep.site", "sites", "name latitude longitude radius"),
    "site_instructions": (
        "mep.instruction",
        "site_instructions",
        "title:name status:state description:notes site_id assigned_worker_id due_date priority evidence",
    ),
    "boq": (
        "mep.boq.item",
        "budget",
        "item_number description:name unit tender_quantity tender_rate tender_amount revised_quantity installed_quantity claimed_quantity certified_quantity",
    ),
    "tasks": ("project.task", "tasks", "title:name end:date_deadline"),
    "projects": (
        "project.project",
        "projects",
        "name client:mep_client status:mep_status start_date:date_start end_date:date",
    ),
}


def reply(data, status=200):
    return request.make_json_response(
        data, status=status, headers=[("Cache-Control", "no-store")]
    )


def profile():
    user = request.env.user
    roles = [role for role in ROLES if user.has_group("mep_core.group_" + role)]
    if len(roles) != 1 or user.id == 1:
        raise AccessError("Assign exactly one FieldHub role.")
    role = roles[0]
    return dict(
        id=str(user.id),
        user_id=str(user.id),
        name=user.name,
        username=user.login,
        role=role,
        email=user.email or "",
        permissions=ROLES[role],
        must_change_password=False,
    )


class Bridge(http.Controller):
    @http.route(
        ["/api/login", "/api/auth/login"],
        type="http",
        auth="public",
        methods=["POST"],
        csrf=False,
        save_session=False,
    )
    def login(self, **kw):
        if request.httprequest.mimetype != "application/json":
            return reply({"error": "JSON required"}, 415)
        try:
            body = request.get_json_data()
            if not isinstance(body, dict) or not all(
                isinstance(body.get(k), str) and body[k]
                for k in ("username", "password")
            ):
                return reply({"error": "Credentials required"}, 400)
            request.session.authenticate(
                request.db,
                {
                    "login": body["username"].strip(),
                    "password": body["password"],
                    "type": "password",
                },
            )
            if not request.session.uid:
                return reply({"error": "Complete MFA in the browser"}, 403)
            user = profile()
            token = request.env["mep.mobile.session"]._issue(request.env.user)
            return reply(dict(user, user=user, token=token))
        except (AccessDenied, AccessError):
            return reply({"error": "Sign-in denied"}, 401)

    @http.route(
        [
            "/api/<string:resource>",
            "/api/<string:resource>/<string:item>",
            "/api/<string:resource>/<int:record_id>/<string:operation>",
        ],
        type="http",
        auth="public",
        methods=["GET", "POST", "PUT", "DELETE"],
        csrf=False,
        save_session=False,
    )
    def dispatch(self, resource, item=None, record_id=None, operation=None, **kw):
        header = request.httprequest.headers.get("Authorization", "")
        if not header.startswith("Bearer "):
            return reply({"error": "Sign in required"}, 401)
        try:
            session = request.env["mep.mobile.session"]._resolve(header[7:])
            request.update_env(user=session.user_id.id, su=False, context={})
            user = profile()
            method = request.httprequest.method
            if (resource, item) in (
                ("logout", None),
                ("auth", "logout"),
            ) and method == "POST":
                session.unlink()
                return reply({"ok": True})
            if resource == "me" and not item and method == "GET":
                return reply(user)
            body = (
                request.get_json_data()
                if method in ("POST", "PUT") and request.httprequest.content_length
                else {}
            )
            if not isinstance(body, dict):
                return reply({"error": "Object required"}, 400)
            with request.env.cr.savepoint():
                if record_id is not None or operation:
                    if method != "POST" or not record_id:
                        return reply({"error": "Unsupported operation"}, 405)
                    return self._advance(resource, record_id, operation, body)
                if resource == "me" and item == "password" and method == "PUT":
                    if len(body["new_password"].strip()) < 12:
                        raise ValueError()
                    request.env.user.change_password(
                        body["current_password"], body["new_password"]
                    )
                    return reply({"ok": True})
                if resource == "attendance" and method == "GET" and not item:
                    worker = request.env.user.employee_id
                    if not worker:
                        return reply([])
                    domain = [
                        ("employee_id", "=", worker.id),
                        ("mep_site_id", "!=", False),
                    ]
                    project = request.httprequest.args.get("project_id")
                    if project:
                        domain.append(("mep_site_id.project_id", "=", int(project)))
                    rows = request.env["hr.attendance"].sudo().search(domain, limit=500)
                    return reply(
                        [
                            dict(
                                id=str(r.id),
                                worker_id=str(worker.id),
                                site_id=str(r.mep_site_id.id),
                                project_id=str(r.mep_site_id.project_id.id),
                                punch_in=r.check_in,
                                punch_out=r.check_out,
                                worked_hours=r.worked_hours,
                            )
                            for r in rows
                        ]
                    )
                if (
                    resource == "attendance"
                    and method == "POST"
                    and item in ("gps-punch-in", "gps-punch-out")
                ):
                    return self._punch(item, body)
                if resource not in REGISTERS:
                    return reply({"error": "Unsupported resource"}, 404)
                return self._records(user, resource, item, method, body)
        except AccessDenied:
            return reply({"error": "Session or credentials invalid"}, 401)
        except AccessError:
            return reply({"error": "Access denied"}, 403)
        except (ValueError, KeyError, TypeError, UserError):
            return reply({"error": "Review the supplied fields and record state"}, 422)

    def _records(self, user, resource, item, method, body):
        model, permission, columns = REGISTERS[resource]
        allowed = user["permissions"]
        if permission not in allowed["view"] and resource != "projects":
            raise AccessError("Denied")
        mapping = {key.split(":")[0]: key.split(":")[-1] for key in columns.split()}
        records = request.env[model]
        project = request.httprequest.args.get("project_id")
        domain = [("id", "=", int(item))] if item else []
        if resource != "projects" and project:
            domain.append(("project_id", "=", int(project)))
        if resource in ("tasks", "projects") and user["role"] != "Admin":
            domain.append(
                (
                    ("project_id." if resource == "tasks" else "") + "mep_members",
                    "in",
                    [request.env.uid],
                )
            )
        if resource == "projects" and method == "GET" and user["role"] != "Admin":
            # Portal users have no native project ACL. Return only these membership-bound summary fields.
            domain.append(("company_id", "in", request.env.companies.ids))
            records = records.sudo()

        def serialize(row):
            data = {k: row[v] for k, v in mapping.items()}
            for k, field in mapping.items():
                if row._fields[field].type == "many2one":
                    data[k] = str(row[field].id) if row[field] else None
            if resource == "site_instructions":
                data["status"] = row.state.replace("_", " ").title()
            data["id"] = str(row.id)
            if resource != "projects":
                data["project_id"] = str(row.project_id.id)
            return data

        if method == "GET":
            rows = records.search(
                domain,
                order="id",
                limit=500,
                offset=max(0, int(request.httprequest.args.get("offset", 0))),
            )
            if item:
                return (
                    reply(serialize(rows[0]))
                    if rows
                    else reply({"error": "Not found"}, 404)
                )
            return reply([serialize(r) for r in rows])
        if permission not in allowed["edit"] or request.env.user.share:
            raise AccessError("Denied")
        vals = {
            field: body[k]
            for k, field in mapping.items()
            if k in body and field not in ("visibility", "state")
        }
        for field in ("assigned_worker_id", "site_id"):
            if field in vals and vals[field]:
                vals[field] = int(vals[field])
        if method == "POST" and not item:
            if resource != "projects":
                vals["project_id"] = int(body["project_id"])
                if not request.env["project.project"].search_count(
                    [("id", "=", vals["project_id"])]
                ):
                    raise AccessError("Denied")
            else:
                vals["company_id"] = request.env.company.id
            if resource == "dailylogs":
                vals.setdefault("name", "Daily log")
            return reply(serialize(records.create(vals)), 201)
        if item and method in ("PUT", "DELETE"):
            row = records.search(domain, limit=1)
            if not row:
                return reply({"error": "Not found"}, 404)
            if method == "DELETE":
                if not allowed["delete"]:
                    raise AccessError("Denied")
                row.unlink()
                return reply({"ok": True})
            row.write(vals)
            return reply(serialize(row))
        return reply({"error": "Unsupported operation"}, 405)

    def _advance(self, resource, record_id, operation, body):
        if resource not in ("site_instructions", "documents", "change_orders"):
            return reply({"error": "Unknown resource"}, 404)
        row = request.env[REGISTERS[resource][0]].search(
            [("id", "=", record_id)], limit=1
        )
        if not row:
            return reply({"error": "Not found"}, 404)
        row.check_access("write")
        if resource == "site_instructions":
            actions = ("assign", "acknowledge", "start", "evidence", "verify", "close")
            if (
                operation not in actions
                or row.state != STAGES[actions.index(operation)]
            ):
                return reply({"error": "Refresh the instruction stage"}, 409)
            if operation == "assign":
                row.assigned_worker_id = int(body["assigned_worker_id"])
            if operation == "evidence":
                row.evidence = body["comment"]
            if operation == "verify" and body.get("action") == "In Progress":
                row.action_return()
            elif operation == "verify" and body.get("action") != "Verified":
                raise ValueError()
            else:
                row.action_next()
            return reply(
                dict(id=str(row.id), status=row.state.replace("_", " ").title())
            )
        if operation in ("publish", "withdraw"):
            if operation == "publish":
                row.action_publish()
            else:
                row.action_withdraw()
            return reply(dict(id=str(row.id), visibility=row.visibility))
        if resource == "change_orders" and operation == "transition":
            if body.get("from") != row.state:
                return reply({"error": "Refresh the variation stage"}, 409)
            row.action_next()
            return reply(dict(id=str(row.id), status=row.state))
        return reply({"error": "Unknown action"}, 404)

    def _punch(self, route, body):
        employee = request.env.user.employee_id
        if not employee:
            raise AccessError("No employee")
        if route == "gps-punch-out":
            opened = (
                request.env["hr.attendance"]
                .sudo()
                .search(
                    [
                        ("employee_id", "=", employee.id),
                        ("check_out", "=", False),
                        ("mep_site_id", "!=", False),
                    ],
                    limit=1,
                )
            )
            if not opened:
                raise ValueError()
            site = request.env["mep.site"].search(
                [("id", "=", opened.mep_site_id.id)], limit=1
            )
        else:
            site = request.env["mep.site"].search(
                [
                    ("id", "=", int(body["site_id"])),
                    ("project_id", "=", int(body["project_id"])),
                ],
                limit=1,
            )
        if not employee or not site or employee.id not in site.sudo().employee_ids.ids:
            raise AccessError("No site assignment")
        lat, lon = float(body["lat"]), float(body["lng"])
        if (
            not 0 < float(body["accuracy"]) <= 100
            or site._distance(lat, lon) > site.radius
        ):
            raise ValueError()
        # The mobile principal may only clock its own assigned employee at server time.
        attendance = request.env["hr.attendance"].sudo()
        if route == "gps-punch-in":
            row = attendance.create(
                dict(
                    employee_id=employee.id,
                    check_in=fields.Datetime.now(),
                    mep_site_id=site.id,
                    mep_latitude=lat,
                    mep_longitude=lon,
                )
            )
        else:
            row = attendance.search(
                [
                    ("employee_id", "=", employee.id),
                    ("check_out", "=", False),
                    ("mep_site_id", "=", site.id),
                ],
                limit=1,
            )
            if not row:
                raise ValueError()
            row.write(
                dict(
                    check_out=fields.Datetime.now(),
                    mep_out_latitude=lat,
                    mep_out_longitude=lon,
                )
            )
        return reply(
            dict(id=str(row.id), punch_in=row.check_in, punch_out=row.check_out)
        )
