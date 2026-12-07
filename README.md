# GroceryFBI

A household grocery app for iPhone (add it to the Home Screen). Snap or type the shopping list, and it tells you where to shop cheapest, fuel included.

Runs free:

- **The app** is a static site on GitHub Pages (`site/`).
- **Prices** are crawled every 6 hours by GitHub Actions (`crawler/crawl.py`) for PAK'nSAVE Manukau and New World Papatoetoe. Price history lives on the `price-data` branch and is used to spot real deals. Woolworths blocks automatic checks, so it isn't included. DH Supermarket and other stores without a website use flyer photos.
- **Your lists, usuals, home and savings** live in a private repo you own, shared by the family's phones. Nothing private is in this public repo.
- **Reading photos** uses Claude with your own Anthropic key, stored only on each phone.

## Set up (once)

1. In this repo: Settings, Pages, Source: **GitHub Actions**. Then Actions, "Prices and app", Run workflow. The app appears at `https://<you>.github.io/GroceryFBI/`.
2. Create a **private** repo, for example `groceryfbi-data` (empty is fine).
3. Create a fine-grained token: GitHub Settings, Developer settings, Fine-grained tokens. Repository access: only `groceryfbi-data`. Permission: Contents, Read and write.
4. Get an Anthropic API key from console.anthropic.com.
5. Open the app on your phone, enter the repo, token and AI key. In Settings set your home, then tap **Send set-up link to Mum**.

## Add a store

Add it to `STORES` in `crawler/crawl.py` (Foodstuffs store id and location).

## Run locally

```bash
python3 crawler/crawl.py --hist hist --out site/data
```

```bash
cd site && python3 -m http.server 8000
```
