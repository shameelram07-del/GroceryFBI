"""GroceryFBI price test.

Looks up the household's usual items at the nearest New World, Pak'nSave and
Woolworths, then prints each store's basket total, the cheapest one-store
shop, and the round-trip fuel cost from home.

Usage:
    python3 price_test.py        # Mum's Jolion
    python3 price_test.py me     # the Outlander

Your home location goes in home.json (not committed, see home.example.json).
Standard library only, no installs needed.
"""

import json
import math
import os
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
ROAD_FACTOR = 1.3  # straight-line distance x 1.3 is roughly the driving distance in suburbs

# Usual items: what to search for, and words that must all appear in the match.
USUALS = [
    {"item": "Anchor Blue Milk 2L", "qty": 2, "search": "anchor blue milk 2l", "must": ["anchor", "blue", "2l"]},
    {"item": "Vogel's Original bread", "qty": 1, "search": "vogels original mixed grain", "must": ["vogel", "original"]},
    {"item": "Anchor Butter 500g", "qty": 1, "search": "anchor butter 500g", "must": ["anchor", "butter", "500g"]},
    {"item": "Mainland Tasty cheese 1kg", "qty": 1, "search": "mainland tasty cheese 1kg", "must": ["mainland", "tasty", "1kg"]},
    {"item": "Wattie's Baked Beans 420g", "qty": 3, "search": "watties baked beans 420g", "must": ["watties", "baked beans", "420g"]},
    {"item": "Bananas (per kg)", "qty": 1, "search": "bananas", "must": ["bananas", "kg"]},
    {"item": "Whittaker's Creamy Milk 250g", "qty": 1, "search": "whittakers creamy milk chocolate 250g", "must": ["whittakers creamy milk", "250g"]},
    {"item": "Purex toilet paper 24 pack", "qty": 1, "search": "purex soft white toilet 24", "must": ["purex", "24"]},
    {"item": "Weet-Bix 1.2kg", "qty": 1, "search": "sanitarium weet-bix 1.2kg", "must": ["weet-bix", "1.2kg"]},
    {"item": "Coca-Cola 1.5L", "qty": 1, "search": "coca-cola 1.5l", "must": ["coca-cola", "1.5l"]},
]


def norm(s):
    return s.lower().replace("'", "").replace("’", "")


def matches(text, item):
    t = norm(text)
    return all(norm(w) in t for w in item["must"])


def http(url, data=None, headers=None, timeout=25):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=h, method="POST" if body is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def km(a, b):
    """Great-circle distance in km between two (lat, lon) points."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


# ---------- New World and Pak'nSave (Foodstuffs) ----------

class Foodstuffs:
    def __init__(self, label, site, api, name_hint):
        self.label, self.site, self.api, self.name_hint = label, site, api, name_hint
        self.token = None
        self.store = None

    def login(self):
        self.token = http(f"https://{self.site}/api/user/get-current-user", data={})["access_token"]

    def auth(self):
        return {"Authorization": f"Bearer {self.token}"}

    def pick_store(self, home):
        stores = http(f"https://{self.api}/v1/edge/store", headers=self.auth())["stores"]
        if home:
            self.store = min(stores, key=lambda s: km(home, (s["latitude"], s["longitude"])))
        else:
            self.store = next(s for s in stores if self.name_hint in s["name"])
        return self.store["name"], (self.store["latitude"], self.store["longitude"])

    def price(self, item):
        sid = self.store["id"]
        body = {
            "algoliaQuery": {"attributesToHighlight": [], "attributesToRetrieve": ["productID", "Type"],
                             "filters": f"stores:{sid}", "hitsPerPage": 20, "page": 0, "query": item["search"]},
            "storeId": sid, "hitsPerPage": 20, "page": 0, "sortOrder": "NI_POPULARITY_ASC", "tobaccoQuery": False,
        }
        for p in http(f"https://{self.api}/v1/edge/search/paginated/products", data=body, headers=self.auth())["products"]:
            if not matches(f'{p.get("brand") or ""} {p.get("name", "")} {p.get("displayName", "")}', item):
                continue
            promos = p.get("promotions") or []
            best = next((x for x in promos if x.get("bestPromotion")), None)
            note = ""
            if best:
                note = "Clubcard special" if best.get("cardDependencyFlag") else "special"
            return {"name": f'{p.get("brand") or ""} {p["name"]} {p.get("displayName", "")}'.strip(), "price": p["singlePrice"]["price"] / 100, "note": note}
        return None


# ---------- Woolworths ----------
# Woolworths blocks cloud servers, so this part may only work from a home connection.

class Woolworths:
    label = "Woolworths"
    base = "https://www.woolworths.co.nz/api/v1"
    hdr = {"x-requested-with": "OnlineShopping.WebApp"}

    def login(self):
        pass

    def pick_store(self, home):
        data = http(f"{self.base}/addresses/pickup-addresses", headers=self.hdr)
        stores = [s for s in data.get("storeAreas", [{}])[0].get("storeAddresses", [])] if "storeAreas" in data else data.get("storeAddresses", [])
        stores = [s for s in stores if s.get("latitude")]
        s = min(stores, key=lambda s: km(home, (s["latitude"], s["longitude"]))) if home and stores else (stores[0] if stores else None)
        if not s:
            return "Woolworths (nationwide price)", None
        return s.get("name", "Woolworths"), (s["latitude"], s["longitude"])

    def price(self, item):
        q = urllib.parse.quote(item["search"])
        d = http(f"{self.base}/products?target=search&search={q}&inStockProductsOnly=false&size=20", headers=self.hdr)
        for p in d.get("products", {}).get("items", []):
            size = (p.get("size") or {}).get("volumeSize") or ""
            if not p.get("price") or not matches(f'{p.get("brand","")} {p.get("name","")} {size}', item):
                continue
            pr = p["price"]
            note = "Everyday Rewards price" if pr.get("isClubPrice") else ("special" if pr.get("isSpecial") else "")
            return {"name": f'{p.get("name")} {size}'.strip(), "price": pr["salePrice"], "note": note}
        return None


# Fuel use (litres per 100 km, combined) for the household's cars.
CARS = {
    "mum": ("Mum's Haval Jolion 2024 Ultra", 8.1),
    "me": ("2025 Mitsubishi Outlander", 8.0),
}


def load_settings(car_key):
    name, l100 = CARS.get(car_key, CARS["mum"])
    path = os.path.join(HERE, "home.json")
    if not os.path.exists(path):
        return None, name, l100, 3.00
    s = json.load(open(path))
    home = (s["lat"], s["lon"]) if "lat" in s else None
    return home, name, l100, float(s.get("fuel_price_per_litre", 3.00))


def main():
    car_key = sys.argv[1].lower() if len(sys.argv) > 1 else "mum"
    home, car, l100, fuel = load_settings(car_key)
    print(f"Driving: {car} ({l100} L/100km, fuel ${fuel:.2f}/L)\n")
    chains = [
        Foodstuffs("Pak'nSave", "www.paknsave.co.nz", "api-prod.paknsave.co.nz", "Manukau"),
        Foodstuffs("New World", "www.newworld.co.nz", "api-prod.newworld.co.nz", "Papatoetoe"),
        Woolworths(),
    ]
    results = []
    for c in chains:
        try:
            c.login()
            store, loc = c.pick_store(home)
        except Exception as e:
            print(f"{c.label}: could not connect ({type(e).__name__}: {e})\n")
            continue
        print(f"== {store}")
        rows, total, missing = [], 0.0, []
        for it in USUALS:
            try:
                r = c.price(it)
            except Exception as e:
                r = None
            if not r:
                missing.append(it["item"])
                print(f"   {it['item']:<32} not found")
                continue
            line = r["price"] * it["qty"]
            total += line
            rows.append((it["item"], r))
            tag = f"  [{r['note']}]" if r["note"] else ""
            print(f"   {it['item']:<32} {it['qty']} x ${r['price']:>6.2f} = ${line:>6.2f}{tag}")
            print(f"      matched: {r['name']}")
        trip_km = km(home, loc) * 2 * ROAD_FACTOR if home and loc else None
        fuel_cost = trip_km * l100 / 100 * fuel if trip_km else None
        if trip_km:
            print(f"   Round trip about {trip_km:.1f} km, fuel ${fuel_cost:.2f}")
        print(f"   Basket ${total:.2f} ({len(USUALS) - len(missing)}/{len(USUALS)} items found)\n")
        results.append({"store": store, "total": total, "missing": missing, "fuel": fuel_cost})

    complete = [r for r in results if not r["missing"]]
    if complete:
        for r in complete:
            r["all_in"] = r["total"] + (r["fuel"] or 0)
        best = min(complete, key=lambda r: r["all_in"])
        print(f"Cheapest shop including fuel: {best['store']} at ${best['all_in']:.2f}")
    if not home:
        print("Tip: add home.json (see home.example.json) to get distance and fuel cost.")


if __name__ == "__main__":
    sys.exit(main())
