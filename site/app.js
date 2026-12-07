{
const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n).toFixed(2);
const ICON = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  cam: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};
const CARS = { mum: { name: "Mum's Jolion", l100: 8.1 }, me: { name: 'My Outlander', l100: 8.0 } };
const MODEL = 'claude-opus-5-5';
const DATA_FILE = 'household.json';

// ---------- this phone's own settings ----------
const local = {
  get(k, d) { try { const v = localStorage.getItem('gfbi-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gfbi-' + k, JSON.stringify(v)); } catch {} },
};

// ---------- household data: a private GitHub repo shared by the family's phones ----------
const SEED = [
  ['Anchor Blue Milk 2L', 'anchor blue milk 2l', ['anchor', 'blue milk', '2l'], ['milk', 'blue milk'], 2],
  ["Vogel's Original bread", 'vogels original mixed grain', ['vogel', 'original'], ['bread', 'vogels', 'toast bread'], 1],
  ['Molenberg bread', 'molenberg original', ['molenberg'], ['bread', 'molenberg'], 1],
  ['Anchor Butter 500g', 'anchor butter 500g', ['anchor', 'butter', '500g'], ['butter'], 1],
  ['Mainland Tasty cheese 1kg', 'mainland tasty cheese 1kg', ['mainland', 'tasty', '1kg'], ['cheese', 'tasty cheese'], 1],
  ["Wattie's Baked Beans 420g", 'watties baked beans tomato sauce 420g', ['watties', 'baked beans', '420g'], ['beans', 'baked beans'], 3],
  ['Bananas (per kg)', 'bananas', ['bananas', 'kg'], ['bananas', 'banana'], 1],
  ['Skinless chicken breast (per kg)', 'skinless chicken breast', ['skinless chicken breast', 'kg'], ['chicken', 'chicken breast'], 1],
  ['White washed potatoes (per kg)', 'white washed potatoes', ['white washed potatoes', 'kg'], ['potatoes', 'spuds'], 2],
  ['Free range eggs 12 pack', 'free range eggs 12', ['free range', 'eggs', '12'], ['eggs'], 1],
  ['Purex toilet paper 24 pack', 'purex soft white toilet 24', ['purex', '24'], ['toilet paper', 'loo paper', 'toilet roll'], 1],
  ['Weet-Bix 1.2kg', 'sanitarium weet-bix 1.2kg', ['weet-bix', '1.2kg'], ['weetbix', 'weet-bix', 'cereal'], 1],
  ["Whittaker's Creamy Milk 250g", 'whittakers creamy milk chocolate 250g', ['whittakers creamy milk', '250g'], ['chocolate', 'whittakers'], 1],
  ['Coca-Cola 1.5L', 'coca-cola 1.5l', ['coca-cola', '1.5l'], ['coke'], 1],
].map(([name, search, must, aliases, qty], i) => ({ key: 'u' + (i + 1), name, search, must, aliases, qty }));

const newDoc = () => ({
  v: 1, usuals: SEED, list: null, shops: [], flyers: [],
  settings: { fuel: 3.0, budget: 250, home: null,
    flyer_stores: [{ name: 'DH Supermarket', lat: -36.9792931, lon: 174.8510423, address: 'Station Road, Papatoetoe' }] },
});

function toB64(str) { const bytes = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(b) { const s = atob(b.replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); }

const Data = {
  cfg() { return local.get('repo', null); },
  async gh(method, body) {
    const c = this.cfg();
    const r = await fetch(`https://api.github.com/repos/${c.repo}/contents/${DATA_FILE}`, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 404 && method === 'GET') return null;
    if (r.status === 401 || r.status === 403) throw new Error('The shared data key was refused. Check it in Settings.');
    if (!r.ok) { const e = new Error(`Sync failed (${r.status}).`); e.status = r.status; throw e; }
    return r.json();
  },
  async load() {
    if (!this.cfg()) return local.get('doc', null) || newDoc();
    const f = await this.gh('GET');
    if (!f) return newDoc();
    this.sha = f.sha;
    const doc = JSON.parse(fromB64(f.content));
    local.set('doc', doc);
    return doc;
  },
  // Apply a change to the latest copy and save it. Retries if another phone saved first.
  async change(fn) {
    if (!this.cfg()) { const d = local.get('doc', null) || newDoc(); fn(d); local.set('doc', d); return d; }
    for (let n = 0; n < 4; n++) {
      const f = await this.gh('GET');
      const doc = f ? JSON.parse(fromB64(f.content)) : newDoc();
      fn(doc);
      try {
        const r = await this.gh('PUT', { message: 'Update household data', content: toB64(JSON.stringify(doc, null, 1)), ...(f ? { sha: f.sha } : {}) });
        this.sha = r.content.sha; local.set('doc', doc); return doc;
      } catch (e) { if (e.status !== 409 && e.status !== 422) throw e; }
    }
    throw new Error('Another phone kept saving at the same time. Try again.');
  },
};

// ---------- prices (crawled by GitHub Actions into data/) ----------
const Prices = {
  stores: null,
  async load() {
    if (this.stores) return this.stores;
    const idx = await (await fetch('data/stores.json', { cache: 'no-cache' })).json();
    const out = await Promise.all(idx.stores.map(s => fetch(`data/${s.key}.json`, { cache: 'no-cache' }).then(r => r.json()).then(Logic.prepare).catch(() => null)));
    this.stores = out.filter(Boolean);
    return this.stores;
  },
};

function flyerSets(doc) {
  const now = Date.now();
  return (doc.settings.flyer_stores || []).map(fs => {
    const prices = {};
    for (const f of doc.flyers || []) {
      if (f.store !== fs.name || f.expires < now || !f.usual_key) continue;
      if (!prices[f.usual_key] || f.price < prices[f.usual_key].price) prices[f.usual_key] = { name: f.product, price: f.price, special: 'Flyer' };
    }
    return { store: { id: 'flyer:' + fs.name, name: fs.name, lat: fs.lat, lon: fs.lon, chain: 'Flyer' }, prices };
  }).filter(f => Object.keys(f.prices).length && f.store.lat != null);
}

// ---------- AI (Claude), called straight from the phone with this household's key ----------
const LIST_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['said', 'qty', 'usual_keys', 'new_item', 'search'],
    properties: {
      said: { type: 'string', description: 'The item exactly as written on the list' },
      qty: { type: 'number', description: 'How many, from the list; 1 if not given' },
      usual_keys: { type: 'array', items: { type: 'string' }, description: 'Keys of usual items this could mean. One if clear, several if unsure, none if not a usual' },
      new_item: { type: 'string', description: 'For a non-usual item: a clean product name, else empty' },
      search: { type: 'string', description: 'For a non-usual item: 2-4 words to find it in a supermarket, else empty' },
    } } } },
};
const LIST_SYSTEM = `You read New Zealand household grocery lists, often handwritten photos, and match each line to the household's usual products.

Rules:
- One entry per line or item on the list. Ignore crossed-out items and doodles.
- Read quantities like "x2", "2 x", "two" or "3 cans". Default to 1.
- Match using the usual's name and aliases. NZ slang counts: spuds = potatoes, loo paper = toilet paper.
- If an item fits exactly one usual, give that one key. If it fits two or more equally (for example "bread" with two bread usuals), give all of them so the family can choose.
- If it fits no usual, give no keys, a clean product name in new_item, and a short search in search.`;
const FLYER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items'],
  properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['product', 'price', 'usual_key'],
    properties: {
      product: { type: 'string', description: 'Product as printed, with brand and size' },
      price: { type: 'number', description: 'Price in NZ dollars for one unit or per kg as printed' },
      usual_key: { type: 'string', description: 'Key of the usual item this is, or empty if none' },
    } } } },
};
const FLYER_SYSTEM = `You read New Zealand supermarket specials flyers and mailers.

Rules:
- One entry per product with a clear price. Skip items with no readable price.
- "2 for $5" means $2.50 each. "$3.99 kg" is a per-kg price.
- Match to a usual item only when it is clearly the same product (same brand and similar size). Otherwise usual_key is empty.`;

async function askClaude(system, schema, content, maxTokens) {
  const key = local.get('aikey', '');
  if (!key) throw new Error('No AI key on this phone. Add it in Settings, or type the list and use "Read without AI".');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, fallbacks: 'default', system,
      output_config: { effort: 'low', format: { type: 'json_schema', schema } }, messages: [{ role: 'user', content }] }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('The AI key was refused. Check it in Settings.');
  if (!r.ok) throw new Error((body.error && body.error.message) || `The AI could not be reached (${r.status}).`);
  if (body.stop_reason === 'refusal') throw new Error('The AI declined to read this. Try typing it instead.');
  const t = (body.content || []).find(b => b.type === 'text');
  return JSON.parse(t ? t.text : '{"items":[]}').items;
}
const catalog = us => JSON.stringify(us.map(u => ({ key: u.key, name: u.name, aliases: u.aliases })));
const imgBlock = img => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } });

// ---------- state ----------
const S = { doc: null, plan: null, view: 'home', mode: 'one', car: local.get('car', 'mum'), sender: local.get('sender', 'Mum'), photo: null, error: '', msg: '' };
const usualByKey = k => S.doc.usuals.find(u => u.key === k);

function go(view) {
  S.view = view; S.error = ''; S.msg = '';
  $tabs.hidden = view === 'setup';
  const tab = { match: 'add', result: 'add', editusual: 'usuals', settings: 'savings' }[view] || view;
  $tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.go === tab));
  render();
  window.scrollTo(0, 0);
}
$tabs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.go); });

function header(title, sub, back) {
  return `<div class="row">${back ? `<button class="back" data-act="go" data-to="${back}" aria-label="Back">${ICON.back}</button>` : ''}
    <div class="grow"><h1 style="font-size:${back ? 24 : 30}px">${esc(title)}</h1>${sub ? `<p class="mute">${esc(sub)}</p>` : ''}</div></div>`;
}
const dealTag = d => d ? `<span class="deal ${esc(d.kind)}">${esc(d.label)}</span>` : '';
const errBox = () => (S.error ? `<div class="error">${esc(S.error)}</div>` : '') + (S.msg ? `<div class="note">${esc(S.msg)}</div>` : '');
const ago = iso => { const h = Math.round((Date.now() - new Date(iso)) / 3600000); return h < 1 ? 'just now' : h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`; };

const views = {
  setup() {
    const c = Data.cfg() || {};
    return `<h1>Set up this phone</h1>
      <p class="mute">Everything here stays on this phone. Ask whoever set up GroceryFBI for the set-up link to skip this.</p>
      <form data-form="setup" class="card">
        <label for="s-repo">Shared data repo</label><input type="text" id="s-repo" placeholder="yourname/groceryfbi-data" value="${esc(c.repo || '')}" autocapitalize="off" autocorrect="off">
        <label for="s-token">Shared data key (GitHub token)</label><input type="password" id="s-token" value="${esc(c.token || '')}" autocomplete="off">
        <label for="s-ai">AI key (Anthropic, for reading photos)</label><input type="password" id="s-ai" value="${esc(local.get('aikey', ''))}" autocomplete="off">
        <button class="btn dark">Save</button></form>
      ${errBox()}
      <button class="btn line" data-act="skipsetup">Skip: use on this phone only</button>`;
  },

  home() {
    const l = S.doc.list, p = S.plan;
    let hero;
    if (l && p && !p.error) {
      const best = p.singles.find(x => x.store.id === p.best);
      hero = `<div class="hero"><div class="row"><div class="avatar">${esc(l.sender[0] || '?')}</div>
        <div><b>${esc(l.sender)} sent a list</b><p class="sub small">${l.items.filter(i => !i.skip).length} items · ${esc(new Date(l.created).toLocaleString('en-NZ', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</p></div></div>
        <div class="row" style="align-items:baseline;flex-wrap:wrap"><span class="big">${money(best.total)}</span><span class="sub">at ${esc(best.store.name)}</span></div>
        <p class="sub">${p.saves_vs_dearest ? `${money(p.saves_vs_dearest)} cheaper than the dearest store, fuel included.` : 'Groceries plus fuel.'}${p.split ? ` Split the shop and save another ${money(p.split.saves)}.` : ''}</p>
        <button class="btn gold" data-act="go" data-to="result">See where to shop</button></div>`;
    } else if (l) {
      hero = `<div class="hero"><div class="row"><div class="avatar">${esc(l.sender[0] || '?')}</div><div><b>${esc(l.sender)}'s list is ready</b><p class="sub small">${l.items.filter(i => !i.skip).length} items · ${esc(new Date(l.created).toLocaleString('en-NZ', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</p></div></div>
        <button class="btn gold" data-act="go" data-to="match">Check and compare</button></div>`;
    } else {
      hero = `<div class="hero"><b>No list yet</b><p class="sub">Snap a photo of the shopping list or type it in, and GroceryFBI finds the cheapest place to shop.</p></div>`;
    }
    return `${header("This week's shop", 'Kia ora')}${hero}${errBox()}
      <button class="btn line" data-act="go" data-to="add" style="justify-content:flex-start;padding:0 16px">${ICON.cam}<span class="grow" style="text-align:left">Add a list: photo or type</span></button>
      <div><div class="row between"><h2>Your usuals on special</h2><button class="linkish small mute" data-act="refresh">Refresh</button></div><div class="list" id="specials"><p class="mute" style="padding:12px 0">Checking prices…</p></div></div>
      <p class="small mute" id="updated"></p>`;
  },

  add() {
    return `${header('Add a list', S.doc.list ? 'This replaces the current list' : '', 'home')}
      <div><label>Who's it from?</label><div class="seg light" style="margin-top:6px">
        ${['Mum', 'Me'].map(s => `<button data-act="sender" data-v="${s}" class="${S.sender === s ? 'on' : ''}">${s}</button>`).join('')}</div></div>
      <label class="photo" for="photo">${S.photo ? `<img src="${S.photo.url}" alt="The list photo">` : `${ICON.cam}<span>Take or choose a photo</span><span class="small">Handwriting is fine</span>`}
        <input type="file" id="photo" accept="image/*"></label>
      <div><label for="text">Or type it</label><textarea id="text" style="margin-top:6px" placeholder="milk x2&#10;bread&#10;spuds&#10;loo paper">${esc(local.get('draft', ''))}</textarea></div>
      ${errBox()}
      <button class="btn dark" data-act="read">${Data.cfg() ? 'Read and send the list' : 'Read the list'}</button>
      ${local.get('aikey', '') ? '' : '<button class="btn line" data-act="readsimple">Read without AI (typed lists)</button>'}`;
  },

  match() {
    const l = S.doc.list;
    if (!l) return header('Nothing to check', '', 'home');
    const qs = l.items.filter(i => i.options.length > 1 && !i.skip);
    const open = qs.filter(i => !i.usual_key).length;
    return `${header('Matched to your usuals', `${l.items.filter(i => !i.skip).length} items${open ? ` · ${open} question${open > 1 ? 's' : ''}` : ''}`, 'home')}
      ${qs.map(i => `<div class="ask"><b>"${esc(i.said)}": which one?</b><div class="choices">
        ${i.options.map(k => usualByKey(k)).filter(Boolean).map(o => `<button class="choice ${i.usual_key === o.key ? 'on' : ''}" data-act="pick" data-i="${l.items.indexOf(i)}" data-k="${esc(o.key)}">${esc(o.name)}</button>`).join('')}
        </div></div>`).join('')}
      <div class="list">${l.items.map((i, n) => i.skip ? '' : `<div class="item">
        <span class="name">${esc((usualByKey(i.usual_key) || {}).name || i.new_item || 'Choose above')}${!i.usual_key && i.options.length < 2 ? '<span class="tag" style="background:#e8f3ec;color:#0b4d30">NEW</span>' : ''}<br><span class="small mute">Wrote: ${esc(i.said)}</span></span>
        <div class="qty"><button data-act="qty" data-i="${n}" data-d="-1" aria-label="Less">−</button><span>${i.qty}</span><button data-act="qty" data-i="${n}" data-d="1" aria-label="More">+</button></div>
        <button class="x" data-act="skip" data-i="${n}" aria-label="Remove">×</button></div>`).join('')}</div>
      ${errBox()}
      <button class="btn dark" data-act="plan" ${open ? 'disabled' : ''}>${open ? 'Answer the question above' : 'Find the cheapest shop'}</button>`;
  },

  result() {
    const p = S.plan;
    if (!p || p.error) return `${header('No result yet', p && p.error, 'home')}`;
    const best = p.singles.find(x => x.store.id === p.best);
    const split = p.split;
    const mode = split ? S.mode : 'one';
    const max = Math.max(...p.singles.map(s => s.total));
    const heroTop = mode === 'one'
      ? `<h1 style="font-size:32px">Go to ${esc(best.store.name)}</h1>
         <div class="row" style="align-items:baseline;flex-wrap:wrap"><span class="big" style="color:var(--gold)">${money(best.total)}</span>
         <span class="sub">${money(best.groceries)} + ${money(best.fuel)} fuel</span></div>`
      : `<h1 style="font-size:32px">Two stops, ${money(split.total)}</h1><span class="sub">${money(split.saves)} less than one shop · ${split.km} km round trip</span>`;
    const singlesHtml = p.singles.map(s => `<div class="bar">
        <div class="row between"><b>${esc(s.store.name)}</b><span class="price">${money(s.total)}</span></div>
        <div class="track"><div class="fill ${s.store.id === p.best ? 'best' : ''}" style="width:${(s.total / max * 100).toFixed(1)}%"></div></div>
        <span class="small mute">${money(s.groceries)} groceries · ${s.km} km · ${money(s.fuel)} fuel${s.missing.length ? ` · doesn't stock ${esc(s.missing.join(', '))} (priced from elsewhere)` : ''}</span></div>`).join('');
    const itemRows = items => items.map(i => `<div class="item"><span class="name">${esc(i.name)}<br><span class="small mute">${esc(i.product)}</span>${dealTag(i.deal)}</span>
      <span class="small mute">${i.qty}×</span><span class="price"${i.estimate ? ' style="color:var(--mute)"' : ''}>${money(i.price * i.qty)}${i.special ? `<span class="tag">${esc(i.special)}</span>` : ''}</span></div>`).join('');
    const body = mode === 'one'
      ? `<h2>The same list at each store</h2>${singlesHtml}
         ${split ? `<div class="ask"><span><b>Tip:</b> split between ${esc(split.stops.map(s => s.store.name).join(' and '))} to save another ${money(split.saves)}, fuel included.</span></div>` : ''}
         <details class="card"><summary><b>Item prices at ${esc(best.store.name)}</b></summary><div class="list">${itemRows(best.items)}</div></details>`
      : split.stops.map((st, n) => `<div class="card"><div class="row between"><b>${n + 1}. ${esc(st.store.name)}</b><span class="price">${money(st.groceries)}</span></div>
          <div class="list">${itemRows(st.items)}</div></div>`).join('');
    return `<div class="hero" style="margin:calc(-20px - env(safe-area-inset-top,0px)) -20px 0;border-radius:0 0 24px 24px;padding:calc(env(safe-area-inset-top,0px) + 20px) 20px 22px">
        <div class="row"><button class="back" style="background:rgba(255,255,255,.12);color:#fff" data-act="go" data-to="match" aria-label="Back">${ICON.back}</button>
        <span class="sub">${esc(S.doc.list.sender)}'s list · ${S.doc.list.items.filter(i => !i.skip).length} items</span></div>
        ${split ? `<div class="seg"><button data-act="mode" data-v="one" class="${mode === 'one' ? 'on' : ''}">One store</button><button data-act="mode" data-v="split" class="${mode === 'split' ? 'on' : ''}">Split shop</button></div>` : ''}
        ${heroTop}</div>
      <div><label>Who's driving?</label><div class="seg light" style="margin-top:6px">
        ${Object.entries(CARS).map(([k, c]) => `<button data-act="car" data-v="${k}" class="${S.car === k ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div></div>
      ${body}
      ${p.not_found.length ? `<p class="small mute">Not found at any store: ${esc(p.not_found.join(', '))}. Check the name under Usuals.</p>` : ''}
      <p class="small mute">Woolworths isn't included: it blocks automatic price checks. Prices are from each store's website, checked a few times a day. Distances are estimates.</p>
      ${errBox()}
      ${S.shopped === S.plan ? '<div class="note">Added to your savings.</div>' : `<button class="btn green" data-act="shop">Start shopping: ${mode === 'one' ? esc(best.store.name) : 'split shop'}</button>`}`;
  },

  usuals() {
    return `${header('Your usuals', 'What the app turns list words into')}
      <form data-form="usual" class="card"><label for="uname">Add a usual</label>
        <input type="text" id="uname" placeholder="e.g. Pams Greek Yoghurt 1kg" required>
        <input type="text" id="ualias" placeholder="Words on the list, e.g. yoghurt, yogurt">
        <button class="btn dark">Add</button></form>
      ${errBox()}
      <div class="list">${[...S.doc.usuals].sort((a, b) => a.name.localeCompare(b.name)).map(u => `<div class="item"><button class="name linkish" data-act="editusual" data-k="${esc(u.key)}">${esc(u.name)}<br><span class="small mute">${esc(u.aliases.join(', '))}</span></button>
        <button class="x" data-act="delusual" data-k="${esc(u.key)}" aria-label="Remove ${esc(u.name)}">×</button></div>`).join('')}</div>`;
  },

  editusual() {
    const u = usualByKey(S.editKey);
    if (!u) return header('Item not found', '', 'usuals');
    const stores = Prices.stores || [];
    return `${header('Edit usual', 'Change how it is found at the stores', 'usuals')}
      <form data-form="editusual" class="card">
        <label for="e-name">Name</label><input type="text" id="e-name" value="${esc(u.name)}" required>
        <label for="e-alias">Words on the list</label><input type="text" id="e-alias" value="${esc(u.aliases.join(', '))}">
        <label for="e-search">Search the stores for</label><input type="text" id="e-search" value="${esc(u.search)}" required>
        <label for="e-must">Product name must include</label><input type="text" id="e-must" value="${esc(u.must.join(', '))}" placeholder="e.g. anchor, 2l">
        <label for="e-qty">Usual amount</label><input type="number" id="e-qty" min="0.5" step="0.5" value="${u.qty}">
        <button class="btn dark">Save</button></form>
      ${errBox()}
      <h2>At the stores</h2>
      ${stores.map(s => { const m = Logic.findPrice(s, u); const others = Logic.search(s, u.search, 6).filter(o => !m || o.id !== m.id).slice(0, 4);
        return `<div class="card"><b>${esc(s.name)}</b>
        ${m ? `<div class="row between"><span>${esc(m.name)}</span><span class="price">${money(m.price)}</span></div>` : '<span class="small" style="color:var(--red)">No match. Pick one below or change the words above.</span>'}
        ${others.map(o => `<div class="row between small"><span class="mute grow">${esc(o.name)} · ${money(o.price)}</span><button class="choice" style="height:36px" data-act="useproduct" data-name="${esc(o.name)}">Use</button></div>`).join('')}</div>`; }).join('')}`;
  },

  savings() {
    const shops = S.doc.shops || [], now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
    const sum = (xs, f) => xs.reduce((t, x) => t + x[f], 0);
    const month = shops.filter(s => s.created >= monthStart), week = shops.filter(s => s.created >= weekStart);
    const budget = S.doc.settings.budget, spent = sum(week, 'total');
    const pct = budget ? Math.min(100, spent / budget * 100) : 0, over = budget && spent > budget;
    return `${header('Savings', 'From shops you started in the app')}
      <div class="hero"><span class="sub">Saved this month</span><span class="big" style="color:var(--gold)">${money(sum(month, 'saved'))}</span>
        <span class="sub">${money(sum(month, 'total'))} spent this month · ${money(sum(shops, 'saved'))} saved in total</span></div>
      <div class="card"><div class="row between"><b>This week</b><span class="price">${money(spent)} of ${money(budget)}</span></div>
        <div class="track"><div class="fill ${over ? '' : 'best'}" style="width:${pct.toFixed(1)}%;${over ? 'background:var(--red)' : ''}"></div></div>
        <span class="small mute">${over ? `${money(spent - budget)} over the weekly budget` : `${money(budget - spent)} left this week`}</span></div>
      ${errBox()}
      <h2>Recent shops</h2>
      <div class="list">${shops.length ? [...shops].reverse().slice(0, 30).map(x => `<div class="item"><span class="name">${esc(x.plan)}<br><span class="small mute">${esc(new Date(x.created).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' }))} · saved ${money(x.saved)}</span></span>
        <span class="price">${money(x.total)}</span><button class="x" data-act="delshop" data-id="${esc(x.id)}" aria-label="Remove this shop">×</button></div>`).join('') : '<p class="mute">No shops yet. Tap "Start shopping" on a result to record one.</p>'}</div>
      <button class="btn line" data-act="go" data-to="settings">Settings, home and flyers</button>`;
  },

  settings() {
    const st = S.doc.settings, home = st.home;
    const flyers = (S.doc.flyers || []).filter(f => f.expires > Date.now());
    return `${header('Settings', '', 'savings')}
      ${errBox()}
      <div class="card"><b>Home</b>
        <span class="small mute">Used to work out distance and fuel. Saved in your private household data, never in the public app.</span>
        ${home ? `<span class="small">Set: ${esc(home.label || 'your location')}</span>` : '<span class="small" style="color:var(--red)">Not set yet</span>'}
        <button class="btn line" data-act="homegps">Use this phone's location (do this at home)</button>
        <form data-form="home" class="row" style="flex-wrap:wrap"><input type="text" id="h-addr" placeholder="Or type street and suburb" required><button class="btn line">Find</button></form></div>
      <form data-form="settings" class="card">
        <label for="s-fuel">Petrol price ($ per litre)</label><input type="number" id="s-fuel" step="0.01" min="0.5" value="${st.fuel}">
        <label for="s-budget">Weekly grocery budget ($)</label><input type="number" id="s-budget" step="5" min="0" value="${st.budget}">
        <button class="btn dark">Save</button></form>
      <div class="card"><b>Flyer stores</b>
        <span class="small mute">For stores without online prices, like DH. Snap the specials flyer each week; prices count for 7 days.</span>
        ${st.flyer_stores.map(f => `<div class="row between small"><span class="grow">${esc(f.name)}${home ? ` · ${Logic.roadKm([home.lat, home.lon], [f.lat, f.lon]).toFixed(1)} km` : ''}</span><button class="x" data-act="delflyerstore" data-name="${esc(f.name)}" aria-label="Remove ${esc(f.name)}">×</button></div>`).join('')}
        <form data-form="flyerstore" class="row" style="flex-wrap:wrap">
          <input type="text" id="f-name" placeholder="Store name" required>
          <input type="text" id="f-addr" placeholder="Street and suburb" required>
          <button class="btn line">Add store</button></form>
        ${st.flyer_stores.length ? `<label for="f-store">Upload a flyer</label><select id="f-store" style="font:inherit;font-size:16px;padding:12px;border-radius:14px;border:1.5px solid #d9e0db">${st.flyer_stores.map(f => `<option>${esc(f.name)}</option>`).join('')}</select>
          <label class="photo" for="flyerphoto" style="min-height:90px">${ICON.cam}<span>Photo of this week's flyer</span><input type="file" id="flyerphoto" accept="image/*"></label>` : ''}
        ${flyers.length ? `<details><summary class="small"><b>${flyers.length} flyer specials this week</b></summary><div class="list">${flyers.map(f => `<div class="item small"><span class="name">${esc(f.product)}<br><span class="mute">${esc(f.store)}${f.usual_key ? ' · matches a usual' : ''}</span></span><span class="price">${money(f.price)}</span></div>`).join('')}</div></details>` : ''}
      </div>
      <div class="card"><b>This phone</b>
        <span class="small mute">${Data.cfg() ? `Shares lists through ${esc(Data.cfg().repo)}.` : 'Not sharing: lists stay on this phone.'} ${local.get('aikey', '') ? 'AI key added.' : 'No AI key.'}</span>
        <button class="btn line" data-act="go" data-to="setup">Change keys</button>
        ${Data.cfg() ? '<button class="btn green" data-act="sharelink">Send set-up link to Mum</button><span class="small mute">The link holds your keys. Only send it to family, by text or iMessage.</span>' : ''}</div>
      <div class="card"><b>Prices</b>${(Prices.stores || []).map(s => `<span class="small">${esc(s.name)}: ${s.items.length.toLocaleString()} products, ${esc(ago(s.updated))}</span>`).join('') || '<span class="small mute">Loading…</span>'}
        <span class="small mute">Woolworths blocks automatic checks, so it isn't included.</span></div>`;
  },
};

function render() {
  $app.innerHTML = views[S.view]();
  if (S.view === 'home') drawSpecials();
}

async function drawSpecials() {
  const el = document.getElementById('specials');
  try {
    const stores = await Prices.load();
    if (!document.getElementById('specials')) return;
    const list = Logic.specials(S.doc.usuals, stores, flyerSets(S.doc));
    el.innerHTML = list.length ? list.map(s => `<div class="item"><span class="name">${esc(s.name)}<br><span class="small mute">${esc(s.store)}</span>${dealTag(s.deal)}</span>
      <span class="price" style="color:${s.deal && s.deal.kind === 'normal' ? 'var(--ink)' : 'var(--green)'}">${money(s.price)}${s.special ? `<span class="tag">${esc(s.special)}</span>` : ''}</span></div>`).join('')
      : '<p class="mute" style="padding:12px 0">None of your usuals are on special right now.</p>';
    const oldest = stores.map(s => s.updated).sort()[0];
    if (oldest) document.getElementById('updated').textContent = `Prices checked ${ago(oldest)}.`;
  } catch (e) { el.innerHTML = '<p class="mute" style="padding:12px 0">Prices aren\'t available yet.</p>'; }
}

function busy(btn, on, label) {
  if (!btn) return;
  btn.disabled = on;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spinner"></span>${label}`; }
  else if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
}

async function save(fn) {
  try { S.doc = await Data.change(fn); return true; }
  catch (e) { S.error = e.message; render(); return false; }
}

async function makePlan() {
  const home = S.doc.settings.home;
  if (!home) return { error: 'Set your home first (Savings, Settings).' };
  const stores = await Prices.load();
  const lines = [];
  for (const i of S.doc.list.items) {
    if (i.skip) continue;
    const u = usualByKey(i.usual_key);
    if (u) lines.push({ usual: u, qty: i.qty });
    else if (i.search || i.new_item) lines.push({ usual: { key: 'new:' + (i.search || i.new_item), name: i.new_item || i.said, search: i.search || i.new_item, must: [] }, qty: i.qty });
  }
  return Logic.plan(lines, stores, flyerSets(S.doc), [home.lat, home.lon], CARS[S.car], S.doc.settings.fuel);
}

function newList(items) {
  return { id: Date.now().toString(36), created: Date.now(), sender: S.sender,
    items: items.map(i => ({ said: i.said, qty: i.qty || 1, options: i.usual_keys.filter(k => usualByKey(k)), usual_key: i.usual_keys.length === 1 && usualByKey(i.usual_keys[0]) ? i.usual_keys[0] : null, new_item: i.new_item, search: i.search, skip: false })) };
}

async function geocode(q) {
  const tries = [q, q.replace(/\bSt\b\.?/i, 'Street'), q.replace(/^\d+[a-z]?\s+/i, '')];
  for (const t of [...new Set(tries)]) {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=nz&limit=1&q=${encodeURIComponent(t)}`);
    const d = await r.json();
    if (d[0]) return { lat: +d[0].lat, lon: +d[0].lon, label: t };
  }
  throw new Error("Couldn't find that address. Try just the street and suburb.");
}

$app.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act } = b.dataset;
  if (act === 'go') return go(b.dataset.to);
  if (act === 'skipsetup') { local.set('setupdone', true); return boot(); }
  if (act === 'sender') { S.sender = b.dataset.v; local.set('sender', S.sender); return render(); }
  if (act === 'mode') { S.mode = b.dataset.v; return render(); }
  if (act === 'refresh') { Prices.stores = null; busy(b, true, ''); try { S.doc = await Data.load(); } catch (err) { S.error = err.message; } S.plan = S.doc.list ? await makePlan() : null; return render(); }
  if (act === 'pick') { const it = S.doc.list.items[+b.dataset.i]; it.usual_key = b.dataset.k; return render(); }
  if (act === 'qty') { const it = S.doc.list.items[+b.dataset.i]; it.qty = Math.max(1, it.qty + +b.dataset.d); return render(); }
  if (act === 'skip') { S.doc.list.items[+b.dataset.i].skip = true; return render(); }
  if (act === 'plan') {
    busy(b, true, 'Checking prices…');
    const items = S.doc.list.items, id = S.doc.list.id;
    if (!await save(d => { if (d.list && d.list.id === id) d.list.items = items; })) return;
    try { S.plan = await makePlan(); } catch (err) { S.plan = { error: "Prices aren't available yet." }; }
    return go('result');
  }
  if (act === 'car') { S.car = b.dataset.v; local.set('car', S.car); S.plan = await makePlan(); return render(); }
  if (act === 'editusual') { S.editKey = b.dataset.k; Prices.load().then(() => S.view === 'editusual' && render()).catch(() => {}); return go('editusual'); }
  if (act === 'useproduct') {
    const k = S.editKey, name = b.dataset.name;
    if (await save(d => { const u = d.usuals.find(x => x.key === k); if (u) { u.search = name; u.must = []; } })) render();
    return;
  }
  if (act === 'delusual') { const k = b.dataset.k; if (await save(d => { d.usuals = d.usuals.filter(u => u.key !== k); })) render(); return; }
  if (act === 'shop') {
    const p = S.plan, best = p.singles.find(x => x.store.id === p.best), split = p.split && S.mode === 'split';
    const total = split ? p.split.total : best.total, dearest = Math.max(...p.singles.map(x => x.total));
    const shop = { id: Date.now().toString(36), created: Date.now(), plan: split ? p.split.stops.map(x => x.store.name).join(' + ') : best.store.name, total, saved: Math.round(Math.max(0, dearest - total) * 100) / 100 };
    busy(b, true, 'Saving…');
    if (await save(d => { d.shops = [...(d.shops || []), shop].slice(-200); })) { S.shopped = S.plan; render(); }
    return;
  }
  if (act === 'delshop') { const id = b.dataset.id; if (await save(d => { d.shops = d.shops.filter(s => s.id !== id); })) render(); return; }
  if (act === 'delflyerstore') { const n = b.dataset.name; if (await save(d => { d.settings.flyer_stores = d.settings.flyer_stores.filter(f => f.name !== n); })) render(); return; }
  if (act === 'homegps') {
    busy(b, true, 'Finding you…');
    navigator.geolocation.getCurrentPosition(async pos => {
      const home = { lat: +pos.coords.latitude.toFixed(5), lon: +pos.coords.longitude.toFixed(5), label: 'phone location' };
      if (await save(d => { d.settings.home = home; })) { S.msg = 'Home saved.'; render(); }
    }, () => { busy(b, false); S.error = 'Location was not allowed. Type the street instead.'; render(); }, { enableHighAccuracy: true, timeout: 15000 });
    return;
  }
  if (act === 'sharelink') {
    const c = Data.cfg();
    const blob = toB64(JSON.stringify({ repo: c.repo, token: c.token, ai: local.get('aikey', ''), sender: 'Mum', car: 'mum' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const url = `${location.origin}${location.pathname}#setup=${blob}`;
    try {
      if (navigator.share) await navigator.share({ title: 'GroceryFBI', text: 'Open this, then Share > Add to Home Screen', url });
      else { await navigator.clipboard.writeText(url); S.msg = 'Link copied.'; render(); }
    } catch {}
    return;
  }
  if (act === 'read' || act === 'readsimple') {
    const text = document.getElementById('text').value;
    if (!S.photo && !text.trim()) { S.error = 'Add a photo or type the list.'; return render(); }
    busy(b, true, S.photo ? 'Reading the photo…' : 'Reading the list…');
    try {
      let items;
      if (act === 'readsimple' || (!S.photo && !local.get('aikey', ''))) items = Logic.simpleRead(S.doc.usuals, text);
      else {
        const content = [];
        if (S.photo) content.push(imgBlock(S.photo.b64));
        content.push({ type: 'text', text: `Usual items:\n${catalog(S.doc.usuals)}\n\n` + (text.trim() ? `The list:\n${text}` : 'The list is in the photo above.') });
        items = await askClaude(LIST_SYSTEM, LIST_SCHEMA, content, 8000);
      }
      if (!items.length) throw new Error("Couldn't find any items. Try a clearer photo or type it.");
      const list = newList(items);
      if (!await save(d => { d.list = list; })) return;
      S.plan = null; S.photo = null; local.set('draft', '');
      S.msg = Data.cfg() && S.sender === 'Mum' ? 'Sent. It shows on the other phones now.' : '';
      go('match');
      if (S.msg) render();
    } catch (err) { busy(b, false); S.error = err.message; render(); }
  }
});

$app.addEventListener('input', e => { if (e.target.id === 'text') local.set('draft', e.target.value); });

$app.addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  if (e.target.id === 'flyerphoto') {
    const store = document.getElementById('f-store').value;
    S.error = ''; S.msg = 'Reading the flyer…'; render();
    try {
      const img = await shrink(f, 2400);
      const items = (await askClaude(FLYER_SYSTEM, FLYER_SCHEMA, [imgBlock(img.b64), { type: 'text', text: `Usual items:\n${catalog(S.doc.usuals)}\n\nList the specials in this flyer.` }], 16000))
        .filter(i => i.price > 0).map(i => ({ store, product: i.product, price: i.price, usual_key: usualByKey(i.usual_key) ? i.usual_key : null, expires: Date.now() + 7 * 864e5 }));
      if (await save(d => { d.flyers = [...(d.flyers || []).filter(x => x.store !== store && x.expires > Date.now()), ...items]; })) {
        S.msg = `Found ${items.length} specials at ${store}, ${items.filter(i => i.usual_key).length} of them your usuals.`;
      }
    } catch (err) { S.msg = ''; S.error = err.message; }
    return render();
  }
  if (e.target.id === 'photo') { S.photo = await shrink(f); render(); }
});

// Phone photos are large; scale down and get base64 JPEG for the AI.
async function shrink(file, size = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, size / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { url, b64: url.split(',')[1] };
}

$app.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target.dataset.form, val = id => document.getElementById(id).value.trim();
  const btn = e.target.querySelector('button');
  if (form === 'setup') {
    const repo = val('s-repo').replace(/^https:\/\/github\.com\//, '').replace(/\/$/, ''), token = val('s-token');
    local.set('aikey', val('s-ai'));
    local.set('repo', repo && token ? { repo, token } : null);
    local.set('setupdone', true);
    busy(btn, true, 'Checking…');
    try { await Data.load(); return boot(); } catch (err) { busy(btn, false); S.error = err.message; return render(); }
  }
  if (form === 'editusual') {
    const k = S.editKey, list = v => v.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    const upd = { name: val('e-name'), aliases: list(val('e-alias')), search: val('e-search'), must: list(val('e-must')), qty: +val('e-qty') || 1 };
    if (await save(d => { const u = d.usuals.find(x => x.key === k); if (u) Object.assign(u, upd); })) go('usuals');
  }
  if (form === 'settings') {
    const fuel = +val('s-fuel') || 3, budget = +val('s-budget') || 0;
    if (await save(d => { d.settings.fuel = fuel; d.settings.budget = budget; })) { S.msg = 'Saved.'; render(); }
  }
  if (form === 'home') {
    busy(btn, true, '');
    try { const home = await geocode(val('h-addr')); if (await save(d => { d.settings.home = home; })) { S.msg = 'Home saved.'; render(); } }
    catch (err) { S.error = err.message; render(); }
  }
  if (form === 'flyerstore') {
    const name = val('f-name');
    busy(btn, true, '');
    try {
      const loc = await geocode(val('f-addr'));
      if (await save(d => { d.settings.flyer_stores = [...d.settings.flyer_stores.filter(f => f.name !== name), { name, lat: loc.lat, lon: loc.lon, address: loc.label }]; })) render();
    } catch (err) { S.error = err.message; render(); }
  }
  if (form === 'usual') {
    const name = val('uname'), aliases = val('ualias').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const u = { key: 'u' + Date.now().toString(36), name, search: name.toLowerCase(), must: [], aliases: aliases.length ? aliases : [name.toLowerCase()], qty: 1 };
    if (await save(d => { d.usuals.push(u); })) render();
  }
});

// A set-up link (#setup=...) from another family phone fills in the keys.
function readSetupLink() {
  const m = location.hash.match(/^#setup=([\w-]+)/);
  if (!m) return false;
  history.replaceState(null, '', location.pathname);
  try {
    const c = JSON.parse(fromB64(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (c.repo && c.token) local.set('repo', { repo: c.repo, token: c.token });
    if (c.ai) local.set('aikey', c.ai);
    if (c.sender) { local.set('sender', c.sender); S.sender = c.sender; }
    if (c.car) { local.set('car', c.car); S.car = c.car; }
    local.set('setupdone', true);
    return true;
  } catch { return false; }
}

async function boot() {
  const fromLink = readSetupLink();
  if (!local.get('setupdone', false)) { S.doc = newDoc(); return go('setup'); }
  try { S.doc = await Data.load(); }
  catch (e) { S.doc = local.get('doc', null) || newDoc(); S.error = e.message; }
  if (!S.doc.list) S.plan = null;
  go('home');
  if (fromLink) { S.msg = 'This phone is set up. Tip: Share, then Add to Home Screen.'; render(); }
  if (S.doc.list && S.doc.settings.home) { try { S.plan = await makePlan(); if (S.view === 'home') render(); } catch {} }
}

// Pick up a list sent from another phone when the app comes back to the front.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !Data.cfg() || !['home', 'savings'].includes(S.view)) return;
  try {
    const before = S.doc.list && S.doc.list.id;
    S.doc = await Data.load();
    if ((S.doc.list && S.doc.list.id) !== before && S.doc.list && S.doc.settings.home) S.plan = await makePlan();
    render();
  } catch {}
});

boot();
}
