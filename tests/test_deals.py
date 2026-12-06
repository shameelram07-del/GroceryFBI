"""The real-deal check, using made-up price history in a throwaway database."""

import os
import tempfile

os.environ["GROCERYFBI_DATA"] = tempfile.mkdtemp()

from app import db, deals  # noqa: E402

db.DB_PATH = os.path.join(os.environ["GROCERYFBI_DATA"], "t.db")
db.init()


def seed(prices):
    from datetime import date, timedelta
    d0 = date.today() - timedelta(days=7 * (len(prices) - 1))
    with db.connect() as con:
        con.execute("DELETE FROM price_history")
        for i, p in enumerate(prices):
            con.execute("INSERT INTO price_history VALUES ('s1', 1, ?, ?)", ((d0 + timedelta(days=7 * i)).isoformat(), p))


def test_not_enough_history():
    seed([5.0])
    assert deals.verdict("s1", 1, 4.0) is None


def test_lowest_in_weeks():
    seed([30, 30, 30, 29, 30, 30, 30, 22])
    v = deals.verdict("s1", 1, 22)
    assert v["kind"] == "low" and "weeks" in v["label"]


def test_fake_special_is_normal(monkeypatch):
    monkeypatch.setattr(db, "history", lambda s, u, days=84: [("2026-10-01", 6.2), ("2026-10-08", 4.5), ("2026-10-15", 6.2), ("2026-10-22", 6.2), ("2026-10-29", 6.2)])
    assert deals.verdict("s1", 1, 6.2)["kind"] == "normal"


def test_good_deal(monkeypatch):
    monkeypatch.setattr(db, "history", lambda s, u, days=84: [("2026-10-01", 10), ("2026-10-08", 8), ("2026-10-15", 10), ("2026-10-22", 10)])
    assert deals.verdict("s1", 1, 8.5)["kind"] == "good"
