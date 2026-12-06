"""Is this price actually a good deal? Judged against the item's own price history."""

import statistics

from . import db

MIN_DAYS = 3        # need this many days of prices before judging
MIN_SPAN_DAYS = 14  # spread over at least two weeks


def verdict(store_id, usual_id, price):
    """Returns {"label", "kind"} or None while there isn't enough history.

    kind: "low" (lowest in the period), "good", or "normal" (no real saving).
    """
    hist = db.history(store_id, usual_id)
    if len(hist) < MIN_DAYS:
        return None
    from datetime import date
    span = (date.fromisoformat(hist[-1][0]) - date.fromisoformat(hist[0][0])).days
    if span < MIN_SPAN_DAYS:
        return None
    prices = [p for _, p in hist]
    usual = statistics.median(prices)
    weeks = max(2, round(span / 7))
    if price <= min(prices) and price < usual * 0.97:
        return {"kind": "low", "label": f"Lowest in {weeks} weeks", "usual": round(usual, 2)}
    if price < usual * 0.9:
        return {"kind": "good", "label": f"{round((1 - price / usual) * 100)}% under usual", "usual": round(usual, 2)}
    return {"kind": "normal", "label": "Normal price", "usual": round(usual, 2)}
