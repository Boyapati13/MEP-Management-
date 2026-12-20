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
