"""GroceryFBI web app: run with `uvicorn app.main:app --host 0.0.0.0 --port 8000`."""

import hashlib
import hmac
import json
import os

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import ai, compare, db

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
    path = os.path.join(ROOT, "home.json")
    if not os.path.exists(path):
        raise HTTPException(500, "home.json is missing. Copy home.example.json to home.json and set your location.")
    s = json.load(open(path))
    return (s["lat"], s["lon"]), float(s.get("fuel_price_per_litre", 3.0))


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


# ---------- the app itself ----------

app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(os.path.join(STATIC, "manifest.webmanifest"), media_type="application/manifest+json")


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))
