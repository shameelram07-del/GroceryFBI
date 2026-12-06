{
const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n).toFixed(2);
const ICON = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  cam: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

const store = {
  get(k, d) { try { const v = localStorage.getItem('gfbi-' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gfbi-' + k, JSON.stringify(v)); } catch {} },
};

const S = { me: null, list: null, plan: null, view: 'home', mode: 'one', car: store.get('car', 'mum'), sender: store.get('sender', 'Mum'), photo: null, error: '' };

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', ...opts });
  let body = null;
  try { body = await r.json(); } catch {}
  if (r.status === 401 && path !== '/api/login') { S.me = { signed_in: false }; go('login'); throw new Error('PIN needed'); }
  if (!r.ok) throw new Error((body && body.detail) || 'Something went wrong. Try again.');
  return body;
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function go(view) {
  S.view = view; S.error = '';
  if (view === 'savings') S.savings = null;
  if (view === 'settings') { S.settings = null; S.flyerMsg = ''; }
  $tabs.hidden = view === 'login';
  $tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.go === view || (view === 'match' && b.dataset.go === 'add') || (view === 'editusual' && b.dataset.go === 'usuals') || (view === 'settings' && b.dataset.go === 'savings')));
  render();
  window.scrollTo(0, 0);
}
$tabs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.go); });

function header(title, sub, back) {
  return `<div class="row">${back ? `<button class="back" data-act="go" data-to="${back}" aria-label="Back">${ICON.back}</button>` : ''}
    <div class="grow"><h1 style="font-size:${back ? 24 : 30}px">${esc(title)}</h1>${sub ? `<p class="mute">${esc(sub)}</p>` : ''}</div></div>`;
}
const dealTag = d => d ? `<span class="deal ${esc(d.kind)}">${esc(d.label)}</span>` : '';
const errBox = () => S.error ? `<div class="error">${esc(S.error)}</div>` : '';

const views = {
  login() {
    return `<h1>GroceryFBI</h1><p class="mute">Enter the household PIN.</p>
      <form data-form="login" class="card"><input type="password" id="pin" inputmode="numeric" autocomplete="current-password" aria-label="PIN" required>
      <button class="btn dark">Open</button></form>${errBox()}`;
  },

  home() {
    const l = S.list, p = S.plan;
    let hero;
    if (l && p) {
      const best = p.singles.find(x => x.store.id === p.best);
      hero = `<div class="hero"><div class="row"><div class="avatar">${esc(l.sender[0] || '?')}</div>
        <div><b>${esc(l.sender)} sent a list</b><p class="sub small">${l.items.length} items · ${esc(new Date(l.created * 1000).toLocaleString('en-NZ', { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</p></div></div>
        <div class="row" style="align-items:baseline;flex-wrap:wrap"><span class="big">${money(best.total)}</span><span class="sub">at ${esc(best.store.name)}</span></div>
        <p class="sub">${p.saves_vs_dearest ? `${money(p.saves_vs_dearest)} cheaper than the dearest store, fuel included.` : 'Groceries plus fuel.'}${p.split ? ` Split the shop and save another ${money(p.split.saves)}.` : ''}</p>
        <button class="btn gold" data-act="go" data-to="result">See where to shop</button></div>`;
    } else if (l) {
      hero = `<div class="hero"><div class="row"><div class="avatar">${esc(l.sender[0] || '?')}</div><div><b>${esc(l.sender)}'s list is ready</b><p class="sub small">${l.items.length} items</p></div></div>
        <button class="btn gold" data-act="go" data-to="match">Check and compare</button></div>`;
    } else {
      hero = `<div class="hero"><b>No list yet</b><p class="sub">Snap a photo of the shopping list or type it in, and GroceryFBI finds the cheapest place to shop.</p></div>`;
    }
    return `${header("This week's shop", 'Kia ora')}${hero}
      <button class="btn line" data-act="go" data-to="add" style="justify-content:flex-start;padding:0 16px">${ICON.cam}<span class="grow" style="text-align:left">Add a list: photo or type</span></button>
      <div><div class="row between"><h2>Your usuals on special</h2></div><div class="list" id="specials"><p class="mute" style="padding:12px 0">Checking prices…</p></div></div>`;
  },

  add() {
    return `${header('Add a list', '', 'home')}
      <div><label>Who's it from?</label><div class="seg light" style="margin-top:6px">
        ${['Mum', 'Me'].map(s => `<button data-act="sender" data-v="${s}" class="${S.sender === s ? 'on' : ''}">${s}</button>`).join('')}</div></div>
      <label class="photo" for="photo">${S.photo ? `<img src="${S.photo.url}" alt="The list photo">` : `${ICON.cam}<span>Take or choose a photo</span><span class="small">Handwriting is fine</span>`}
        <input type="file" id="photo" accept="image/*" capture="environment"></label>
      <div><label for="text">Or type it</label><textarea id="text" style="margin-top:6px" placeholder="milk x2&#10;bread&#10;the good coffee&#10;spuds">${esc(store.get('draft', ''))}</textarea></div>
      ${errBox()}
      <button class="btn dark" data-act="read">Read the list</button>`;
  },

  match() {
    const l = S.list;
    if (!l) return `${header('Nothing to check', '', 'home')}`;
    const qs = l.items.filter(i => i.options.length && !i.skip);
    const open = qs.filter(i => !i.usual_id).length;
    return `${header('Matched to your usuals', `${l.items.filter(i => !i.skip).length} items${open ? ` · ${open} question${open > 1 ? 's' : ''}` : ''}`, 'add')}
      ${l.note ? `<div class="note">${esc(l.note)}</div>` : ''}
      ${qs.map(i => `<div class="ask"><b>"${esc(i.said)}": which one?</b><div class="choices">
        ${i.options.map(o => `<button class="choice ${i.usual_id === o.id ? 'on' : ''}" data-act="pick" data-i="${l.items.indexOf(i)}" data-id="${o.id}">${esc(o.name)}</button>`).join('')}
        </div><span class="small mute">Your answer is remembered on this list.</span></div>`).join('')}
      <div class="list">${l.items.map((i, n) => i.skip ? '' : `<div class="item">
        <span class="name">${esc(i.name || i.new_item || 'Choose above')}${!i.usual_id && !i.options.length ? '<span class="tag" style="background:#e8f3ec;color:#0b4d30">NEW</span>' : ''}<br><span class="small mute">Wrote: ${esc(i.said)}</span></span>
        <div class="qty"><button data-act="qty" data-i="${n}" data-d="-1" aria-label="Less">−</button><span>${i.qty}</span><button data-act="qty" data-i="${n}" data-d="1" aria-label="More">+</button></div>
        <button class="x" data-act="skip" data-i="${n}" aria-label="Remove">×</button></div>`).join('')}</div>
      ${errBox()}
      <button class="btn dark" data-act="plan" ${open ? 'disabled' : ''}>${open ? 'Answer the question above' : 'Find the cheapest shop'}</button>`;
  },

  result() {
    const p = S.plan;
    if (!p) return `${header('No result yet', '', 'home')}`;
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
    const itemRows = items => items.map(i => `<div class="item"><span class="name">${esc(i.name)}<br><span class="small mute">${esc(i.product || 'Not found')}</span>${dealTag(i.deal)}</span>
      <span class="small mute">${i.qty}×</span><span class="price"${i.estimate ? ' style="color:var(--mute)"' : ''}>${i.price == null ? '–' : money(i.price * i.qty)}${i.special ? `<span class="tag">${esc(i.special)}</span>` : ''}</span></div>`).join('');
    const body = mode === 'one'
      ? `<h2>The same list at each store</h2>${singlesHtml}
         ${split ? `<div class="ask"><span><b>Tip:</b> split between ${esc(split.stops.map(s => s.store.name).join(' and '))} to save another ${money(split.saves)}, fuel included.</span></div>` : ''}
         <details class="card"><summary><b>Item prices at ${esc(best.store.name)}</b></summary><div class="list">${itemRows(best.items)}</div></details>`
      : split.stops.map((st, n) => `<div class="card"><div class="row between"><b>${n + 1}. ${esc(st.store.name)}</b><span class="price">${money(st.groceries)}</span></div>
          <div class="list">${itemRows(st.items)}</div></div>`).join('');
    return `<div class="hero" style="margin:calc(-20px - env(safe-area-inset-top,0px)) -20px 0;border-radius:0 0 24px 24px;padding:calc(env(safe-area-inset-top,0px) + 20px) 20px 22px">
        <div class="row"><button class="back" style="background:rgba(255,255,255,.12);color:#fff" data-act="go" data-to="match" aria-label="Back">${ICON.back}</button>
        <span class="sub">${esc(S.list.sender)}'s list · ${S.list.items.filter(i => !i.skip).length} items</span></div>
        ${split ? `<div class="seg"><button data-act="mode" data-v="one" class="${mode === 'one' ? 'on' : ''}">One store</button><button data-act="mode" data-v="split" class="${mode === 'split' ? 'on' : ''}">Split shop</button></div>` : ''}
        ${heroTop}</div>
      <div><label>Who's driving?</label><div class="seg light" style="margin-top:6px">
        ${Object.entries(S.me.cars).map(([k, c]) => `<button data-act="car" data-v="${k}" class="${S.car === k ? 'on' : ''}">${esc(c.name)}</button>`).join('')}</div></div>
      ${body}
      ${p.not_found.length ? `<p class="small mute">Not found at any store: ${esc(p.not_found.join(', '))}. Check the name under Usuals.</p>` : ''}
      ${p.unreachable.length ? `<p class="small mute">Couldn't check ${esc(p.unreachable.join(', '))} right now.</p>` : ''}
      <p class="small mute">Prices are live from each store's website. Distances are estimates; fuel at your set price per litre.</p>
      ${S.shopped === S.plan ? '<div class="note">Added to your savings.</div>' : `<button class="btn green" data-act="shop">Start shopping: ${mode === 'one' ? esc(best.store.name) : 'split shop'}</button>`}`;
  },

  usuals() {
    const us = S.usuals;
    return `${header('Your usuals', 'What the app turns list words into')}
      <form data-form="usual" class="card"><label for="uname">Add a usual</label>
        <input type="text" id="uname" placeholder="e.g. Pams Greek Yoghurt 1kg" required>
        <input type="text" id="ualias" placeholder="Words on the list, e.g. yoghurt, yogurt">
        <button class="btn dark">Add</button></form>
      ${errBox()}
      <div class="list">${us ? us.map(u => `<div class="item"><button class="name linkish" data-act="editusual" data-id="${u.id}">${esc(u.name)}<br><span class="small mute">${esc(u.aliases.join(', '))}</span></button>
        <button class="x" data-act="delusual" data-id="${u.id}" aria-label="Remove ${esc(u.name)}">×</button></div>`).join('') : '<p class="mute">Loading…</p>'}</div>`;
  },

  editusual() {
    const u = (S.usuals || []).find(x => x.id === S.editId);
    if (!u) return header('Item not found', '', 'usuals');
    const c = S.check;
    return `${header('Edit usual', 'Change how it is found at the stores', 'usuals')}
      <form data-form="editusual" class="card">
        <label for="e-name">Name</label><input type="text" id="e-name" value="${esc(u.name)}" required>
        <label for="e-alias">Words on the list</label><input type="text" id="e-alias" value="${esc(u.aliases.join(', '))}">
        <label for="e-search">Search the stores for</label><input type="text" id="e-search" value="${esc(u.search)}" required>
        <label for="e-must">Product name must include</label><input type="text" id="e-must" value="${esc(u.must.join(', '))}" placeholder="e.g. anchor, 2l">
        <label for="e-qty">Usual amount</label><input type="number" id="e-qty" min="0.5" step="0.5" value="${u.qty}">
        <button class="btn dark">Save</button></form>
      ${errBox()}
      <button class="btn line" data-act="check">Check at the stores</button>
      ${c === 'loading' ? '<p class="mute">Checking…</p>' : c ? c.map(st => `<div class="card"><b>${esc(st.store)}</b>
        ${st.error ? '<span class="mute small">Could not check</span>' : st.match ? `<div class="row between"><span>${esc(st.match.name)}</span><span class="price">${money(st.match.price)}</span></div>` : '<span class="small" style="color:var(--red)">No match. Pick one below or change the words above.</span>'}
        ${(st.others || []).map(o => `<div class="row between small"><span class="mute grow">${esc(o.name)} · ${money(o.price)}</span><button class="choice" style="height:36px" data-act="useproduct" data-name="${esc(o.name)}">Use</button></div>`).join('')}</div>`).join('') : ''}`;
  },

  savings() {
    const v = S.savings;
    if (!v) return `${header('Savings', '')}<p class="mute">Loading…</p>`;
    const pct = v.budget ? Math.min(100, v.week_spent / v.budget * 100) : 0;
    const over = v.budget && v.week_spent > v.budget;
    return `${header('Savings', 'From shops you started in the app')}
      <div class="hero"><span class="sub">Saved this month</span><span class="big" style="color:var(--gold)">${money(v.month_saved)}</span>
        <span class="sub">${money(v.month_spent)} spent this month · ${money(v.all_saved)} saved in total</span></div>
      <div class="card"><div class="row between"><b>This week</b><span class="price">${money(v.week_spent)} of ${money(v.budget)}</span></div>
        <div class="track"><div class="fill ${over ? '' : 'best'}" style="width:${pct.toFixed(1)}%;${over ? 'background:var(--red)' : ''}"></div></div>
        <span class="small mute">${over ? `${money(v.week_spent - v.budget)} over the weekly budget` : `${money(v.budget - v.week_spent)} left this week`}</span></div>
      <h2>Recent shops</h2>
      <div class="list">${v.shops.length ? v.shops.map(x => `<div class="item"><span class="name">${esc(x.plan)}<br><span class="small mute">${esc(new Date(x.created * 1000).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' }))} · saved ${money(x.saved)}</span></span>
        <span class="price">${money(x.total)}</span><button class="x" data-act="delshop" data-id="${x.id}" aria-label="Remove this shop">×</button></div>`).join('') : '<p class="mute">No shops yet. Tap "Start shopping" on a result to record one.</p>'}</div>
      <button class="btn line" data-act="go" data-to="settings">Settings, alerts and flyers</button>`;
  },

  settings() {
    const st = S.settings;
    if (!st) return `${header('Settings', '', 'savings')}<p class="mute">Loading…</p>`;
    const standalone = window.navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const alertsOn = canPush && Notification.permission === 'granted';
    return `${header('Settings', '', 'savings')}
      <form data-form="settings" class="card">
        <label for="s-fuel">Petrol price ($ per litre)</label><input type="number" id="s-fuel" step="0.01" min="0.5" value="${st.fuel_price}">
        <label for="s-budget">Weekly grocery budget ($)</label><input type="number" id="s-budget" step="5" min="0" value="${st.weekly_budget}">
        <button class="btn dark">Save</button></form>
      <div class="card"><b>Deal alerts</b>
        <span class="small mute">A notification when one of your usuals hits its lowest price in weeks.</span>
        ${!canPush ? `<span class="small">${standalone ? 'This phone does not support alerts.' : 'On iPhone: add GroceryFBI to your Home Screen first (Share, then Add to Home Screen), then open it from there.'}</span>`
          : alertsOn ? `<div class="note">Alerts are on for this phone.</div><button class="btn line" data-act="testalert">Send a test alert</button>`
          : `<button class="btn green" data-act="alerts">Turn on alerts</button>`}</div>
      <div class="card"><b>Flyer stores</b>
        <span class="small mute">For stores without online prices, like DH. Add the store, then snap its specials flyer each week.</span>
        ${st.flyer_stores.map(f => `<div class="row between small"><span class="grow">${esc(f.name)} · ${f.km} km</span><button class="x" data-act="delflyerstore" data-name="${esc(f.name)}" aria-label="Remove ${esc(f.name)}">×</button></div>`).join('')}
        <form data-form="flyerstore" class="row" style="flex-wrap:wrap">
          <input type="text" id="f-name" placeholder="Store name, e.g. DH Supermarket" required>
          <input type="text" id="f-addr" placeholder="Street and suburb" required>
          <button class="btn line">Add store</button></form>
        ${st.flyer_stores.length ? `<label for="f-store">Upload a flyer</label><select id="f-store" style="font:inherit;font-size:16px;padding:12px;border-radius:14px;border:1.5px solid #d9e0db">${st.flyer_stores.map(f => `<option>${esc(f.name)}</option>`).join('')}</select>
          <label class="photo" for="flyerphoto" style="min-height:90px">${ICON.cam}<span>Photo of this week's flyer</span><input type="file" id="flyerphoto" accept="image/*" capture="environment"></label>` : ''}
        ${S.flyerMsg ? `<div class="note">${esc(S.flyerMsg)}</div>` : ''}
        ${(S.flyers || []).length ? `<details><summary class="small"><b>${S.flyers.length} flyer specials this week</b></summary><div class="list">${S.flyers.map(f => `<div class="item small"><span class="name">${esc(f.product)}<br><span class="mute">${esc(f.store)}${f.usual_id ? ' · matches a usual' : ''}</span></span><span class="price">${money(f.price)}</span></div>`).join('')}</div></details>` : ''}
      </div>
      ${errBox()}
      <div class="card"><b>Stores checked</b>${st.chains.map(c => `<span class="small">${esc(c.chain)}: ${esc(c.store || 'not reachable yet')}</span>`).join('')}</div>`;
  },
};

function render() {
  $app.innerHTML = views[S.view]();
  if (S.view === 'home') loadSpecials();
  if (S.view === 'usuals' && !S.usuals) api('/api/usuals').then(u => { S.usuals = u; if (S.view === 'usuals') render(); }).catch(e => { S.error = e.message; });
  if (S.view === 'savings' && !S.savings) api('/api/savings').then(v => { S.savings = v; if (S.view === 'savings') render(); }).catch(e => { S.error = e.message; });
  if (S.view === 'settings' && !S.settings) Promise.all([api('/api/settings'), api('/api/flyers')]).then(([st, f]) => { S.settings = st; S.flyers = f; if (S.view === 'settings') render(); }).catch(e => { S.error = e.message; render(); });
}

let specialsCache = null;
async function loadSpecials() {
  const el = () => document.getElementById('specials');
  const draw = list => {
    if (!el()) return;
    el().innerHTML = list.length ? list.map(s => `<div class="item"><span class="name">${esc(s.name)}<br><span class="small mute">${esc(s.store)}</span>${dealTag(s.deal)}</span>
      <span class="price" style="color:${s.deal && s.deal.kind === 'normal' ? 'var(--ink)' : 'var(--green)'}">${money(s.price)}${s.special ? `<span class="tag">${esc(s.special)}</span>` : ''}</span></div>`).join('')
      : '<p class="mute" style="padding:12px 0">None of your usuals are on special this week.</p>';
  };
  if (specialsCache) return draw(specialsCache);
  try { specialsCache = await api('/api/specials'); draw(specialsCache); }
  catch (e) { if (el()) el().innerHTML = `<p class="mute" style="padding:12px 0">${esc(e.message)}</p>`; }
}

function busy(btn, on, label) {
  if (!btn) return;
  btn.disabled = on;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spinner"></span>${label}`; }
  else if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
}

async function runPlan(btn) {
  busy(btn, true, 'Checking prices…');
  try {
    await api(`/api/lists/${S.list.id}/items`, json('PUT', { items: S.list.items }));
    S.plan = await api(`/api/lists/${S.list.id}/plan`, json('POST', { car: S.car }));
    S.list = await api('/api/lists/latest');
    go('result');
  } catch (e) { busy(btn, false); S.error = e.message; render(); }
}

$app.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act } = b.dataset;
  if (act === 'go') return go(b.dataset.to);
  if (act === 'sender') { S.sender = b.dataset.v; store.set('sender', S.sender); return render(); }
  if (act === 'mode') { S.mode = b.dataset.v; return render(); }
  if (act === 'pick') { const it = S.list.items[+b.dataset.i]; it.usual_id = +b.dataset.id; it.name = b.textContent; return render(); }
  if (act === 'qty') { const it = S.list.items[+b.dataset.i]; it.qty = Math.max(1, it.qty + +b.dataset.d); return render(); }
  if (act === 'skip') { S.list.items[+b.dataset.i].skip = true; return render(); }
  if (act === 'plan') return runPlan(b);
  if (act === 'car') {
    S.car = b.dataset.v; store.set('car', S.car);
    try { S.plan = await api(`/api/lists/${S.list.id}/plan`, json('POST', { car: S.car })); } catch (err) { S.error = err.message; }
    return render();
  }
  if (act === 'editusual') { S.editId = +b.dataset.id; S.check = null; return go('editusual'); }
  if (act === 'check') {
    S.check = 'loading'; render();
    try { S.check = await api(`/api/usuals/${S.editId}/check`); } catch (err) { S.check = null; S.error = err.message; }
    return render();
  }
  if (act === 'useproduct') {
    const u = await api(`/api/usuals/${S.editId}`, json('PATCH', { search: b.dataset.name, must: [] }));
    S.usuals = S.usuals.map(x => x.id === u.id ? u : x); S.check = null; return render();
  }
  if (act === 'shop') {
    const p = S.plan, best = p.singles.find(x => x.store.id === p.best), split = p.split && S.mode === 'split';
    const dearest = Math.max(...p.singles.map(x => x.total));
    const total = split ? p.split.total : best.total;
    try {
      await api('/api/shops', json('POST', { list_id: S.list.id, plan: split ? p.split.stops.map(x => x.store.name).join(' + ') : best.store.name, total, saved: Math.max(0, dearest - total) }));
      S.shopped = S.plan;
    } catch (err) { S.error = err.message; }
    return render();
  }
  if (act === 'delshop') { await api(`/api/shops/${b.dataset.id}`, { method: 'DELETE' }); S.savings = null; return render(); }
  if (act === 'delflyerstore') { S.settings = await api(`/api/flyer-stores/${encodeURIComponent(b.dataset.name)}`, { method: 'DELETE' }); return render(); }
  if (act === 'alerts') { try { await enableAlerts(); } catch (err) { S.error = err.message; } return render(); }
  if (act === 'testalert') { try { const r = await api('/api/push/test', { method: 'POST' }); S.flyerMsg = r.sent ? 'Test alert sent.' : 'No phones are signed up yet.'; } catch (err) { S.error = err.message; } return render(); }
  if (act === 'delusual') {
    await api(`/api/usuals/${b.dataset.id}`, { method: 'DELETE' });
    S.usuals = S.usuals.filter(u => u.id !== +b.dataset.id);
    return render();
  }
  if (act === 'read') {
    const text = document.getElementById('text').value;
    if (!S.photo && !text.trim()) { S.error = 'Add a photo or type the list.'; return render(); }
    const fd = new FormData();
    fd.append('sender', S.sender);
    fd.append('text', text);
    if (S.photo) fd.append('photo', S.photo.file, S.photo.file.name || 'list.jpg');
    busy(b, true, S.photo ? 'Reading the photo…' : 'Reading the list…');
    try {
      S.list = await api('/api/lists', { method: 'POST', body: fd });
      S.plan = null; S.photo = null; store.set('draft', '');
      go('match');
    } catch (err) { busy(b, false); S.error = err.message; render(); }
  }
});

$app.addEventListener('input', e => { if (e.target.id === 'text') store.set('draft', e.target.value); });

$app.addEventListener('change', async e => {
  if (e.target.id === 'flyerphoto' && e.target.files[0]) {
    const fd = new FormData();
    fd.append('store', document.getElementById('f-store').value);
    fd.append('photo', await shrink(e.target.files[0], 2400), 'flyer.jpg');
    S.flyerMsg = 'Reading the flyer…'; S.error = ''; render();
    try {
      const r = await api('/api/flyers', { method: 'POST', body: fd });
      S.flyers = await api('/api/flyers');
      S.flyerMsg = `Found ${r.items.length} specials at ${r.store}, ${r.items.filter(i => i.usual_id).length} of them your usuals. They're used for the next week.`;
    } catch (err) { S.flyerMsg = ''; S.error = err.message; }
    return render();
  }
  if (e.target.id !== 'photo' || !e.target.files[0]) return;
  const file = await shrink(e.target.files[0]);
  S.photo = { file, url: URL.createObjectURL(file) };
  render();
});

// Phone photos are large; scale to 1600px on the long edge before upload.
async function shrink(file, size = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, size / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], 'list.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

$app.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target.dataset.form;
  if (form === 'login') {
    try { await api('/api/login', json('POST', { pin: document.getElementById('pin').value })); await boot(); }
    catch (err) { S.error = err.message; render(); }
  }
  if (form === 'editusual') {
    const split = v => v.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    try {
      const u = await api(`/api/usuals/${S.editId}`, json('PATCH', { name: document.getElementById('e-name').value.trim(),
        aliases: split(document.getElementById('e-alias').value), search: document.getElementById('e-search').value.trim(),
        must: split(document.getElementById('e-must').value), qty: +document.getElementById('e-qty').value || 1 }));
      S.usuals = S.usuals.map(x => x.id === u.id ? u : x); S.check = null; go('usuals');
    } catch (err) { S.error = err.message; render(); }
  }
  if (form === 'settings') {
    try { S.settings = await api('/api/settings', json('PUT', { fuel_price: +document.getElementById('s-fuel').value, weekly_budget: +document.getElementById('s-budget').value })); S.flyerMsg = 'Saved.'; }
    catch (err) { S.error = err.message; }
    render();
  }
  if (form === 'flyerstore') {
    try { S.settings = await api('/api/flyer-stores', json('POST', { name: document.getElementById('f-name').value, address: document.getElementById('f-addr').value })); S.flyerMsg = ''; }
    catch (err) { S.error = err.message; }
    render();
  }
  if (form === 'usual') {
    const name = document.getElementById('uname').value.trim();
    const aliases = document.getElementById('ualias').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    try { const u = await api('/api/usuals', json('POST', { name, aliases: aliases.length ? aliases : [name.toLowerCase()] })); S.usuals = [...S.usuals, u].sort((a, b) => a.name.localeCompare(b.name)); render(); }
    catch (err) { S.error = err.message; render(); }
  }
});

function keyBytes(b64) {
  const raw = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64.length % 4) % 4));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function enableAlerts() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Alerts were not allowed. You can allow them in iPhone Settings, Notifications, GroceryFBI.');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('/api/push/key');
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await api('/api/push/subscribe', json('POST', sub.toJSON()));
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

async function boot() {
  S.me = await api('/api/me');
  if (!S.me.signed_in) return go('login');
  S.list = await api('/api/lists/latest').catch(() => null);
  go('home');
}
boot().catch(e => { $app.innerHTML = `<div class="error">${esc(e.message)}</div>`; });
}
