"""Background work: refresh prices of every usual item, build price history, send deal alerts."""

import threading
import time

from . import compare, db, deals, push

REFRESH_EVERY = 6 * 3600


def refresh_and_alert(home):
    """Fetch fresh prices for all usuals, then alert on new lows. Returns the alerts sent."""
    stores = compare.stores_for(home)
    usuals = db.list_usuals()
    table = compare.price_table(stores, usuals)
    week = time.strftime("%G-W%V")
    sent = []
    for u in usuals:
        best = None
        for _, s in stores:
            p = table[s["id"]].get(u["id"])
            if p and p != "error" and (best is None or p["price"] < best["price"]):
                best = {**p, "store": s}
        if not best:
            continue
        deal = deals.verdict(best["store"]["id"], u["id"], best["price"])
        if deal and deal["kind"] == "low" and db.alert_once(u["id"], week):
            title = f"{u['name']}: ${best['price']:.2f}"
            body = f"{deal['label']} at {best['store']['name']} (usually ${deal['usual']:.2f}). Good time to stock up."
            push.notify_all(title, body)
            sent.append(title)
    return sent


def start(get_home):
    """Run the refresh shortly after start-up, then every 6 hours, in a background thread."""
    def loop():
        time.sleep(60)
        while True:
            try:
                home, _ = get_home()
                refresh_and_alert(home)
            except Exception as e:
                print("Price refresh failed:", e)
            time.sleep(REFRESH_EVERY)

    threading.Thread(target=loop, daemon=True, name="price-refresh").start()
