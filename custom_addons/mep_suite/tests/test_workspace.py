import secrets
from odoo import Command
from odoo.tests import HttpCase, tagged
from odoo.addons.mep_core.models.migration import ROLES


@tagged("post_install", "-at_install")
class TestWorkspace(HttpCase):
    def test_workspace_role_matrix(self):
        for role in ROLES:
            login = "workspace_" + role
            password = secrets.token_urlsafe(24)
            self.env["res.users"].with_context(no_reset_password=True).create(
                {
                    "name": role,
                    "login": login,
                    "password": password,
                    "groups_id": [
                        Command.set([self.env.ref("mep_core.group_" + role).id])
                    ],
                }
            )
            self.authenticate(login, password)
            result = self.url_open("/fieldhub")
            self.assertEqual(result.status_code, 200, role)
            session = self.url_open("/fieldhub/api/workspace")
            if role in ("Client", "Subcontractor", "Consultant"):
                self.assertEqual(session.status_code, 403, role)
                self.assertIn("/my/fieldhub", result.url, role)
                self.assertNotIn("Payroll batches", result.text)
            else:
                self.assertEqual(session.status_code, 200, role)
                self.assertIn("no-store", session.headers.get("Cache-Control", ""))
                workspace = session.json()
                self.assertIn(role, workspace["roles"])
                self.assertIn("documents", workspace["registers"])
                if role != "Admin":
                    self.assertNotIn("payroll", workspace["registers"], role)
                for key in workspace["registers"]:
                    response = self.url_open("/fieldhub/api/register/" + key)
                    self.assertEqual(response.status_code, 200, (role, key))
                    self.assertIn("rows", response.json())
                self.assertIn("Project overview", result.text, role)
                self.assertIn("no-store", result.headers.get("Cache-Control", ""))
                self.assertIn("Documents", result.text, role)
                if role not in ("Admin", "Worker"):
                    self.assertNotIn("Payroll batches", result.text, role)

    def test_project_documents_preview_and_save(self):
        import json
        import uuid

        password = secrets.token_urlsafe(24)
        user = self.env["res.users"].with_context(no_reset_password=True).create({
            "name": "Upload reviewer", "login": "upload_reviewer",
            "password": password,
            "groups_id": [Command.set([self.env.ref("mep_core.group_Admin").id])],
        })
        self.authenticate(user.login, password)
        csrf = self.url_open("/fieldhub/api/workspace").json()["csrf"]
        files = [
            ("contract", ("agreement.txt", b"Project: Workshop extension")),
            ("contract", ("programme.txt", b"Task | Start | Finish\nInstall duct | 2032-04-04 | 2032-04-06")),
        ]
        preview = self.url_open("/fieldhub/api/contract", data={"csrf_token": csrf}, files=files)
        self.assertEqual(preview.status_code, 200)
        values = preview.json()
        self.assertEqual(values["name"], "Workshop extension")
        self.assertEqual(len(values["tables"]["tasks"]), 1)
        payload = {
            "csrf_token": csrf, "submission": str(uuid.uuid4()), "name": values["name"],
            "tables": json.dumps({"tasks": values["tables"]["tasks"], "boq": []}),
        }
        created = self.url_open("/fieldhub/api/create/projects", data=payload, files=files)
        self.assertEqual(created.status_code, 200)
        project = created.json()["id"]
        attachments = self.env["ir.attachment"].search([
            ("res_model", "=", "project.project"), ("res_id", "=", project),
        ])
        self.assertEqual({a.name: a.raw for a in attachments}, dict(pair for _, pair in files))
        self.assertFalse(any(attachments.mapped("public")))
        tasks = self.env["project.task"].search([("project_id", "=", project)])
        self.assertEqual(tasks.mapped("name"), ["Install duct"])
