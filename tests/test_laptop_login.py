import unittest
from io import BytesIO
from unittest.mock import Mock
from laptop_login import LocalOnly, verify

ENV = dict(PGDATABASE="preview", ORBIT_ADMIN_LOGIN="admin",
           ORBIT_ADMIN_PASSWORD="fixture", ORBIT_COMPANY="A & B")
HEALTH = b'{"status":"pass","db_server_status":true}'
LOGIN = b'{"result":{"uid":2}}'
HOME = b'<p>A &amp; B</p><h1>Project overview</h1>'


class LoginTest(unittest.TestCase):
    def run_check(self, health=HEALTH, login=LOGIN, home=HOME, logout=b'{"result":true}'):
        self.browser = Mock()
        self.browser.open.side_effect = map(BytesIO, [health, login, home, logout])
        verify(ENV, self.browser)

    def test_company(self):
        self.run_check()
        self.assertTrue(self.browser.open.call_args.args[0].full_url.endswith("/session/destroy"))

    def test_database(self):
        with self.assertRaisesRegex(RuntimeError, "Database"):
            self.run_check(health=b'{"status":"fail"}')
        self.assertEqual(self.browser.open.call_count, 1)

    def test_bad_login(self):
        for response in (b'{"error":1}', b'{"result":{"uid":true}}', b'{"result":{"uid":0}}'):
            with self.assertRaisesRegex(RuntimeError, "login"):
                self.run_check(login=response)

    def test_wrong_workspace_logs_out(self):
        for page in (b"Sign in", HOME.replace(b"B", b"C")):
            with self.assertRaisesRegex(RuntimeError, "workspace"):
                self.run_check(home=page)
            self.assertEqual(self.browser.open.call_count, 4)

    def test_redirect(self):
        with self.assertRaisesRegex(RuntimeError, "redirect"):
            LocalOnly().redirect_request(None, None, 307, "", {}, "https://example.invalid")

    def test_logout_error(self):
        with self.assertRaisesRegex(RuntimeError, "cleanup"):
            self.run_check(logout=b'{"error":1}')


if __name__ == "__main__":
    unittest.main()
