"""GroceryFBI web app: run with `uvicorn app.main:app --host 0.0.0.0 --port 8000`."""

import hashlib
import hmac
import json
import os

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import time
import urllib.parse
import urllib.request

from . import ai, compare, db, jobs, push
from .prices import CHAINS, km

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PIN = os.environ.get("GROCERYFBI_PIN", "")

CARS = {
    "mum": {"name": "Mum's Haval Jolion", "l_per_100km": 8.1},
    "me": {"name": "Outlander", "l_per_100km": 8.0},
}

app = FastAPI(title="GroceryFBI")
db.init()


def settings():
    """(home (lat, lon), fuel price per litre). Home comes from env vars or home.json."""
    s = {}
    path = os.path.join(ROOT, "home.json")
    if os.path.exists(path):
        s = json.load(open(path))
    lat, lon = os.environ.get("HOME_LAT", s.get("lat")), os.environ.get("HOME_LON", s.get("lon"))
    if lat is None or lon is None:
        raise HTTPException(500, "Home location isn't set. Set HOME_LAT and HOME_LON, or create home.json.")
    fuel = db.get_settings().get("fuel_price") or s.get("fuel_price_per_litre", 3.0)
    return (float(lat), float(lon)), float(fuel)


if not os.environ.get("GROCERYFBI_NO_JOBS"):
    jobs.start(settings)


def _token():
    return hmac.new(PIN.encode(), b"groceryfbi-household", hashlib.sha256).hexdigest()


def household(request: Request):
    if PIN and not hmac.compare_digest(request.cookies.get("gfbi", ""), _token()):
        raise HTTPException(401, "PIN needed")


class PinIn(BaseModel):
    pin: str


@app.post("/api/login")
def login(body: PinIn, response: Response):
    if PIN and not hmac.compare_digest(body.pin, PIN):
        raise HTTPException(401, "Wrong PIN")
    if PIN:
        response.set_cookie("gfbi", _token(), max_age=365 * 24 * 3600, httponly=True, samesite="lax")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    try:
        household(request)
        return {"signed_in": True, "cars": CARS}
    except HTTPException:
        return {"signed_in": False}


# ---------- usuals ----------

class UsualIn(BaseModel):
    name: str
    search: str | None = None
    must: list[str] | None = None
    aliases: list[str] | None = None
    qty: float = 1


@app.get("/api/usuals", dependencies=[Depends(household)])
def usuals():
    return db.list_usuals()


@app.post("/api/usuals", dependencies=[Depends(household)])
def add_usual(u: UsualIn):
    uid = db.add_usual(u.name, u.search or u.name, u.must or [], u.aliases or [u.name.lower()], u.qty)
    return db.get_usual(uid)


class UsualPatch(BaseModel):
    name: str | None = None
    search: str | None = None
    must: list[str] | None = None
    aliases: list[str] | None = None
    qty: float | None = None


@app.patch("/api/usuals/{uid}", dependencies=[Depends(household)])
def edit_usual(uid: int, u: UsualPatch):
    db.update_usual(uid, **u.model_dump(exclude_none=True))
    return db.get_usual(uid)


@app.delete("/api/usuals/{uid}", dependencies=[Depends(household)])
def remove_usual(uid: int):
    db.delete_usual(uid)
    return {"ok": True}


@app.get("/api/usuals/{uid}/check", dependencies=[Depends(household)])
def check_usual(uid: int):
    """What this usual matches at each store right now, plus other search results to help fix it."""
    from .prices import find_price, matches
    u = db.get_usual(uid)
    if not u:
        raise HTTPException(404, "No such item")
    home, _ = settings()
    out = []
    for chain, store in compare.stores_for(home):
        try:
            results = chain.search(store["id"], u["search"], 8)
        except Exception:
            out.append({"store": store["name"], "error": True})
            continue
        match = next((r for r in results if matches(r["name"], u["must"])), None)
        out.append({"store": store["name"], "match": match, "others": [r for r in results if r is not match][:5]})
    return out


# ---------- lists ----------

def shape_items(raw_items, usuals):
    by_id = {u["id"]: u for u in usuals}
    out = []
    for it in raw_items:
        ids = [i for i in it.get("usual_ids", []) if i in by_id]
        out.append({
            "said": it["said"],
            "qty": it.get("qty") or 1,
            "usual_id": ids[0] if len(ids) == 1 else None,
            "options": [{"id": i, "name": by_id[i]["name"]} for i in ids] if len(ids) > 1 else [],
            "new_item": "" if ids else (it.get("new_item") or it["said"]),
            "search": "" if ids else (it.get("search") or it.get("new_item") or it["said"]),
            "name": by_id[ids[0]]["name"] if len(ids) == 1 else "",
        })
    return out


@app.post("/api/lists", dependencies=[Depends(household)])
async def new_list(sender: str = Form("Mum"), text: str = Form(""), photo: UploadFile | None = File(None)):
    usuals_now = db.list_usuals()
    image = await photo.read() if photo and photo.filename else None
    if not image and not text.strip():
        raise HTTPException(400, "Add a photo or type the list.")
    note = ""
    try:
        raw = ai.read_list(usuals_now, text=text or None, image=image, media_type=photo.content_type if image else None)
    except ai.AINotAvailable as e:
        if image:
            raise HTTPException(503, "Photo reading needs the AI to be set up (see README). Type the list instead for now.")
        raw = ai.simple_read(usuals_now, text)
        note = "Read without AI: check the matches."
    items = shape_items(raw, usuals_now)
    lid = db.save_list(sender, "photo" if image else "text", text, items)
    return {**db.get_list(lid), "note": note}


@app.get("/api/lists/latest", dependencies=[Depends(household)])
def latest_list():
    return db.get_list()


class ItemsIn(BaseModel):
    items: list[dict]


@app.put("/api/lists/{lid}/items", dependencies=[Depends(household)])
def save_items(lid: int, body: ItemsIn):
    if not db.get_list(lid):
        raise HTTPException(404, "No such list")
    db.update_list_items(lid, body.items)
    return db.get_list(lid)


class PlanIn(BaseModel):
    car: str = "mum"


@app.post("/api/lists/{lid}/plan", dependencies=[Depends(household)])
def plan_list(lid: int, body: PlanIn):
    lst = db.get_list(lid)
    if not lst:
        raise HTTPException(404, "No such list")
    home, fuel = settings()
    lines, changed = [], False
    for it in lst["items"]:
        if it.get("skip"):
            continue
        if it.get("options") and not it.get("usual_id"):
            raise HTTPException(400, f'Choose which one for "{it["said"]}" first.')
        if not it.get("usual_id"):
            # A new item: remember it as a usual so it is known next time.
            it["usual_id"] = db.add_usual(it["new_item"], it["search"], [], [it["said"].lower()], it["qty"])
            it["name"], changed = it["new_item"], True
        u = db.get_usual(it["usual_id"])
        if u:
            lines.append({"usual": u, "qty": it["qty"]})
    if changed:
        db.update_list_items(lid, lst["items"])
    if not lines:
        raise HTTPException(400, "The list is empty.")
    result = compare.plan(lines, home, CARS.get(body.car, CARS["mum"]), fuel)
    if "error" in result:
        raise HTTPException(503, result["error"])
    return result


@app.get("/api/specials", dependencies=[Depends(household)])
def specials():
    home, _ = settings()
    return compare.specials(home)


# ---------- settings ----------

def geocode(address):
    """(lat, lon, label) for an NZ address. Also accepts "lat, lon" typed directly."""
    import re
    m = re.fullmatch(r"\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*", address)
    if m:
        return float(m.group(1)), float(m.group(2)), address.strip()
    base = re.sub(r"^\s*\d+[a-zA-Z]?\s+", "", address.strip())          # drop a house number
    tries = [address, base, re.sub(r"\bSt\b\.?\s+(?=[A-Z])", "Saint ", base),  # St Georges -> Saint Georges
             re.sub(r"\bSt\b\.?\s+(?=[A-Z])", "Saint ", base).replace("s Street", " Street").replace("s Road", " Road")]
    for q in dict.fromkeys(tries):
        params = urllib.parse.urlencode({"q": q, "format": "json", "limit": 1, "countrycodes": "nz"})
        req = urllib.request.Request(f"https://nominatim.openstreetmap.org/search?{params}", headers={"User-Agent": "GroceryFBI/1.0"})
        with urllib.request.urlopen(req, timeout=15) as r:
            hits = json.load(r)
        if hits:
            return float(hits[0]["lat"]), float(hits[0]["lon"]), hits[0]["display_name"]
    raise HTTPException(400, "Couldn't find that address. Try the street and suburb, or paste the map pin numbers (lat, lon).")


@app.get("/api/settings", dependencies=[Depends(household)])
def get_settings():
    home, fuel = settings()
    st = db.get_settings()
    return {"weekly_budget": st["weekly_budget"], "fuel_price": fuel, "cars": CARS,
            "flyer_stores": [{"name": n, "address": v.get("address", ""),
                              "km": round(km(home, (v["lat"], v["lon"])), 1)} for n, v in (st.get("flyer_stores") or {}).items()],
            "chains": [{"chain": c.chain, "store": (db.cached_store(c.chain, 1e12) or {}).get("name")} for c in CHAINS]}


class SettingsIn(BaseModel):
    weekly_budget: float | None = None
    fuel_price: float | None = None


@app.put("/api/settings", dependencies=[Depends(household)])
def put_settings(body: SettingsIn):
    if body.weekly_budget is not None:
        db.set_setting("weekly_budget", max(0, body.weekly_budget))
    if body.fuel_price is not None:
        db.set_setting("fuel_price", max(0.5, body.fuel_price))
    return get_settings()


class FlyerStoreIn(BaseModel):
    name: str
    address: str


@app.post("/api/flyer-stores", dependencies=[Depends(household)])
def add_flyer_store(body: FlyerStoreIn):
    lat, lon, found = geocode(body.address)
    st = db.get_settings().get("flyer_stores") or {}
    st[body.name.strip()] = {"lat": lat, "lon": lon, "address": found}
    db.set_setting("flyer_stores", st)
    return get_settings()


@app.delete("/api/flyer-stores/{name}", dependencies=[Depends(household)])
def remove_flyer_store(name: str):
    st = db.get_settings().get("flyer_stores") or {}
    st.pop(name, None)
    db.set_setting("flyer_stores", st)
    return get_settings()


# ---------- flyers ----------

@app.post("/api/flyers", dependencies=[Depends(household)])
async def upload_flyer(store: str = Form(...), photo: UploadFile = File(...)):
    image = await photo.read()
    try:
        items = ai.read_flyer(db.list_usuals(), image, photo.content_type or "image/jpeg")
    except ai.AINotAvailable:
        raise HTTPException(503, "Reading flyers needs the AI to be set up (see README).")
    db.add_flyer_items(store, items)
    return {"store": store, "items": db.flyer_items(store)}


@app.get("/api/flyers", dependencies=[Depends(household)])
def flyers():
    return db.flyer_items()


# ---------- shops and savings ----------

class ShopIn(BaseModel):
    list_id: int | None = None
    plan: str
    total: float
    saved: float = 0


@app.post("/api/shops", dependencies=[Depends(household)])
def add_shop(body: ShopIn):
    return {"id": db.add_shop(body.list_id, body.plan, body.total, max(0, body.saved))}


@app.delete("/api/shops/{sid}", dependencies=[Depends(household)])
def remove_shop(sid: int):
    db.delete_shop(sid)
    return {"ok": True}


@app.get("/api/savings", dependencies=[Depends(household)])
def savings():
    now = time.localtime()
    week_start = time.mktime((now.tm_year, now.tm_mon, now.tm_mday - now.tm_wday, 0, 0, 0, 0, 0, -1))
    month_start = time.mktime((now.tm_year, now.tm_mon, 1, 0, 0, 0, 0, 0, -1))
    shops = db.list_shops(time.time() - 120 * 86400)
    week = [x for x in shops if x["created"] >= week_start]
    month = [x for x in shops if x["created"] >= month_start]
    return {
        "budget": db.get_settings()["weekly_budget"],
        "week_spent": round(sum(x["total"] for x in week), 2),
        "month_spent": round(sum(x["total"] for x in month), 2),
        "month_saved": round(sum(x["saved"] for x in month), 2),
        "all_saved": round(sum(x["saved"] for x in shops), 2),
        "shops": shops[:30],
    }


# ---------- alerts ----------

@app.get("/api/push/key", dependencies=[Depends(household)])
def push_key():
    return {"key": push.public_key_b64()}


class SubIn(BaseModel):
    endpoint: str
    keys: dict


@app.post("/api/push/subscribe", dependencies=[Depends(household)])
def push_subscribe(sub: SubIn):
    db.add_push(sub.model_dump())
    return {"ok": True}


@app.post("/api/push/test", dependencies=[Depends(household)])
def push_test():
    n = push.notify_all("GroceryFBI alerts are on", "You'll hear when a usual item hits its lowest price.")
    return {"sent": n}


# ---------- the app itself ----------

app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(os.path.join(STATIC, "manifest.webmanifest"), media_type="application/manifest+json")


@app.get("/sw.js")
def service_worker():
    return FileResponse(os.path.join(STATIC, "sw.js"), media_type="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))
