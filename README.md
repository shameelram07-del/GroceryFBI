# GroceryFBI

A household grocery app for the iPhone. Mum (or anyone) snaps a photo of the shopping list or types it, the app matches each item to the family's usual products, then checks live prices at the nearest Pak'nSave, New World and Woolworths and says where to shop, fuel included.

## What it does

- **Add a list:** a photo of a handwritten list, or typed text.
- **Matched to your usuals:** "milk" becomes your Anchor Blue Milk 2L, "spuds" becomes potatoes. It asks only when unsure ("bread: Vogel's or Molenberg?"). New items are remembered for next time.
- **Where to shop:** the cheapest single store, or a two-stop split when that saves at least $2, including petrol for whoever is driving.
- **Real deal or fake special:** every price is saved, so after two weeks the app can say "Lowest in 8 weeks" or "Normal price" (a special that isn't really cheaper).
- **Specials and alerts:** your usuals on special on the home screen, and an iPhone notification when one hits its lowest price in weeks. Prices refresh every 6 hours.
- **Flyer stores:** for stores with no online prices, like DH, add the store's address in Settings and snap its weekly flyer. Those specials are used in the split-shop suggestion for a week.
- **Savings and budget:** tap "Start shopping" on a result to record the shop. The Savings tab shows this week against your budget and what you've saved this month.
- **Usuals:** edit the words on the list, what to search for, and check what each store matches.

## Put it online (so it works anywhere)

Alerts on iPhone need the app on a proper `https://` address. The simplest option is [Fly.io](https://fly.io) (about US$3 a month for one small machine and a 1 GB disk).

1. Create a Fly.io account and install `flyctl`.
2. In this folder, change `app = "groceryfbi"` in `fly.toml` to a unique name.
3. Create the app and its disk:

```bash
fly apps create <your-app-name>
```

```bash
fly volumes create groceryfbi_data --region syd --size 1
```

4. Set the private settings (these stay off GitHub):

```bash
fly secrets set HOME_LAT=-36.98 HOME_LON=174.84 GROCERYFBI_PIN=<pick a PIN> ANTHROPIC_API_KEY=<your key>
```

5. Deploy:

```bash
fly deploy
```

Open `https://<your-app-name>.fly.dev` on each iPhone in Safari, tap Share, then **Add to Home Screen**. Open it from the Home Screen, go to Savings, Settings, and tap **Turn on alerts**.

Woolworths may block cloud servers like Fly.io. If it shows "not reachable" in Settings, the other way is to run the app on a home computer that stays on and give it an `https://` address with a free tunnel such as Tailscale Funnel or Cloudflare Tunnel.

## Run it on a home computer

You need Python 3.10 or newer.

```bash
pip install -r requirements.txt
```

```bash
cp home.example.json home.json
```

Edit `home.json` with your home's latitude and longitude (or set `HOME_LAT` and `HOME_LON`). It's never committed, so the address stays off GitHub.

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

## Tests

```bash
python3 -m pytest tests
```

## Notes

- Prices come from the supermarkets' own websites and can break if they change. Prices are cached for 6 hours.
- Woolworths blocks cloud servers, so it only shows up when the app runs from a home connection.
- Driving distance is estimated as straight-line distance x 1.3. Fuel use: Mum's Haval Jolion 8.1 L/100km, Outlander 8.0 L/100km (in `app/main.py`).

## Files

- `app/main.py` – web server and API
- `app/prices.py` – live price lookups for each chain
- `app/compare.py` – one-store and split-shop maths, fuel
- `app/ai.py` – reads the list with Claude
- `app/db.py` – usual items, lists, prices and price history, savings (SQLite)
- `app/deals.py` – real deal or normal price, from price history
- `app/jobs.py` – refreshes prices every 6 hours and sends alerts
- `app/push.py` – iPhone alerts (Web Push)
- `app/static/` – the iPhone screens
