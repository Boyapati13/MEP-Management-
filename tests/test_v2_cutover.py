"""Offline cutover guardrails. No service or credentials required."""

import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "cutover", Path(__file__).parents[1] / "scripts/migrate_sqlite_to_odoo.py"
)
cutover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutover)


class TestCutover(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = Path(folder.name) / "mep_pm.db"
        db = sqlite3.connect(self.db)
        db.executescript(
            "create table projects(id integer, name text);insert into projects values (1,'Lab');"
        )
        db.close()

    def blocked(self, reason):
        original = self.db.read_bytes()
        with self.assertRaisesRegex((ValueError, FileExistsError), reason):
            cutover.upgrade(self.db)
        self.assertEqual(original, self.db.read_bytes())

    def test_unmapped_business_rows(self):
        db = sqlite3.connect(self.db)
        db.executescript(
            "create table payments(id integer); insert into payments values (1);"
        )
        db.close()
        self.blocked("Unmapped populated table")

    def test_unmapped_column(self):
        db = sqlite3.connect(self.db)
        db.executescript(
            "alter table projects add column amount integer;update projects set amount=20;"
        )
        db.close()
        self.blocked("Unmapped populated column")

    def test_open_wal(self):
        Path(str(self.db) + "-wal").touch()
        self.blocked("checkpointed")

    def test_existing_backup(self):
        previous = Path(str(self.db) + ".migrated.bak")
        previous.write_bytes(b"keep")
        self.blocked("already exists")
        self.assertEqual(previous.read_bytes(), b"keep")


if __name__ == "__main__":
    unittest.main()
