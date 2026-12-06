"""SQLite storage: the household's usual items, lists, cached prices and stores."""

import json
import os
import sqlite3
import time

DB_PATH = os.environ.get("GROCERYFBI_DB", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "groceryfbi.db"))

# Starting usuals. "aliases" are words the family might write on a list.
SEED_USUALS = [
    ("Anchor Blue Milk 2L", "anchor blue milk 2l", ["anchor", "blue milk", "2l"], ["milk", "blue milk"], 2),
    ("Vogel's Original bread", "vogels original mixed grain", ["vogel", "original"], ["bread", "vogels", "toast bread"], 1),
    ("Molenberg bread", "molenberg original", ["molenberg"], ["bread", "molenberg"], 1),
    ("Anchor Butter 500g", "anchor butter 500g", ["anchor", "butter", "500g"], ["butter"], 1),
    ("Mainland Tasty cheese 1kg", "mainland tasty cheese 1kg", ["mainland", "tasty", "1kg"], ["cheese", "tasty cheese"], 1),
    ("Wattie's Baked Beans 420g", "watties baked beans 420g", ["watties", "baked beans", "420g"], ["beans", "baked beans"], 3),
    ("Bananas (per kg)", "bananas", ["bananas", "kg"], ["bananas", "banana"], 1),
    ("Skinless chicken breast (per kg)", "skinless chicken breast", ["skinless chicken breast", "kg"], ["chicken", "chicken breast"], 1),
    ("White washed potatoes (per kg)", "white washed potatoes", ["white washed potatoes", "kg"], ["potatoes", "spuds"], 2),
    ("Free range eggs 12 pack", "free range eggs 12", ["free range", "eggs", "12"], ["eggs"], 1),
    ("Purex toilet paper 24 pack", "purex soft white toilet 24", ["purex", "24"], ["toilet paper", "loo paper", "toilet roll"], 1),
    ("Weet-Bix 1.2kg", "sanitarium weet-bix 1.2kg", ["weet-bix", "1.2kg"], ["weetbix", "weet-bix", "cereal"], 1),
    ("Whittaker's Creamy Milk 250g", "whittakers creamy milk chocolate 250g", ["whittakers creamy milk", "250g"], ["chocolate", "whittakers"], 1),
    ("Coca-Cola 1.5L", "coca-cola 1.5l", ["coca-cola", "1.5l"], ["coke"], 1),
]


def connect():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def init():
    with connect() as con:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS usuals (
            id INTEGER PRIMARY KEY, name TEXT NOT NULL, search TEXT NOT NULL,
            must TEXT NOT NULL, aliases TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS lists (
            id INTEGER PRIMARY KEY, created REAL NOT NULL, sender TEXT NOT NULL,
            source TEXT NOT NULL, raw TEXT, items TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS prices (
            store_id TEXT NOT NULL, usual_id INTEGER NOT NULL, fetched REAL NOT NULL,
            found INTEGER NOT NULL, name TEXT, price REAL, special TEXT,
            PRIMARY KEY (store_id, usual_id));
        CREATE TABLE IF NOT EXISTS stores (
            chain TEXT PRIMARY KEY, data TEXT NOT NULL, fetched REAL NOT NULL);
        """)
        if not con.execute("SELECT 1 FROM usuals LIMIT 1").fetchone():
            con.executemany(
                "INSERT INTO usuals (name, search, must, aliases, qty) VALUES (?, ?, ?, ?, ?)",
                [(n, s, json.dumps(m), json.dumps(a), q) for n, s, m, a, q in SEED_USUALS])


def usual_row(r):
    return {"id": r["id"], "name": r["name"], "search": r["search"], "must": json.loads(r["must"]),
            "aliases": json.loads(r["aliases"]), "qty": r["qty"]}


def list_usuals():
    with connect() as con:
        return [usual_row(r) for r in con.execute("SELECT * FROM usuals ORDER BY name")]


def get_usual(uid):
    with connect() as con:
        r = con.execute("SELECT * FROM usuals WHERE id = ?", (uid,)).fetchone()
        return usual_row(r) if r else None


def add_usual(name, search, must, aliases, qty=1):
    with connect() as con:
        cur = con.execute("INSERT INTO usuals (name, search, must, aliases, qty) VALUES (?, ?, ?, ?, ?)",
                          (name, search, json.dumps(must), json.dumps(aliases), qty))
        return cur.lastrowid


def update_usual(uid, **fields):
    allowed = {"name", "search", "must", "aliases", "qty"}
    sets, vals = [], []
    for k, v in fields.items():
        if k in allowed and v is not None:
            sets.append(f"{k} = ?")
            vals.append(json.dumps(v) if k in ("must", "aliases") else v)
    if not sets:
        return
    with connect() as con:
        con.execute(f"UPDATE usuals SET {', '.join(sets)} WHERE id = ?", (*vals, uid))
        if "search" in fields or "must" in fields:
            con.execute("DELETE FROM prices WHERE usual_id = ?", (uid,))


def delete_usual(uid):
    with connect() as con:
        con.execute("DELETE FROM usuals WHERE id = ?", (uid,))
        con.execute("DELETE FROM prices WHERE usual_id = ?", (uid,))


def save_list(sender, source, raw, items):
    with connect() as con:
        cur = con.execute("INSERT INTO lists (created, sender, source, raw, items) VALUES (?, ?, ?, ?, ?)",
                          (time.time(), sender, source, raw, json.dumps(items)))
        return cur.lastrowid


def update_list_items(lid, items):
    with connect() as con:
        con.execute("UPDATE lists SET items = ? WHERE id = ?", (json.dumps(items), lid))


def get_list(lid=None):
    with connect() as con:
        q = "SELECT * FROM lists WHERE id = ?" if lid else "SELECT * FROM lists ORDER BY created DESC LIMIT 1"
        r = con.execute(q, (lid,) if lid else ()).fetchone()
        if not r:
            return None
        return {"id": r["id"], "created": r["created"], "sender": r["sender"], "source": r["source"],
                "raw": r["raw"], "items": json.loads(r["items"])}


def cached_price(store_id, uid, max_age):
    with connect() as con:
        r = con.execute("SELECT * FROM prices WHERE store_id = ? AND usual_id = ?", (store_id, uid)).fetchone()
    if r and time.time() - r["fetched"] < max_age:
        return {"found": bool(r["found"]), "name": r["name"], "price": r["price"], "special": r["special"]}
    return None


def store_price(store_id, uid, p):
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO prices VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (store_id, uid, time.time(), 1 if p else 0, p and p["name"], p and p["price"], p and p["special"]))


def cached_store(chain, max_age):
    with connect() as con:
        r = con.execute("SELECT * FROM stores WHERE chain = ?", (chain,)).fetchone()
    if r and time.time() - r["fetched"] < max_age:
        return json.loads(r["data"])
    return None


def store_store(chain, data):
    with connect() as con:
        con.execute("INSERT OR REPLACE INTO stores VALUES (?, ?, ?)", (chain, json.dumps(data), time.time()))
