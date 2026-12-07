"""Crawls full price lists for nearby supermarkets and keeps price history.

Run by GitHub Actions a few times a day. Standard library only.

    python crawler/crawl.py --hist hist --out site/data

  hist/history/<store>.json  price change points per product (kept on the price-data branch)
  hist/latest/<store>.json   last good crawl, reused if a store fails next time
  site/data/<store>.json     what the app downloads
  site/data/stores.json      list of stores and when each was updated
"""

import argparse
import datetime as dt
import json
import pathlib
import statistics
import sys
import time
import urllib.error
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
EPOCH = dt.date(2026, 1, 1)
KEEP_DAYS = 120     # history kept
WINDOW = 84         # deal check looks at the last 12 weeks
MIN_DAYS = 14       # need two weeks of history before calling anything a deal

# Public store locations. Add more stores here.
STORES = [
    {"key": "pns-manukau", "chain": "Pak'nSave", "name": "PAK'nSAVE Manukau", "site": "www.paknsave.co.nz",
     "api": "api-prod.paknsave.co.nz", "id": "9cd8eb60-3222-4efc-bd7c-50e03e6a81a4", "lat": -36.987929, "lon": 174.880604},
    {"key": "nw-papatoetoe", "chain": "New World", "name": "New World Papatoetoe", "site": "www.newworld.co.nz",
     "api": "api-prod.newworld.co.nz", "id": "c570bb70-c783-4692-aee1-6a1b235f9476", "lat": -36.9802, "lon": 174.853287},
]


def http(url, data=None, headers=None, timeout=30, tries=3):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    body = json.dumps(data).encode() if data is not None else None
    if body is not None:
        h["Content-Type"] = "application/json"
    for n in range(tries):
        try:
            req = urllib.request.Request(url, data=body, headers=h, method="POST" if body is not None else "GET")
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.load(r)
        except (urllib.error.URLError, TimeoutError) as e:
            if n == tries - 1 or (isinstance(e, urllib.error.HTTPError) and e.code in (400, 401, 403, 404)):
                raise
            time.sleep(2 + 3 * n)


class Foodstuffs:
    def __init__(self, store):
        self.s = store
        self.token, self.token_at = None, 0

    def auth(self):
        if not self.token or time.time() - self.token_at > 15 * 60:
            self.token = http(f"https://{self.s['site']}/api/user/get-current-user", data={})["access_token"]
            self.token_at = time.time()
        return {"Authorization": f"Bearer {self.token}"}

    def query(self, filters, page=0, hits=50, facets=None):
        sid = self.s["id"]
        q = {"attributesToHighlight": [], "attributesToRetrieve": ["productID"], "filters": f"stores:{sid}" + filters,
             "hitsPerPage": hits, "page": page, "query": ""}
        if facets:
            q.update(facets=facets, maxValuesPerFacet=500)
        body = {"algoliaQuery": q, "storeId": sid, "hitsPerPage": hits, "page": page,
                "sortOrder": "NI_POPULARITY_ASC", "tobaccoQuery": False}
        return http(f"https://{self.s['api']}/v1/edge/search/paginated/products", data=body, headers=self.auth())

    def catalogue(self):
        cats = self.query("", hits=1, facets=["category1NI"])["algoliaSearchResult"]["facets"]["category1NI"]
        items = {}
        for cat, count in sorted(cats.items()):
            safe = cat.replace('"', '\\"')
            for page in range((min(count, 1000) + 49) // 50):
                for p in self.query(f' AND category1NI:"{safe}"', page=page)["products"]:
                    price = (p.get("singlePrice") or {}).get("price")
                    if price is None or p["productId"] in items:
                        continue
                    best = next((x for x in p.get("promotions") or [] if x.get("bestPromotion")), None)
                    special = ("Clubcard" if best.get("cardDependencyFlag") else "Special") if best else ""
                    name = " ".join(x for x in (p.get("brand"), p.get("name"), p.get("displayName")) if x).strip()
                    items[p["productId"]] = {"name": name, "cents": int(price), "special": special}
        return items


def day_index(d=None):
    return ((d or dt.date.today()) - EPOCH).days


def daily(points, start, end):
    """Expand change points [[day, cents], ...] to one price per day in [start, end)."""
    out, i, cur = [], 0, None
    for day in range(start, end):
        while i < len(points) and points[i][0] <= day:
            cur = points[i][1]
            i += 1
        if cur is not None:
            out.append(cur)
    return out


def verdict(points, today, cents):
    """0 unknown/normal, 1 good deal, 2 lowest in 12 weeks. Also the usual price in cents (0 if unknown)."""
    prior = daily(points, today - WINDOW, today)
    if len(prior) < MIN_DAYS:
        return 0, 0
    med = statistics.median(prior)
    if cents <= min(prior) and cents < 0.97 * med:
        return 2, round(med)
    if cents < 0.9 * med:
        return 1, round(med)
    return 0, round(med)


def update_history(hist, items, today):
    for pid, it in items.items():
        pts = hist.setdefault(pid, [])
        if not pts or pts[-1][1] != it["cents"]:
            if pts and pts[-1][0] == today:
                pts[-1][1] = it["cents"]
            else:
                pts.append([today, it["cents"]])
    cut = today - KEEP_DAYS
    for pid in list(hist):
        pts = hist[pid]
        # keep the last point before the cut so the price on the cut day is still known
        while len(pts) > 1 and pts[1][0] <= cut:
            pts.pop(0)
        if pid not in items and pts[-1][0] < cut:
            del hist[pid]


def load(path, default):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return default


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hist", default="hist")
    ap.add_argument("--out", default="site/data")
    args = ap.parse_args()
    hist_dir, out_dir = pathlib.Path(args.hist), pathlib.Path(args.out)
    for d in (hist_dir / "history", hist_dir / "latest", out_dir):
        d.mkdir(parents=True, exist_ok=True)

    today = day_index()
    index, ok = [], 0
    for s in STORES:
        key = s["key"]
        latest_path = hist_dir / "latest" / f"{key}.json"
        try:
            t0 = time.time()
            items = Foodstuffs(s).catalogue()
            if len(items) < 500:
                raise RuntimeError(f"only {len(items)} products")
            hpath = hist_dir / "history" / f"{key}.json"
            hist = load(hpath, {})
            # deal check uses history before today's price is added
            rows = []
            for pid, it in items.items():
                kind, usual = verdict(hist.get(pid, []), today, it["cents"])
                rows.append([pid, it["name"], it["cents"], it["special"], kind, usual])
            update_history(hist, items, today)
            hpath.write_text(json.dumps(hist, separators=(",", ":")))
            data = {"store": {k: s[k] for k in ("key", "chain", "name", "lat", "lon")},
                    "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
                    "fields": ["id", "name", "cents", "special", "deal", "usual_cents"],
                    "items": sorted(rows, key=lambda r: r[1].lower())}
            latest_path.write_text(json.dumps(data, separators=(",", ":")))
            ok += 1
            print(f"{s['name']}: {len(rows)} products in {time.time() - t0:.0f}s")
        except Exception as e:
            print(f"{s['name']}: FAILED ({e}); using the last good crawl", file=sys.stderr)
            data = load(latest_path, None)
        if data:
            (out_dir / f"{key}.json").write_text(json.dumps(data, separators=(",", ":")))
            index.append({**data["store"], "updated": data["updated"], "count": len(data["items"])})
    (out_dir / "stores.json").write_text(json.dumps({"stores": index}, indent=1))
    if not ok:
        sys.exit("No store could be crawled.")


if __name__ == "__main__":
    main()
