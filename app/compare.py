"""Works out where to shop: one store, or a two-store split, including fuel."""

import time
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations

from . import db, deals
from .prices import CHAINS, find_price, road_km

PRICE_MAX_AGE = 6 * 3600       # re-check prices every 6 hours
STORE_MAX_AGE = 7 * 24 * 3600  # re-check nearest stores weekly
SPLIT_MIN_SAVING = 2.00        # only suggest a second stop if it saves at least this much
RETRY_DOWN_AFTER = 30 * 60     # a chain that failed is skipped for this long
_down = {}


def stores_for(home):
    """Nearest store of each chain that is reachable right now."""
    out = []
    for chain in CHAINS:
        s = db.cached_store(chain.chain, STORE_MAX_AGE)
        if not s:
            if time.time() - _down.get(chain.chain, 0) < RETRY_DOWN_AFTER:
                continue
            try:
                s = chain.nearest_store(home)
                db.store_store(chain.chain, s)
            except Exception:
                _down[chain.chain] = time.time()
                continue
        out.append((chain, s))
    return out


def price_of(chain, store, usual):
    hit = db.cached_price(store["id"], usual["id"], PRICE_MAX_AGE)
    if hit is not None:
        return hit if hit["found"] else None
    p = find_price(chain, store["id"], usual)
    db.store_price(store["id"], usual["id"], p)
    return p


def price_table(stores, usuals):
    """{store_id: {usual_id: price dict or None}} fetched in parallel."""
    jobs = [(chain, store, u) for chain, store in stores for u in usuals]
    table = {store["id"]: {} for _, store in stores}

    def run(job):
        chain, store, u = job
        try:
            return store["id"], u["id"], price_of(chain, store, u)
        except Exception:
            return store["id"], u["id"], "error"

    with ThreadPoolExecutor(max_workers=8) as ex:
        for sid, uid, p in ex.map(run, jobs):
            table[sid][uid] = p
    return table


def flyer_stores():
    """Stores without a website (like DH) whose specials came from a flyer photo.

    Returns [(store, {usual_id: price dict})] for flyer stores with a known location.
    """
    places = db.get_settings().get("flyer_stores") or {}
    out = []
    for name, loc in places.items():
        prices = {}
        for it in db.flyer_items(name):
            if it["usual_id"] and (it["usual_id"] not in prices or it["price"] < prices[it["usual_id"]]["price"]):
                prices[it["usual_id"]] = {"name": it["product"], "price": it["price"], "special": "Flyer"}
        if prices and loc.get("lat") is not None:
            out.append(({"chain": "Flyer", "id": f"flyer:{name}", "name": name, "address": loc.get("address", ""),
                         "lat": loc["lat"], "lon": loc["lon"]}, prices))
    return out


def with_deal(store_id, uid, item):
    if item.get("price") is not None and not item.get("estimate") and not store_id.startswith("flyer:"):
        item["deal"] = deals.verdict(store_id, uid, item["price"])
    return item


def fuel_cost(dist_km, car, fuel_price):
    return dist_km * car["l_per_100km"] / 100 * fuel_price


def plan(lines, home, car, fuel_price):
    """lines: [{usual: {...}, qty}]. Returns everything the result screen needs."""
    usuals = [l["usual"] for l in lines]
    stores = stores_for(home)
    if not stores:
        return {"error": "Couldn't reach any supermarket right now. Try again shortly."}
    table = price_table(stores, usuals)
    here = (home[0], home[1])

    def found(sid, uid):
        p = table[sid].get(uid)
        return p if p and p != "error" else None

    # Items no reachable store has are left out of every total.
    lines_known = [l for l in lines if any(found(s["id"], l["usual"]["id"]) for _, s in stores)]
    not_found = [l["usual"]["name"] for l in lines if l not in lines_known]

    singles = []
    for chain, s in stores:
        loc = (s["lat"], s["lon"])
        dist = road_km(here, loc, here)
        items, total, missing = [], 0.0, []
        for l in lines_known:
            uid = l["usual"]["id"]
            p = found(s["id"], uid)
            if not p:
                # Not stocked here: count the cheapest price elsewhere so totals stay comparable.
                est = min((found(o["id"], uid) for _, o in stores if found(o["id"], uid)), key=lambda x: x["price"])
                missing.append(l["usual"]["name"])
                total += est["price"] * l["qty"]
                items.append({"usual_id": uid, "name": l["usual"]["name"], "qty": l["qty"], "price": est["price"],
                              "product": "Not found here: price from another store", "special": "", "estimate": True})
                continue
            total += p["price"] * l["qty"]
            items.append(with_deal(s["id"], uid, {"usual_id": uid, "name": l["usual"]["name"], "qty": l["qty"],
                                                  "price": p["price"], "product": p["name"], "special": p["special"]}))
        fuel = fuel_cost(dist, car, fuel_price)
        singles.append({"store": s, "items": items, "groceries": round(total, 2), "missing": missing,
                        "km": round(dist, 1), "fuel": round(fuel, 2), "total": round(total + fuel, 2)})

    best = min(singles, key=lambda x: x["total"])
    lines = lines_known

    # Flyer stores (like DH) only carry some items, so they only appear as part of a split.
    candidates = [s for _, s in stores]
    for fs, prices in flyer_stores():
        table[fs["id"]] = prices
        candidates.append(fs)

    # Two-stop split: each item from the cheaper of the pair, one trip home -> A -> B -> home.
    split = None
    for a, b in combinations(candidates, 2):
        stops = {a["id"]: {"store": a, "items": [], "groceries": 0.0}, b["id"]: {"store": b, "items": [], "groceries": 0.0}}
        ok = True
        for l in lines:
            uid = l["usual"]["id"]
            opts = [(sid, table[sid].get(uid)) for sid in (a["id"], b["id"])]
            opts = [(sid, p) for sid, p in opts if p and p != "error"]
            if not opts:
                ok = False
                break
            sid, p = min(opts, key=lambda o: o[1]["price"])
            stops[sid]["items"].append(with_deal(sid, uid, {"usual_id": uid, "name": l["usual"]["name"], "qty": l["qty"],
                                                            "price": p["price"], "product": p["name"], "special": p["special"]}))
            stops[sid]["groceries"] += p["price"] * l["qty"]
        if not ok or not all(st["items"] for st in stops.values()):
            continue
        order = sorted(stops.values(), key=lambda st: road_km(here, (st["store"]["lat"], st["store"]["lon"])))
        dist = road_km(here, *[(st["store"]["lat"], st["store"]["lon"]) for st in order], here)
        groceries = sum(st["groceries"] for st in order)
        fuel = fuel_cost(dist, car, fuel_price)
        cand = {"stops": [{**st, "groceries": round(st["groceries"], 2)} for st in order],
                "groceries": round(groceries, 2), "km": round(dist, 1), "fuel": round(fuel, 2),
                "total": round(groceries + fuel, 2)}
        if split is None or cand["total"] < split["total"]:
            split = cand
    if split and best["total"] - split["total"] < SPLIT_MIN_SAVING:
        split = None
    if split:
        split["saves"] = round(best["total"] - split["total"], 2)

    worst = max(singles, key=lambda x: x["total"])
    return {
        "best": best["store"]["id"],
        "saves_vs_dearest": round(worst["total"] - best["total"], 2) if len(singles) > 1 else None,
        "singles": sorted(singles, key=lambda x: x["total"]),
        "not_found": not_found,
        "split": split,
        "unreachable": [c.chain for c in CHAINS if c.chain not in {s["chain"] for _, s in stores}],
        "car": car["name"],
    }


def specials(home, limit=8):
    """Usual items on special at the nearest stores, with a real-deal check."""
    stores = stores_for(home)
    usuals = db.list_usuals()
    table = price_table(stores, usuals)
    for fs, prices in flyer_stores():
        stores.append((None, fs))
        table[fs["id"]] = prices
    out = []
    for u in usuals:
        best = None
        for _, s in stores:
            p = table[s["id"]].get(u["id"])
            if p and p != "error" and (best is None or p["price"] < best["price"]):
                best = {**p, "store": s["name"], "store_id": s["id"]}
        if not best:
            continue
        deal = None if best["store_id"].startswith("flyer:") else deals.verdict(best["store_id"], u["id"], best["price"])
        if best["special"] or (deal and deal["kind"] in ("low", "good")):
            out.append({"usual_id": u["id"], "name": u["name"], "price": best["price"], "store": best["store"],
                        "special": best["special"], "deal": deal})
    # Real deals first, "normal price" specials last.
    rank = {"low": 0, "good": 1, None: 2, "normal": 3}
    out.sort(key=lambda x: rank[(x["deal"] or {}).get("kind")])
    return out[:limit]
