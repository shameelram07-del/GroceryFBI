"""Live price lookups for Pak'nSave, New World (Foodstuffs) and Woolworths NZ.

These read the supermarkets' own website data, so they can break when the
sites change. Everything here is standard library only.
"""

import json
import math
import time
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"
ROAD_FACTOR = 1.3  # straight-line distance x 1.3 is roughly the driving distance in suburbs


def norm(s):
    return (s or "").lower().replace("'", "").replace("’", "")


def matches(text, must):
    t = norm(text)
    return all(norm(w) in t for w in must)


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


def road_km(*points):
    """Estimated driving distance along a route of (lat, lon) points."""
    return sum(km(points[i], points[i + 1]) for i in range(len(points) - 1)) * ROAD_FACTOR


class Foodstuffs:
    """New World and Pak'nSave share one platform."""

    def __init__(self, chain, site, api):
        self.chain, self.site, self.api = chain, site, api
        self._token, self._token_at = None, 0

    def _auth(self):
        if not self._token or time.time() - self._token_at > 20 * 60:
            self._token = http(f"https://{self.site}/api/user/get-current-user", data={})["access_token"]
            self._token_at = time.time()
        return {"Authorization": f"Bearer {self._token}"}

    def nearest_store(self, home):
        stores = http(f"https://{self.api}/v1/edge/store", headers=self._auth())["stores"]
        s = min(stores, key=lambda s: km(home, (s["latitude"], s["longitude"])))
        return {"chain": self.chain, "id": s["id"], "name": s["name"], "address": s.get("address", ""),
                "lat": s["latitude"], "lon": s["longitude"]}

    def search(self, store_id, query, hits=20):
        body = {
            "algoliaQuery": {"attributesToHighlight": [], "attributesToRetrieve": ["productID", "Type"],
                             "filters": f"stores:{store_id}", "hitsPerPage": hits, "page": 0, "query": query},
            "storeId": store_id, "hitsPerPage": hits, "page": 0, "sortOrder": "NI_POPULARITY_ASC", "tobaccoQuery": False,
        }
        out = []
        for p in http(f"https://{self.api}/v1/edge/search/paginated/products", data=body, headers=self._auth())["products"]:
            price = (p.get("singlePrice") or {}).get("price")
            if price is None:
                continue
            best = next((x for x in p.get("promotions") or [] if x.get("bestPromotion")), None)
            note = ""
            if best:
                note = "Clubcard" if best.get("cardDependencyFlag") else "Special"
            out.append({"name": f'{p.get("brand") or ""} {p.get("name", "")} {p.get("displayName", "")}'.strip(),
                        "price": price / 100, "special": note})
        return out


class Woolworths:
    """Woolworths blocks most cloud servers; works from a home connection."""

    chain = "Woolworths"
    base = "https://www.woolworths.co.nz/api/v1"
    hdr = {"x-requested-with": "OnlineShopping.WebApp"}

    def nearest_store(self, home):
        data = http(f"{self.base}/addresses/pickup-addresses", headers=self.hdr, timeout=8)
        stores = []
        for area in data.get("storeAreas", []):
            stores += area.get("storeAddresses", [])
        stores += data.get("storeAddresses", [])
        stores = [s for s in stores if s.get("latitude")]
        s = min(stores, key=lambda s: km(home, (s["latitude"], s["longitude"])))
        return {"chain": self.chain, "id": str(s.get("id", "ww")), "name": s.get("name", "Woolworths"),
                "address": s.get("address", ""), "lat": s["latitude"], "lon": s["longitude"]}

    def search(self, store_id, query, hits=20):
        q = urllib.parse.quote(query)
        d = http(f"{self.base}/products?target=search&search={q}&inStockProductsOnly=false&size={hits}", headers=self.hdr, timeout=8)
        out = []
        for p in d.get("products", {}).get("items", []):
            pr = p.get("price")
            if not pr or pr.get("salePrice") is None:
                continue
            size = (p.get("size") or {}).get("volumeSize") or ""
            note = "Everyday Rewards" if pr.get("isClubPrice") else ("Special" if pr.get("isSpecial") else "")
            out.append({"name": f'{p.get("brand") or ""} {p.get("name", "")} {size}'.strip(),
                        "price": pr["salePrice"], "special": note})
        return out


CHAINS = [
    Foodstuffs("Pak'nSave", "www.paknsave.co.nz", "api-prod.paknsave.co.nz"),
    Foodstuffs("New World", "www.newworld.co.nz", "api-prod.newworld.co.nz"),
    Woolworths(),
]


def find_price(chain, store_id, usual):
    """Price of a usual item at a store, or None if no product matches."""
    for p in chain.search(store_id, usual["search"]):
        if matches(p["name"], usual["must"]):
            return p
    return None
