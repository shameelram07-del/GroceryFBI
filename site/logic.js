// Matching, prices and shop planning. Pure functions: used by the app and by tests in Node.
(function (root) {
  const ROAD_FACTOR = 1.3;          // straight-line km x 1.3 is roughly the driving distance
  const SPLIT_MIN_SAVING = 2.0;     // only suggest a second stop if it saves at least this much

  const norm = s => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ').trim();
  const words = s => norm(s).split(/[^a-z0-9.&-]+/).filter(w => w.length > 1 || /\d/.test(w));

  function km(a, b) {
    const r = Math.PI / 180, la1 = a[0] * r, la2 = b[0] * r;
    const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
    return 6371 * 2 * Math.asin(Math.sqrt(h));
  }
  const roadKm = (...pts) => pts.slice(1).reduce((t, p, i) => t + km(pts[i], p), 0) * ROAD_FACTOR;

  // A store catalogue from the crawler -> fast lookup.
  function prepare(data) {
    const items = data.items.map(r => ({ id: r[0], name: r[1], price: r[2] / 100, special: r[3], deal: r[4], usual: r[5] / 100, key: ' ' + norm(r[1]) + ' ' }));
    return { ...data.store, id: data.store.key, updated: data.updated, items };
  }

  // Products whose name contains every "must" phrase and every search word.
  function candidates(store, usual) {
    const must = (usual.must || []).map(norm).filter(Boolean);
    const ws = words(usual.search || usual.name);
    return store.items.filter(p => must.every(m => p.key.includes(m)) && ws.every(w => p.key.includes(w)));
  }

  // Best product for a usual: closest name (fewest extra words), then most popular-looking (cheapest).
  function findPrice(store, usual) {
    const c = candidates(store, usual);
    if (!c.length) return null;
    const want = new Set(words(usual.search || usual.name));
    const extra = p => words(p.name).filter(w => !want.has(w)).length;
    c.sort((a, b) => extra(a) - extra(b) || a.price - b.price);
    return c[0];
  }

  // Loose search for the "check at the stores" screen.
  function search(store, query, limit = 6) {
    const ws = words(query);
    if (!ws.length) return [];
    const scored = store.items.map(p => [ws.filter(w => p.key.includes(w)).length, p]).filter(x => x[0] > 0);
    scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length);
    return scored.slice(0, limit).map(x => x[1]);
  }

  function dealOf(p) {
    if (!p || !p.usual) return null;
    if (p.deal === 2) return { kind: 'low', label: 'Lowest in 12 weeks', usual: p.usual };
    if (p.deal === 1) return { kind: 'good', label: `Real deal: usually $${p.usual.toFixed(2)}`, usual: p.usual };
    return p.special ? { kind: 'normal', label: 'Normal price', usual: p.usual } : null;
  }

  const fuelCost = (dist, car, fuel) => dist * car.l100 / 100 * fuel;
  const r2 = n => Math.round(n * 100) / 100;

  // stores: prepared catalogues. flyers: [{store:{id,name,lat,lon}, prices:{usualKey: {name, price}}}]
  // lines: [{usual, qty}] where usual has {key, name, search, must}
  function plan(lines, stores, flyers, home, car, fuel) {
    const table = {};
    for (const s of stores) {
      table[s.id] = {};
      for (const l of lines) table[s.id][l.usual.key] = findPrice(s, l.usual);
    }
    const found = (sid, k) => table[sid][k] || null;
    const known = lines.filter(l => stores.some(s => found(s.id, l.usual.key)));
    const notFound = lines.filter(l => !known.includes(l)).map(l => l.usual.name);
    const row = (sid, l, p, extra = {}) => ({ key: l.usual.key, name: l.usual.name, qty: l.qty, price: p.price, product: p.name, special: p.special || '', deal: dealOf(p), ...extra });

    const singles = stores.map(s => {
      const dist = roadKm(home, [s.lat, s.lon], home);
      let total = 0; const items = [], missing = [];
      for (const l of known) {
        let p = found(s.id, l.usual.key);
        if (!p) {
          const est = stores.map(o => found(o.id, l.usual.key)).filter(Boolean).sort((a, b) => a.price - b.price)[0];
          missing.push(l.usual.name);
          total += est.price * l.qty;
          items.push({ key: l.usual.key, name: l.usual.name, qty: l.qty, price: est.price, product: 'Not found here: price from another store', special: '', estimate: true });
          continue;
        }
        total += p.price * l.qty;
        items.push(row(s.id, l, p));
      }
      const f = fuelCost(dist, car, fuel);
      return { store: s, items, groceries: r2(total), missing, km: Math.round(dist * 10) / 10, fuel: r2(f), total: r2(total + f) };
    });
    if (!singles.length) return { error: 'No store prices yet.' };
    const best = singles.reduce((a, b) => b.total < a.total ? b : a);
    const worst = singles.reduce((a, b) => b.total > a.total ? b : a);

    const cands = [...stores];
    for (const fl of flyers) { table[fl.store.id] = fl.prices; cands.push(fl.store); }
    let split = null;
    for (let i = 0; i < cands.length; i++) for (let j = i + 1; j < cands.length; j++) {
      const a = cands[i], b = cands[j];
      const stops = { [a.id]: { store: a, items: [], groceries: 0 }, [b.id]: { store: b, items: [], groceries: 0 } };
      let ok = true;
      for (const l of known) {
        const opts = [a.id, b.id].map(sid => [sid, table[sid][l.usual.key]]).filter(o => o[1]);
        if (!opts.length) { ok = false; break; }
        const [sid, p] = opts.sort((x, y) => x[1].price - y[1].price)[0];
        stops[sid].items.push(row(sid, l, p));
        stops[sid].groceries += p.price * l.qty;
      }
      if (!ok || Object.values(stops).some(st => !st.items.length)) continue;
      const order = Object.values(stops).sort((x, y) => km(home, [x.store.lat, x.store.lon]) - km(home, [y.store.lat, y.store.lon]));
      const dist = roadKm(home, ...order.map(st => [st.store.lat, st.store.lon]), home);
      const groceries = order.reduce((t, st) => t + st.groceries, 0);
      const f = fuelCost(dist, car, fuel);
      const cand = { stops: order.map(st => ({ ...st, groceries: r2(st.groceries) })), groceries: r2(groceries), km: Math.round(dist * 10) / 10, fuel: r2(f), total: r2(groceries + f) };
      if (!split || cand.total < split.total) split = cand;
    }
    if (split && best.total - split.total < SPLIT_MIN_SAVING) split = null;
    if (split) split.saves = r2(best.total - split.total);

    return {
      best: best.store.id,
      saves_vs_dearest: singles.length > 1 ? r2(worst.total - best.total) : null,
      singles: singles.sort((a, b) => a.total - b.total),
      not_found: notFound,
      split,
    };
  }

  // Usuals on special or at a real low, best store for each.
  function specials(usuals, stores, flyers, limit = 8) {
    const out = [];
    for (const u of usuals) {
      let best = null;
      for (const s of stores) {
        const p = findPrice(s, u);
        if (p && (!best || p.price < best.price)) best = { ...p, store: s.name, flyer: false };
      }
      for (const fl of flyers) {
        const p = fl.prices[u.key];
        if (p && (!best || p.price < best.price)) best = { ...p, store: fl.store.name, special: 'Flyer', flyer: true };
      }
      if (!best) continue;
      const deal = best.flyer ? null : dealOf(best);
      if (best.special || (deal && deal.kind !== 'normal')) out.push({ key: u.key, name: u.name, price: best.price, store: best.store, special: best.special, deal });
    }
    const rank = { low: 0, good: 1, none: 2, normal: 3 };
    out.sort((a, b) => rank[a.deal ? a.deal.kind : 'none'] - rank[b.deal ? b.deal.kind : 'none']);
    return out.slice(0, limit);
  }

  // Offline reader for typed lists: one item per line or comma, matched by alias.
  function simpleRead(usuals, text) {
    const out = [];
    for (const raw of String(text || '').split(/[\n,]+/)) {
      let line = raw.replace(/^[\s\-*•]+|\s+$/g, '');
      if (!line) continue;
      let qty = 1;
      const m = line.match(/(?:^|\s)(?:x\s*(\d+)|(\d+)\s*x)(?:\s|$)/i) || line.match(/^(\d+)\s+/);
      if (m) { qty = +(m[1] || m[2]) || 1; line = line.replace(/(?:^|\s)(?:x\s*\d+|\d+\s*x)(?:\s|$)|^\d+\s+/i, ' ').trim(); }
      const k = norm(line);
      let keys = usuals.filter(u => u.aliases.map(norm).includes(k) || norm(u.name) === k).map(u => u.key);
      if (!keys.length) keys = usuals.filter(u => u.aliases.some(a => norm(a).includes(k))).map(u => u.key).slice(0, 3);
      out.push({ said: raw.trim(), qty, usual_keys: keys, new_item: keys.length ? '' : line.replace(/\b\w/g, c => c.toUpperCase()), search: keys.length ? '' : line });
    }
    return out;
  }

  const api = { norm, words, km, roadKm, prepare, candidates, findPrice, search, dealOf, plan, specials, simpleRead };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
