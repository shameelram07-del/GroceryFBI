"""Reads a shopping list (photo or text) and matches it to the household's usuals."""

import base64
import json
import re

import anthropic

MODEL = "claude-opus-5-5"

SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "said": {"type": "string", "description": "The item exactly as written on the list"},
                    "qty": {"type": "number", "description": "How many, from the list; 1 if not given"},
                    "usual_ids": {"type": "array", "items": {"type": "integer"},
                                  "description": "Ids of usual items this could mean. One id if clear, several if unsure, none if it is not a usual"},
                    "new_item": {"type": "string", "description": "For a non-usual item: a clean product name, else empty"},
                    "search": {"type": "string", "description": "For a non-usual item: a short supermarket search query, else empty"},
                },
                "required": ["said", "qty", "usual_ids", "new_item", "search"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["items"],
    "additionalProperties": False,
}

SYSTEM = """You read New Zealand household grocery lists, often handwritten photos, and match each line to the household's usual products.

Rules:
- One entry per line or item on the list. Ignore crossed-out items and doodles.
- Read quantities like "x2", "2 x", "two" or "3 cans". Default to 1.
- Match using the usual's name and aliases. NZ slang counts: spuds = potatoes, loo paper = toilet paper, "the good coffee" = the coffee usual.
- If an item fits exactly one usual, give that one id. If it fits two or more equally (for example "bread" with two bread usuals), give all of them so the family can choose.
- If it fits no usual, give no ids, a clean product name in new_item, and a short search query in search."""


class AINotAvailable(Exception):
    pass


def _catalog(usuals):
    return json.dumps([{"id": u["id"], "name": u["name"], "aliases": u["aliases"]} for u in usuals])


def read_list(usuals, text=None, image=None, media_type=None):
    """Returns a list of {said, qty, usual_ids, new_item, search}."""
    content = []
    if image:
        content.append({"type": "image", "source": {"type": "base64", "media_type": media_type,
                                                    "data": base64.standard_b64encode(image).decode()}})
    content.append({"type": "text", "text": f"Usual items:\n{_catalog(usuals)}\n\n"
                    + (f"The list:\n{text}" if text else "The list is in the photo above.")})
    try:
        client = anthropic.Anthropic()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=8000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            system=SYSTEM,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": content}],
        )
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError, TypeError) as e:
        raise AINotAvailable(str(e)) from e
    except anthropic.APIConnectionError as e:
        raise AINotAvailable(f"Could not reach the AI service: {e}") from e

    if response.stop_reason == "refusal":
        raise AINotAvailable("The AI declined to read this list.")
    text_out = next((b.text for b in response.content if b.type == "text"), "")
    return json.loads(text_out)["items"]


def simple_read(usuals, text):
    """Offline fallback for typed lists: one item per line or comma, matched by alias."""
    out = []
    for raw in re.split(r"[\n,]+", text or ""):
        line = raw.strip(" -*•\t").strip()
        if not line:
            continue
        qty = 1
        m = re.search(r"(?:^|\s)(?:x\s*(\d+)|(\d+)\s*x)(?:\s|$)", line, re.I) or re.match(r"^(\d+)\s+(.*)", line)
        if m:
            nums = [g for g in m.groups() if g and g.isdigit()]
            if nums:
                qty = int(nums[0])
            line = re.sub(r"(?:^|\s)(?:x\s*\d+|\d+\s*x)(?:\s|$)|^\d+\s+", " ", line, flags=re.I).strip()
        key = line.lower().replace("'", "")
        ids = [u["id"] for u in usuals
               if key in [a.lower().replace("'", "") for a in u["aliases"]] or key == u["name"].lower().replace("'", "")]
        if not ids:
            ids = [u["id"] for u in usuals if any(key in a.lower() for a in u["aliases"])][:3]
        out.append({"said": raw.strip(), "qty": qty, "usual_ids": ids,
                    "new_item": "" if ids else line.title(), "search": "" if ids else line})
    return out
