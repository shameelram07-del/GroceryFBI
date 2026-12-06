# GroceryFBI

A household grocery app for the iPhone. Mum (or anyone) snaps a photo of the shopping list or types it, the app matches each item to the family's usual products, then checks live prices at the nearest Pak'nSave, New World and Woolworths and says where to shop, fuel included.

## What it does

- **Add a list:** a photo of a handwritten list, or typed text.
- **Matched to your usuals:** "milk" becomes your Anchor Blue Milk 2L, "spuds" becomes potatoes. It asks only when unsure ("bread: Vogel's or Molenberg?"). New items are remembered for next time.
- **Where to shop:** the cheapest single store, or a two-stop split when that saves at least $2, including petrol for whoever is driving.
- **Specials:** your usual items on special this week, on the home screen.

## Run it on a home computer

You need Python 3.10 or newer.

```bash
pip install -r requirements.txt
```

```bash
cp home.example.json home.json
```

Edit `home.json` with your home's latitude and longitude and the fuel price. It's never committed, so the address stays off GitHub.

Start the app:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

On an iPhone on the same Wi-Fi, open Safari at `http://<computer's IP address>:8000`, tap Share, then **Add to Home Screen**.

### Household PIN

To stop anyone else on the network using it, set a PIN before starting:

```bash
export GROCERYFBI_PIN=1234
```

### Reading photos (AI)

Photos are read by Claude. Sign in once on the computer that runs the app:

```bash
ant auth login   # or set ANTHROPIC_API_KEY
```

Without it, typed lists still work using simple word matching, and photos show a message saying the AI isn't set up. Each list costs a few cents to read.

## Notes

- Prices come from the supermarkets' own websites and can break if they change. Prices are cached for 6 hours.
- Woolworths blocks cloud servers, so it only shows up when the app runs from a home connection.
- Driving distance is estimated as straight-line distance x 1.3. Fuel use: Mum's Haval Jolion 8.1 L/100km, Outlander 8.0 L/100km (in `app/main.py`).

## Files

- `app/main.py` – web server and API
- `app/prices.py` – live price lookups for each chain
- `app/compare.py` – one-store and split-shop maths, fuel
- `app/ai.py` – reads the list with Claude
- `app/db.py` – usual items, lists and cached prices (SQLite)
- `app/static/` – the iPhone screens
