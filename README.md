# GroceryFBI

Finds the cheapest place to do the household grocery shop in Auckland.

## Price test

`price_test.py` looks up our usual items at the nearest Pak'nSave, New World and Woolworths and prints each basket total, plus the round-trip fuel cost from home.

```bash
python3 price_test.py
```

That uses Mum's Haval Jolion for fuel. For the Outlander:

```bash
python3 price_test.py me
```

Copy `home.example.json` to `home.json` and put in your home's latitude and longitude, and the fuel price. `home.json` is never committed, so your address stays private.

Notes:
- Prices are read live from the supermarkets' websites, so this can break if they change their sites.
- Woolworths blocks cloud servers; run the test from a home computer to include it.
- Driving distance is estimated as straight-line distance x 1.3.
