"""只验证设计 SQL 的不变量，不模拟签名验证或声称覆盖真实 D1 并发。"""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sqlite3
import unittest


ROOT = Path(__file__).resolve().parent
START = datetime(2026, 10, 22, 8, tzinfo=timezone.utc)


def timestamp(days=0, seconds=0):
    value = START + timedelta(days=days, seconds=seconds)
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def transactions():
    sections = re.split(r"^-- name: (\w+)\s*$", (ROOT / "transactions.sql").read_text(), flags=re.M)
    result = {}
    for name, body in zip(sections[1::2], sections[2::2]):
        statements, pending = [], ""
        for line in body.splitlines(keepends=True):
            pending += line
            if sqlite3.complete_statement(pending):
                statements.append(pending)
                pending = ""
        assert not pending.strip(), f"未完成的 SQL: {name}"
        result[name] = statements
    assert set(result) == {"consume_login", "claim_username"}
    assert all(len(statements) == 3 for statements in result.values())
    return result


SQL = transactions()


class SchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:", isolation_level=None)
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript((ROOT / "schema.sql").read_text())
        self.addCleanup(self.db.close)

    def user(self, name="u1", address=None):
        address = address or "0x" + format(int(name[1:]), "040x")
        self.db.execute(
            "INSERT INTO users (user_id,wallet_address,created_at,updated_at) VALUES (?,?,?,?)",
            (name, address, timestamp(), timestamp()),
        )

    def batch(self, name, **params):
        self.db.execute("BEGIN")
        try:
            changes = [self.db.execute(sql, params).rowcount for sql in SQL[name]]
            self.db.execute("COMMIT")
            return changes
        except Exception:
            self.db.execute("ROLLBACK")
            raise

    def challenge(self, name="c1", address="0x" + "1" * 40):
        self.db.execute(
            "INSERT INTO login_challenges VALUES (?,?,?,?,?)",
            (name, address, "仅用于 SQL 测试的消息占位", timestamp(), timestamp(seconds=300)),
        )

    def login(self, challenge="c1", user="u1", token="a" * 64, seconds=1):
        return self.batch(
            "consume_login", challenge_id=challenge, new_user_id=user, token_hash=token,
            now=timestamp(seconds=seconds), session_expires_at=timestamp(days=30, seconds=seconds),
        )

    def claim(self, user="u1", target="alice", days=0, seconds=0):
        return self.batch(
            "claim_username", user_id=user, target=target, now=timestamp(days, seconds),
            cooldown_cutoff=timestamp(days - 14, seconds), new_hold_until=timestamp(days + 30, seconds),
        )

    def current(self, user="u1"):
        return self.db.execute(
            "SELECT username FROM username_registry WHERE user_id=? AND held_until IS NULL", (user,),
        ).fetchone()

    def test_schema_integrity(self):
        migration = ROOT.parents[2] / "apps/server/migrations/users/0001_user_foundation.sql"
        ddl = lambda path: re.sub(r"^--.*$", "", path.read_text(), flags=re.M).strip()
        self.assertEqual(ddl(ROOT / "schema.sql"), ddl(migration))
        self.user()
        with self.assertRaises(sqlite3.IntegrityError):
            self.user("u2", "0x" + format(1, "040x"))
        with self.assertRaises(sqlite3.IntegrityError):
            self.user("u2", "0x" + "A" * 40)
        for invalid in ("ab", "Alice", "a_b", "名字", "a" * 21):
            with self.assertRaises(sqlite3.IntegrityError):
                self.claim(target=invalid)
        self.claim()
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO username_registry VALUES ('second','u1',?,NULL)", (timestamp(),))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("DELETE FROM users WHERE user_id='u1'")

    def test_login_single_use_and_same_address(self):
        self.challenge()
        self.assertEqual(self.login(), [1, 1, 1])
        self.assertEqual(self.login(user="u2", token="b" * 64), [0, 0, 0])
        self.challenge("c2")
        self.assertEqual(self.login("c2", "u2", "b" * 64), [0, 1, 1])
        self.assertEqual(self.db.execute("SELECT count(*) FROM users").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT DISTINCT user_id FROM user_sessions").fetchall(), [("u1",)])

    def test_expiry_is_exclusive(self):
        self.challenge()
        self.assertEqual(self.login(seconds=300), [0, 0, 0])
        self.assertEqual(self.db.execute("SELECT count(*) FROM users").fetchone()[0], 0)

    def test_session_failure_rolls_back_user_and_challenge(self):
        self.challenge()
        self.login()
        self.challenge("c2", "0x" + "2" * 40)
        with self.assertRaises(sqlite3.IntegrityError):
            self.login("c2", "u2")
        self.assertIsNone(self.db.execute("SELECT user_id FROM users WHERE user_id='u2'").fetchone())
        self.assertIsNotNone(self.db.execute("SELECT challenge_id FROM login_challenges WHERE challenge_id='c2'").fetchone())

    def test_revoke_and_expire_session(self):
        self.challenge()
        self.login()
        self.assertEqual(self.db.execute("SELECT count(*) FROM user_sessions WHERE expires_at > ?", (timestamp(30, 1),)).fetchone()[0], 0)
        self.db.execute("DELETE FROM user_sessions WHERE user_id='u1'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM user_sessions").fetchone()[0], 0)
        self.assertEqual(self.db.execute("SELECT count(*) FROM users").fetchone()[0], 1)

    def test_same_name_and_cooldown_boundary(self):
        self.user()
        self.assertEqual(self.claim(), [0, 0, 1])
        self.assertEqual(self.claim(days=1), [0, 0, 0])
        self.assertEqual(self.claim(target="alice2", days=14, seconds=-1), [0, 0, 0])
        self.assertEqual(self.claim(target="alice2", days=14), [0, 1, 1])
        self.assertEqual(self.current(), ("alice2",))
        self.assertEqual(self.db.execute("SELECT held_until FROM username_registry WHERE username='alice'").fetchone()[0], timestamp(44))
        self.assertEqual(self.claim(target="alice3", days=14), [0, 0, 0])

    def test_name_conflict_rolls_back_old_name(self):
        self.user()
        self.user("u2")
        self.claim()
        self.claim("u2", "bob")
        with self.assertRaises(sqlite3.IntegrityError):
            self.claim(target="bob", days=14)
        self.assertEqual(self.current(), ("alice",))
        self.assertEqual(self.db.execute("SELECT acquired_at FROM username_registry WHERE username='alice'").fetchone()[0], timestamp())

    def test_hold_exact_expiry_and_competition(self):
        self.user()
        self.user("u2")
        self.user("u3")
        self.claim()
        self.claim(target="alice2", days=14)
        with self.assertRaises(sqlite3.IntegrityError):
            self.claim("u2", "alice", days=44, seconds=-1)
        self.assertEqual(self.claim("u2", "alice", days=44), [1, 0, 1])
        with self.assertRaises(sqlite3.IntegrityError):
            self.claim("u3", "alice", days=44)
        self.assertEqual(self.current("u2"), ("alice",))

    def test_owner_reclaim_respects_cooldown(self):
        self.user()
        self.claim()
        self.claim(target="alice2", days=14)
        self.assertEqual(self.claim(days=28, seconds=-1), [0, 0, 0])
        self.assertEqual(self.claim(days=28), [1, 1, 1])
        self.assertEqual(self.current(), ("alice",))


if __name__ == "__main__":
    unittest.main(verbosity=2)
