if (window.desk && window.desk.platform === 'darwin') document.documentElement.classList.add('os-mac');
'use strict';
// Recipes: the whole page. Plain JavaScript, one state object, views drawn as HTML strings.
const P = window.Parse;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const bg = (u) => (u ? `background-image:url('${String(u).replace(/['"\\\n()]/g, '')}')` : '');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const STORES = [
  { id: 'walmart', name: 'Walmart', domain: 'walmart.com', url: 'https://www.walmart.com/search?q={q}' },
  { id: 'target', name: 'Target', domain: 'target.com', url: 'https://www.target.com/s?searchTerm={q}' },
  { id: 'kroger', name: 'Kroger', domain: 'kroger.com', url: 'https://www.kroger.com/search?query={q}' },
  { id: 'amazon', name: 'Amazon', domain: 'amazon.com', url: 'https://www.amazon.com/s?k={q}' },
  { id: 'instacart', name: 'Instacart', domain: 'instacart.com', url: 'https://www.instacart.com/store/s?k={q}' },
  { id: 'costco', name: 'Costco', domain: 'costco.com', url: 'https://www.costco.com/CatalogSearch?keyword={q}' },
  { id: 'wholefoods', name: 'Whole Foods', domain: 'wholefoodsmarket.com', url: 'https://www.wholefoodsmarket.com/search?text={q}' },
  { id: 'traderjoes', name: "Trader Joe's", domain: 'traderjoes.com', url: 'https://www.traderjoes.com/home/search?q={q}&section=products' },
  { id: 'safeway', name: 'Safeway', domain: 'safeway.com', url: 'https://www.safeway.com/shop/search-results.html?q={q}' },
  { id: 'aldi', name: 'Aldi', domain: 'aldi.us', url: 'https://www.aldi.us/results?q={q}' },
  { id: 'publix', name: 'Publix', domain: 'publix.com', url: 'https://www.publix.com/search?searchTerm={q}' },
  { id: 'heb', name: 'H-E-B', domain: 'heb.com', url: 'https://www.heb.com/search/?q={q}' },
  { id: 'google', name: 'Google Shopping', domain: 'google.com', url: 'https://www.google.com/search?tbm=shop&q={q}' },
];
const DEFAULT_STORES = ['walmart', 'target', 'kroger', 'amazon', 'instacart', 'costco', 'wholefoods', 'traderjoes'];
const BASICS = new Set(['salt', 'pepper', 'black pepper', 'salt and pepper', 'water', 'oil', 'olive oil', 'vegetable oil', 'cooking spray', 'ice']);

let data = null;
let view = { name: 'library' };
const hist = [];
const ui = {
  q: '', tag: 'all', servings: {}, ingQ: '', makeQ: '', make: new Set(), basics: true, keySaved: false, keySecure: true,
  add: { mode: 'link', url: '', ai: true, busy: false, result: null, error: '' },
  draft: null, dirty: false,
};
let cook = null; // { id, step, ing:Set, done:Set, factor }
let timers = [];

// ---------- saving ----------
let saveT = null;
function persist() { clearTimeout(saveT); saveT = setTimeout(flush, 300); }
async function flush() { clearTimeout(saveT); saveT = null; try { await window.desk.save(data); } catch (e) { toast('Could not save: ' + e.message); } }
window.addEventListener('beforeunload', () => { if (saveT) window.desk.save(data); });

// ---------- helpers ----------
const recipeById = (id) => data.recipes.find((r) => r.id === id);
function allStores() {
  return [...STORES, ...(data.settings.customStores || []).map((s) => ({ ...s, custom: true }))];
}
function enabledStores() {
  const on = data.settings.stores || DEFAULT_STORES;
  return allStores().filter((s) => s.custom || on.includes(s.id));
}
const storeById = (id) => allStores().find((s) => s.id === id);
function storeUrl(s, q) { return s.url.replace(/\{q\}|%s/g, encodeURIComponent(q)); }
function domainOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

function ingIndex() {
  const m = new Map();
  const add = (name, rid) => {
    const key = P.ingredientKey(name);
    if (!key) return;
    let e = m.get(key);
    if (!e) { e = { key, labels: {}, recipes: new Set() }; m.set(key, e); }
    const l = P.ingredientLabel(name);
    e.labels[l] = (e.labels[l] || 0) + 1;
    if (rid) e.recipes.add(rid);
  };
  for (const r of data.recipes) for (const i of r.ingredients) add(i.name, r.id);
  for (const s of data.shopping) if (!m.has(s.key)) add(s.name);
  for (const e of m.values()) e.name = Object.entries(e.labels).sort((a, b) => b[1] - a[1])[0][0];
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function ingLabelFor(key) { const e = ingIndex().find((x) => x.key === key); return e ? e.name : P.titleCase(key); }
const pref = (key) => (data.ingredients[key] ||= { store: '', notes: '' });

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good evening' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
function factorFor(r) {
  const s = ui.servings[r.id];
  return r.servings && s ? s / r.servings : 1;
}
function amountText(i, f = 1) {
  const a = P.scaleAmount(i.amount, f);
  return [a, i.unit].filter(Boolean).join(' ');
}
const hasVideo = (r) => (r.links || []).some((l) => l.kind === 'youtube');

// ---------- toast & dialogs ----------
let toastT;
function toast(msg, action, fn) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action)}</button>` : ''}`;
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); fn(); };
  t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), action ? 6000 : 3800);
}
function dialog({ title, text = '', field = null, ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    const m = $('#modal');
    const f = field ? (field.multiline
      ? `<div class="field"><label for="dlgf">${esc(field.label)}</label><textarea id="dlgf" rows="${field.rows || 8}" placeholder="${esc(field.placeholder || '')}">${esc(field.value || '')}</textarea></div>`
      : `<div class="field"><label for="dlgf">${esc(field.label)}</label><input id="dlgf" type="${field.type || 'text'}" placeholder="${esc(field.placeholder || '')}" value="${esc(field.value || '')}"></div>`) : '';
    m.innerHTML = `<div class="dlg glass" role="dialog" aria-modal="true" aria-labelledby="dlgt"><h2 id="dlgt">${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}${f}
      <div class="acts">${cancel ? `<button class="btn plain sm" data-r="0">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'primary'} sm" data-r="1">${esc(ok)}</button></div></div>`;
    m.hidden = false;
    const inp = $('#dlgf', m);
    (inp || $('[data-r="1"]', m)).focus();
    const done = (v) => { m.hidden = true; m.innerHTML = ''; document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(field ? null : false); }
      if (e.key === 'Enter' && (!inp || inp.tagName === 'INPUT')) { e.preventDefault(); e.stopPropagation(); done(field ? inp.value : true); }
    };
    document.addEventListener('keydown', key, true);
    m.onclick = (e) => {
      const b = e.target.closest('[data-r]');
      if (b) done(b.dataset.r === '1' ? (field ? inp.value : true) : (field ? null : false));
      else if (e.target === m) done(field ? null : false);
    };
  });
}

// ---------- store logos ----------
const logoCache = {};
function hydrateLogos(root = document) {
  for (const el of $$('[data-logo]', root)) {
    const d = el.dataset.logo;
    if (logoCache[d]) { el.style.backgroundImage = `url('${logoCache[d]}')`; continue; }
    if (logoCache[d] === undefined) {
      logoCache[d] = null;
      Promise.resolve(window.desk.logo(d)).then((u) => { logoCache[d] = u || ''; if (u) $$(`[data-logo="${d}"]`).forEach((x) => (x.style.backgroundImage = `url('${u}')`)); }).catch(() => {});
    }
  }
}

// ---------- navigation ----------
function go(name, params = {}, push = true) {
  if (view.name === 'edit' && ui.dirty && name !== 'edit') {
    dialog({ title: 'Leave without saving?', text: 'Your changes to this recipe will be lost.', ok: 'Leave', danger: true }).then((y) => { if (y) { ui.dirty = false; go(name, params, push); } });
    return;
  }
  if (push) hist.push(view);
  if (hist.length > 50) hist.shift();
  view = { name, ...params };
  if (name !== 'edit') { ui.draft = null; ui.dirty = false; }
  render();
  $('#main').scrollTop = 0;
}
function back() { const v = hist.pop() || { name: 'library' }; view = v; render(); }

// ---------- render ----------
function render() {
  renderSide();
  const m = $('#main');
  const fn = VIEWS[view.name] || VIEWS.library;
  m.innerHTML = `<div class="page">${fn()}</div>`;
  hydrateLogos(m);
  after[view.name]?.();
  renderDock();
}
function renderSide() {
  const left = data.shopping.filter((s) => !s.done).length;
  const on = (n) => (view.name === n || (n === 'library' && view.name === 'recipe') ? ' on' : '');
  $('#side').innerHTML = `
    <button class="btn primary" data-act="new">${ic('plus')}Add recipe</button>
    <button class="nav${on('library')}" data-act="nav" data-to="library">${ic('book')}My recipes<span class="count">${data.recipes.length}</span></button>
    <button class="nav${on('make')}" data-act="nav" data-to="make">${ic('basket')}What can I make?</button>
    <button class="nav${on('ingredients')}" data-act="nav" data-to="ingredients">${ic('search')}Ingredients</button>
    <button class="nav${on('shopping')}" data-act="nav" data-to="shopping">${ic('cart')}Shopping list${left ? `<span class="count">${left}</span>` : ''}</button>
    <button class="nav${on('settings')}" data-act="nav" data-to="settings">${ic('sliders')}Settings</button>
    <div class="foot">${ic('shield')}Saved on this computer</div>`;
}

function card(r, extra = '') {
  const badge = hasVideo(r) ? `<span class="badge"><span class="ytlogo" style="width:22px;height:16px"></span>Video</span>`
    : (r.links || []).length ? `<span class="badge">${ic('link')}Website</span>` : '';
  return `<button class="card glass" data-act="open" data-id="${r.id}">
    <div class="ph" style="${bg(r.photo)}">${r.photo ? '' : ic('pot')}${badge}${r.fav ? `<span class="fav">${ic('star', 'fill')}</span>` : ''}</div>
    <div class="body"><h3>${esc(r.title || 'Untitled recipe')}</h3>
      <div class="meta">${r.minutes ? `<span>${ic('clock')}${P.minutesText(r.minutes)}</span>` : ''}${r.servings ? `<span>${ic('users')}${r.servings}</span>` : ''}${r.tags?.[0] ? `<span>${esc(r.tags[0])}</span>` : ''}</div>
      ${extra}</div></button>`;
}

// ---------- library & search ----------
function searchRecipes(q) {
  const terms = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const out = [];
  for (const r of data.recipes) {
    const why = new Set();
    let ok = true;
    for (const t of terms) {
      const inTitle = (r.title || '').toLowerCase().includes(t);
      const tag = (r.tags || []).find((x) => x.toLowerCase().includes(t));
      const ings = r.ingredients.filter((i) => i.name.toLowerCase().includes(t));
      const inNotes = (r.notes || '').toLowerCase().includes(t);
      if (!inTitle && !tag && !ings.length && !inNotes) { ok = false; break; }
      if (!inTitle) { if (tag) why.add('Tag: ' + tag); else if (ings.length) ings.slice(0, 2).forEach((i) => why.add('Has ' + P.ingredientLabel(i.name).toLowerCase())); else why.add('In notes'); }
    }
    if (ok) out.push({ r, why: [...why].slice(0, 3).join(' · ') });
  }
  return out;
}
function tagFilter(r) {
  const t = ui.tag;
  if (t === 'all') return true;
  if (t === 'quick') return r.minutes > 0 && r.minutes <= 30;
  if (t === 'fav') return r.fav;
  if (t === 'youtube') return hasVideo(r);
  return (r.tags || []).some((x) => x.toLowerCase() === t);
}
function libraryResults() {
  let list = ui.q.trim() ? searchRecipes(ui.q.trim()) : data.recipes.map((r) => ({ r, why: '' }));
  list = list.filter((x) => tagFilter(x.r));
  if (!ui.q.trim()) list.sort((a, b) => (b.r.fav - a.r.fav) || (b.r.updated || 0) - (a.r.updated || 0));
  if (!list.length) return `<div class="glass empty"><div class="big">${ic('search')}</div><h2>No recipes match</h2><p>Try another word, or clear the search to see all your recipes.</p><button class="btn plain" data-act="clearq">${ic('x')}Clear search</button></div>`;
  return `<div class="grid">${list.map((x) => card(x.r, x.why ? `<div class="why">${esc(x.why)}</div>` : '')).join('')}</div>`;
}
const VIEWS = {};
const after = {};
VIEWS.library = () => {
  if (!data.recipes.length) {
    return `<div><h1 class="title">${greeting()}</h1><div class="sub">Let's add your first recipe.</div></div>
    <div class="glass empty" style="padding:56px 40px"><div class="big">${ic('pot')}</div><h2>Your recipe box is empty</h2>
      <p>Paste a link to a recipe website or a YouTube cooking video and the app fills in the details. Or type a family recipe in by hand.</p>
      <div class="row" style="margin-top:8px"><button class="btn primary" data-act="new" data-mode="link">${ic('link')}Add from a link</button><button class="btn plain" data-act="new" data-mode="type">${ic('keyb')}Type it in</button></div></div>`;
  }
  const counts = {};
  for (const r of data.recipes) for (const t of r.tags || []) counts[t.toLowerCase()] = [t, (counts[t.toLowerCase()]?.[1] || 0) + 1];
  const top = Object.entries(counts).sort((a, b) => b[1][1] - a[1][1]).slice(0, 6);
  const chip = (id, label, extra = '') => `<button class="chip${ui.tag === id ? ' on' : ''}" data-act="tag" data-tag="${esc(id)}">${extra}${esc(label)}</button>`;
  const cooked = data.recipes.filter((r) => r.lastCooked && Date.now() - r.lastCooked < 7 * 864e5).length;
  return `<div><h1 class="title">${greeting()}</h1><div class="sub">${plural(data.recipes.length, 'recipe')}${cooked ? ` · ${cooked} cooked this week` : ''}</div></div>
    <label class="search glass">${ic('search')}<input id="q" type="search" placeholder="Search by name, tag or ingredient — try “eggs” or “quick”" value="${esc(ui.q)}" aria-label="Search recipes"><button class="clear" data-act="clearq" aria-label="Clear search" ${ui.q ? '' : 'hidden'}>${ic('x')}</button></label>
    <div class="chips">${chip('all', 'All')}${chip('quick', 'Under 30 min', ic('clock'))}${chip('fav', 'Favourites', ic('star'))}${data.recipes.some(hasVideo) ? chip('youtube', 'From YouTube', '<span class="ytlogo" style="width:24px;height:17px"></span>') : ''}${top.map(([k, [t]]) => chip(k, t)).join('')}</div>
    <div id="results">${libraryResults()}</div>`;
};

// ---------- recipe detail ----------
function stepHtml(text, idx, r, big = false) {
  const times = P.findTimes(text);
  let out = '', at = 0;
  for (const t of times) {
    out += esc(text.slice(at, t.start)) + `<span class="hl">${esc(t.text)}</span>`;
    if (!big) {
      const running = timers.find((x) => x.recipeId === r.id && x.step === idx && x.seconds === t.seconds && !x.done);
      out += `<button class="tbtn${running ? ' running' : ''}" data-act="timer" data-sec="${t.seconds}" data-step="${idx}" data-label="${esc(t.label)}" title="Start a ${esc(t.label)} timer">${ic('timer')}${esc(t.label)}</button>`;
    }
    at = t.end;
  }
  return out + esc(text.slice(at));
}
function linkCards(r, removable) {
  return (r.links || []).map((l, i) => {
    const rm = removable ? `<button class="rm" data-act="rmlink" data-i="${i}" aria-label="Remove link">${ic('x')}</button>` : '';
    if (l.kind === 'youtube') return `<div class="lk"><button class="vid" style="${bg(l.thumb)}" data-act="openurl" data-url="${esc(l.url)}" title="Watch on YouTube"><span class="play"></span><span class="cap">${esc(l.title || 'YouTube video')}${l.seconds ? ' · ' + P.clock(l.seconds) : ''}</span></button>${rm}</div>`;
    const d = l.domain || domainOf(l.url);
    return `<div class="lk"><button class="site" data-act="openurl" data-url="${esc(l.url)}"><span class="dom"><i class="lgx" data-logo="${esc(d)}" style="width:20px;height:20px;border-radius:5px;background:#F1F3F7 center/contain no-repeat;display:block"></i>${esc(d)}</span><b>${esc(l.title || d)}</b><span class="link">Open in browser${ic('ext')}</span></button>${rm}</div>`;
  }).join('');
}
VIEWS.recipe = () => {
  const r = recipeById(view.id);
  if (!r) return VIEWS.library();
  const f = factorFor(r);
  const serv = ui.servings[r.id] || r.servings;
  return `<div class="hero" style="${bg(r.photo)}"><div class="over glass">
      <button class="btn plain sm icon" data-act="back" aria-label="Back">${ic('left')}</button>
      <div style="min-width:0;flex:1 1 380px"><h1>${esc(r.title)}</h1>
        <div class="tags">${(r.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${r.minutes ? `<span class="tag b">${P.minutesText(r.minutes)}</span>` : ''}${r.servings ? `<span class="tag b">Serves ${r.servings}</span>` : ''}</div></div>
      <div class="acts">
        <button class="btn plain sm icon" data-act="fav" aria-label="${r.fav ? 'Remove from favourites' : 'Add to favourites'}" title="${r.fav ? 'Favourite' : 'Add to favourites'}" style="color:var(--orange)">${ic('star', r.fav ? 'fill' : '')}</button>
        <button class="btn plain sm" data-act="edit">${ic('edit')}Edit</button>
        <button class="btn ghost sm" data-act="toshop">${ic('cart')}Shopping list</button>
        <button class="btn primary" data-act="cook" ${r.steps.length || r.ingredients.length ? '' : 'disabled'}>${ic('pot')}Start cooking</button>
      </div></div></div>
    <div class="cols">
      <section class="panel glass">
        <h2>${ic('basket')}Ingredients${r.servings ? `<span class="right stepper"><button data-act="serv" data-d="-1" aria-label="Fewer servings">${ic('minus')}</button>${plural(serv, 'serving')}<button data-act="serv" data-d="1" aria-label="More servings">${ic('plus')}</button></span>` : ''}</h2>
        ${r.ingredients.length ? r.ingredients.map((i) => `<button class="ing" data-act="ingpage" data-key="${esc(P.ingredientKey(i.name))}" title="Where to buy ${esc(P.ingredientLabel(i.name))}"><span class="amt">${esc(amountText(i, f)) || '—'}</span><span class="nm">${esc(i.name)}</span><span class="go">Buy${ic('right')}</span></button>`).join('') : '<p class="muted">No ingredients yet. Tap Edit to add them.</p>'}
      </section>
      <div class="stack">
        <section class="panel glass"><h2>${ic('list')}Steps<span class="right muted small">Tap a blue time to start a timer</span></h2>
          ${r.steps.length ? r.steps.map((s, i) => `<div class="step"><span class="n">${i + 1}</span><div>${stepHtml(s, i, r)}</div></div>`).join('') : '<p class="muted">No steps yet. Tap Edit to add them.</p>'}
        </section>
        <section class="panel glass"><h2>${ic('link')}Links<span class="right"><button class="link" data-act="addlink">${ic('plus')}Add link</button></span></h2>
          ${(r.links || []).length ? `<div class="links">${linkCards(r, true)}</div>` : '<p class="muted">Add the recipe website or a YouTube video so you can find it again.</p>'}
        </section>
        ${r.notes ? `<section class="panel glass"><h2>${ic('note')}Notes</h2><div class="notes-text">${esc(r.notes)}</div></section>` : ''}
      </div>
    </div>`;
};

// ---------- add / edit ----------
function blankRecipe() { return { id: '', title: '', photo: null, servings: 4, minutes: 0, ingredients: [{ amount: '', unit: '', name: '' }], steps: [''], tags: [], notes: '', links: [], fav: false }; }
function startEdit(r, mode) {
  ui.draft = JSON.parse(JSON.stringify(r || blankRecipe()));
  ui.draft.timeText = P.minutesText(ui.draft.minutes);
  ui.add = { mode: r ? 'type' : (mode || 'link'), url: '', ai: ui.keySaved && data.settings.useAi !== false, busy: false, result: null, error: '' };
  ui.dirty = false;
  go('edit', { id: r ? r.id : '' });
}
function linkPanel() {
  const a = ui.add, res = a.result;
  let found = '';
  if (a.busy) found = `<div class="found"><span class="spin dark"></span><div><b>Reading the link…</b><div class="hint">${a.ai ? 'This can take up to a minute with AI.' : 'This takes a few seconds.'}</div></div></div>`;
  else if (a.error) found = `<div class="okline warn">${ic('x')}<span>${esc(a.error)}</span></div>`;
  else if (res) {
    const d = res.draft;
    const isYt = res.source === 'youtube';
    found = `<div class="found"><div class="th" style="${bg(res.thumb || d.photo)}">${isYt ? '<span class="ytlogo"></span>' : ''}</div>
      <div style="min-width:0"><div style="font-size:19px;font-weight:700;line-height:1.3">${esc(isYt ? res.videoTitle : d.title)}</div>
      <div class="hint" style="margin:4px 0 6px">${isYt ? `${esc(res.author || 'YouTube')}${res.seconds ? ' · ' + P.clock(res.seconds) : ''}` : esc(res.domain)}</div>
      <div class="okline">${ic('check')}<span>Title, photo and ${isYt ? 'video' : 'website'} link added</span></div></div></div>
      ${res.found.length ? `<div class="okline info">${ic(d.ai ? 'spark' : 'check')}<span>Filled in from ${esc(res.found.join(' and '))}. Check them on the right.</span></div>` : ''}
      ${res.notes.map((n) => `<div class="okline warn">${ic('note')}<span>${esc(n)}</span></div>`).join('')}`;
  }
  return `<section class="panel glass" style="gap:14px">
    <div class="field"><label for="url">Paste a recipe page or YouTube link</label>
      <div class="row"><input id="url" class="input" type="url" placeholder="https://www.youtube.com/watch?v=…  or  https://…/recipe" value="${esc(a.url)}" style="flex:1">
      <button class="btn blue" data-act="fetch" ${a.busy ? 'disabled' : ''}>${a.busy ? '<span class="spin"></span>' : ic('download')}Get recipe</button></div>
      <div class="row" style="gap:8px"><button class="link" data-act="pasteurl">${ic('paste')}Paste from clipboard</button></div></div>
    <button class="ai" data-act="aitoggle" aria-pressed="${a.ai}">
      <span class="ic">${ic('spark')}</span>
      <span><span style="display:block;font-size:18px;font-weight:700">Pull out ingredients &amp; steps with AI</span><span style="display:block;font-size:16px;color:var(--ink-2)">${ui.keySaved ? 'Reads the video description or page with your own Anthropic key.' : 'Add your own Anthropic API key in Settings to use this.'}</span></span>
      <span class="toggle${a.ai && ui.keySaved ? ' on' : ''}"></span></button>
    ${found}
    <div class="hint" style="margin-top:auto">Recipe websites fill in automatically when they publish recipe data (most big sites do). No key is needed for that.</div>
  </section>`;
}
function formPanel() {
  const d = ui.draft;
  return `<section class="panel glass" style="gap:16px">
    <div class="form2">
      <div id="photo" class="photo" style="${bg(d.photo)}">${d.photo ? '' : ic('camera')}
        <div class="pa"><button data-act="pickphoto">${ic('camera')}${d.photo ? 'Change' : 'Add photo'}</button>${d.photo ? `<button data-act="rmphoto" aria-label="Remove photo">${ic('x')}</button>` : `<button data-act="urlphoto">${ic('link')}Link</button>`}</div></div>
      <div style="display:flex;flex-direction:column;gap:12px">
        <div class="field"><label for="f-title">Title</label><input id="f-title" data-f="title" value="${esc(d.title)}" placeholder="e.g. Grandma's apple pie"></div>
        <div class="row end"><div class="field" style="flex:1"><label for="f-serv">Serves</label><input id="f-serv" data-f="servings" type="number" min="0" max="200" value="${d.servings || ''}" placeholder="4"></div>
          <div class="field" style="flex:1.5"><label for="f-time">Total time</label><input id="f-time" data-f="timeText" value="${esc(d.timeText || '')}" placeholder="e.g. 1 hr 10 min"></div></div>
      </div>
    </div>
    <div class="field"><span class="lbl">Ingredients</span>
      <div class="ingrow hint" style="font-weight:600"><span>Amount</span><span>Unit</span><span>Name</span><span></span></div>
      <div id="ings" style="display:flex;flex-direction:column;gap:8px">${d.ingredients.map((i, n) => { const ph = (x) => (i.name || i.amount || i.unit ? '' : `placeholder="${x}"`); return `<div class="ingrow"><input data-ing="${n}" data-k="amount" value="${esc(i.amount)}" ${ph('2')} aria-label="Amount"><input data-ing="${n}" data-k="unit" value="${esc(i.unit)}" ${ph('cups')} aria-label="Unit" list="units"><input data-ing="${n}" data-k="name" value="${esc(i.name)}" ${ph('flour')} aria-label="Ingredient"><button class="del" data-act="rming" data-i="${n}" aria-label="Remove ingredient">${ic('trash')}</button></div>`; }).join('')}</div>
      <div class="row"><button class="link" data-act="adding">${ic('plus')}Add ingredient</button><button class="link" data-act="pasteings">${ic('paste')}Paste a list</button></div>
      <datalist id="units">${['cup', 'tbsp', 'tsp', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'pinch', 'clove', 'can', 'slice', 'stick', 'bunch', 'handful', 'piece', 'package'].map((u) => `<option value="${u}">`).join('')}</datalist>
    </div>
    <div class="field"><span class="lbl">Steps</span><span class="hint">Times like “simmer 10 minutes” become timer buttons automatically.</span>
      <div id="steps" style="display:flex;flex-direction:column;gap:10px">${d.steps.map((s, n) => `<div class="steprow"><span class="n">${n + 1}</span><div><textarea data-step="${n}" rows="2" placeholder="Describe this step" aria-label="Step ${n + 1}">${esc(s)}</textarea><div class="detected" data-det="${n}">${detected(s)}</div></div><button class="del" data-act="rmstep" data-i="${n}" aria-label="Remove step">${ic('trash')}</button></div>`).join('')}</div>
      <div class="row"><button class="link" data-act="addstep">${ic('plus')}Add step</button><button class="link" data-act="pastesteps">${ic('paste')}Paste steps</button></div>
    </div>
    <div class="field"><span class="lbl">Tags</span><div class="taginput">${d.tags.map((t, n) => `<span class="chip">${esc(t)}<button data-act="rmtag" data-i="${n}" aria-label="Remove tag ${esc(t)}">${ic('x', 'x')}</button></span>`).join('')}<input id="taginp" placeholder="Type a tag and press Enter (e.g. Dinner)" aria-label="Add a tag"></div></div>
    <div class="field"><label for="f-notes">Notes</label><textarea id="f-notes" data-f="notes" rows="3" placeholder="Tips, swaps, who loved it…">${esc(d.notes)}</textarea></div>
    <div class="field"><span class="lbl">Links</span>${d.links.length ? `<div class="links">${linkCards(d, true)}</div>` : ''}<div class="row"><button class="link" data-act="addlink">${ic('plus')}Add website or YouTube link</button></div></div>
  </section>`;
}
function detected(s) { return P.findTimes(s).map((t) => `<span>${ic('timer')}${esc(t.label)} timer</span>`).join(''); }
VIEWS.edit = () => {
  const d = ui.draft;
  if (!d) return VIEWS.library();
  const isNew = !d.id;
  return `<div class="row" style="flex-wrap:wrap"><h1 class="title">${isNew ? 'Add a recipe' : 'Edit recipe'}</h1>
      ${isNew ? `<div class="seg glass"><button class="${ui.add.mode === 'link' ? 'on' : ''}" data-act="mode" data-mode="link">${ic('link')}From a link</button><button class="${ui.add.mode === 'type' ? 'on' : ''}" data-act="mode" data-mode="type">${ic('keyb')}Type it in</button></div>` : ''}
      <span class="spacer"></span>
      ${isNew ? '' : `<button class="btn danger sm" data-act="delete">${ic('trash')}Delete</button>`}
      <button class="btn plain sm" data-act="cancel">Cancel</button>
      <button class="btn primary" data-act="saverecipe">${ic('check')}Save recipe</button></div>
    ${isNew && ui.add.mode === 'link' ? `<div class="split">${linkPanel()}${formPanel()}</div>` : formPanel()}`;
};
after.edit = () => {
  const photo = $('#photo');
  if (photo) {
    photo.ondragover = (e) => { e.preventDefault(); photo.classList.add('drag'); };
    photo.ondragleave = () => photo.classList.remove('drag');
    photo.ondrop = async (e) => {
      e.preventDefault(); photo.classList.remove('drag');
      const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
      if (f) return setPhoto(await window.desk.imageFromBytes(new Uint8Array(await f.arrayBuffer()), f.type));
      const u = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
      if (u) setPhoto(await window.desk.imageFromUrl(u).catch((er) => (toast(er.message), null)));
    };
  }
  const ti = $('#taginp');
  if (ti) ti.onkeydown = (e) => {
    if ((e.key === 'Enter' || e.key === ',') && ti.value.trim()) {
      e.preventDefault();
      const t = ti.value.trim().replace(/,$/, '');
      if (!ui.draft.tags.some((x) => x.toLowerCase() === t.toLowerCase())) ui.draft.tags.push(t.charAt(0).toUpperCase() + t.slice(1));
      ui.dirty = true; renderKeep('#taginp');
    } else if (e.key === 'Backspace' && !ti.value && ui.draft.tags.length) { ui.draft.tags.pop(); ui.dirty = true; renderKeep('#taginp'); }
  };
};
function setPhoto(u) { if (!u) return; ui.draft.photo = u; ui.dirty = true; renderKeep(); }
function renderKeep(focusSel) {
  const m = $('#main'), top = m.scrollTop;
  render();
  m.scrollTop = top;
  if (focusSel) { const el = $(focusSel); if (el) { el.focus(); if (el.setSelectionRange && el.type !== 'number') { const n = el.value.length; el.setSelectionRange(n, n); } } }
}
function applyDraft(res) {
  const d = ui.draft, n = res.draft;
  const keep = (k) => (Array.isArray(d[k]) ? d[k].some((x) => (typeof x === 'string' ? x.trim() : x.name)) : d[k]);
  d.title = n.title || d.title;
  d.photo = n.photo || d.photo;
  if (n.servings) d.servings = n.servings;
  if (n.minutes) { d.minutes = n.minutes; d.timeText = P.minutesText(n.minutes); }
  if (n.ingredients.length || !keep('ingredients')) d.ingredients = n.ingredients.length ? n.ingredients : [{ amount: '', unit: '', name: '' }];
  if (n.steps.length || !keep('steps')) d.steps = n.steps.length ? n.steps : [''];
  if (n.tags.length) d.tags = [...new Set([...d.tags, ...n.tags])].slice(0, 8);
  for (const l of n.links) if (!d.links.some((x) => x.url === l.url)) d.links.push(l);
  ui.dirty = true;
}
async function fetchRecipe() {
  const url = ($('#url')?.value || ui.add.url).trim();
  ui.add.url = url;
  if (!url) { toast('Paste a link first.'); $('#url')?.focus(); return; }
  ui.add.busy = true; ui.add.error = ''; ui.add.result = null; renderKeep();
  try {
    const res = await window.desk.recipeFromLink(url, { ai: ui.add.ai && ui.keySaved });
    ui.add.result = res;
    applyDraft(res);
  } catch (e) { ui.add.error = cleanErr(e); }
  ui.add.busy = false;
  if (view.name === 'edit') renderKeep();
}
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function saveRecipe() {
  const d = ui.draft;
  d.title = d.title.trim();
  if (!d.title) { toast('Give the recipe a title first.'); $('#f-title')?.focus(); return; }
  const r = {
    id: d.id || uid(), title: d.title, photo: d.photo || null,
    servings: Math.max(0, Math.min(200, parseInt(d.servings, 10) || 0)),
    minutes: P.parseMinutes(d.timeText) || 0,
    ingredients: d.ingredients.map((i) => ({ amount: P.tidyAmount(i.amount || ''), unit: (i.unit || '').trim(), name: (i.name || '').trim() })).filter((i) => i.name),
    steps: d.steps.map((s) => s.trim()).filter(Boolean), tags: d.tags, notes: (d.notes || '').trim(), links: d.links, fav: !!d.fav,
    created: d.created || Date.now(), updated: Date.now(), lastCooked: d.lastCooked || 0,
  };
  const i = data.recipes.findIndex((x) => x.id === r.id);
  if (i >= 0) data.recipes[i] = r; else data.recipes.unshift(r);
  await flush(); persist();
  ui.dirty = false; ui.draft = null;
  hist.length = 0; hist.push({ name: 'library' });
  view = { name: 'recipe', id: r.id }; render(); $('#main').scrollTop = 0;
  toast(i >= 0 ? 'Recipe saved.' : 'Recipe added to your library.');
}

// ---------- ingredients ----------
VIEWS.ingredients = () => {
  const list = ingIndex();
  if (!list.length) return `<h1 class="title">Ingredients</h1><div class="glass empty"><div class="big">${ic('basket')}</div><h2>No ingredients yet</h2><p>Every ingredient in your recipes gets its own page here, with the recipes that use it and where to buy it.</p><button class="btn primary" data-act="new">${ic('plus')}Add a recipe</button></div>`;
  const key = view.key && list.some((x) => x.key === view.key) ? view.key : (view.key || list[0].key);
  const e = list.find((x) => x.key === key) || { key, name: P.titleCase(key), recipes: new Set() };
  return `<div class="ingcols">
    <section class="panel glass" style="gap:8px">
      <label class="search" style="min-height:56px;padding:0 14px;border-radius:14px;background:#fff;border:1.5px solid rgba(19,32,58,.16)">${ic('search')}<input id="ingq" type="search" placeholder="Find an ingredient" value="${esc(ui.ingQ)}" aria-label="Find an ingredient" style="min-height:52px;font-size:18px"></label>
      <div class="ilist" id="ilist">${ingList(list, key)}</div>
    </section>
    <section class="panel glass" style="gap:18px;padding:24px 26px">${ingDetail(e)}</section></div>`;
};
function ingList(list, key) {
  const q = ui.ingQ.trim().toLowerCase();
  const items = list.filter((x) => !q || x.name.toLowerCase().includes(q) || x.key.includes(q));
  if (!items.length) return `<p class="muted" style="padding:10px">No ingredient called “${esc(ui.ingQ)}”.</p>`;
  let last = '', out = '';
  for (const x of items) {
    const L = x.name.charAt(0).toUpperCase();
    if (!q && L !== last) { out += `<div class="letter">${esc(L)}</div>`; last = L; }
    const store = storeById(data.ingredients[x.key]?.store);
    out += `<button class="res${x.key === key ? ' on' : ''}" data-act="ingpage" data-key="${esc(x.key)}" data-replace="1"><span class="dot">${store ? ic('star', 'fill') : ic('basket')}</span><span>${esc(x.name)}<small>${x.recipes.size ? 'in ' + plural(x.recipes.size, 'recipe') : 'on your shopping list'}</small></span>${ic('right', 'ch')}</button>`;
  }
  return out;
}
function ingDetail(e) {
  const p = data.ingredients[e.key] || { store: '', notes: '' };
  const recipes = [...e.recipes].map(recipeById).filter(Boolean);
  const stores = enabledStores();
  const favStore = storeById(p.store);
  const ordered = favStore ? [favStore, ...stores.filter((s) => s.id !== favStore.id)] : stores;
  return `<div class="ihead"><div class="badge">${ic('basket')}</div><div><h1>${esc(e.name)}</h1><div class="sub">${recipes.length ? `Used in ${plural(recipes.length, 'of your recipe').replace('recipes', 'recipes')}` : 'Not used in a recipe yet'}</div></div>
      <span class="spacer"></span><button class="btn ghost sm" data-act="ingshop" data-key="${esc(e.key)}">${ic('cart')}Add to shopping list</button></div>
    ${recipes.length ? `<div class="used">${recipes.map((r) => `<button class="mini" data-act="open" data-id="${r.id}"><span class="t" style="${bg(r.photo)}"></span>${esc(r.title)}</button>`).join('')}</div>` : ''}
    <div><h2 style="font:700 22px var(--display);display:flex;gap:10px;align-items:center;margin-bottom:12px">${ic('store')}Where to buy <span class="muted small" style="font-weight:500;font-family:var(--font)">— opens a search in your browser</span></h2>
      <div class="stores">${ordered.map((s) => `<button class="store${favStore && s.id === favStore.id ? ' fav' : ''}" data-act="shopat" data-store="${s.id}" data-q="${esc(e.name)}" title="Search ${esc(s.name)} for ${esc(e.name)}"><span class="lg" data-logo="${esc(s.domain || domainOf(s.url))}"></span>${esc(s.name)}${ic('ext', 'e')}</button>`).join('')}
      <button class="store" data-act="nav" data-to="settings" style="color:var(--blue-d)"><span class="lg" style="background:var(--blue-soft);color:var(--blue)">${ic('plus')}</span>Add a store</button></div></div>
    <div class="row end" style="align-items:flex-start;gap:16px;flex-wrap:wrap">
      <div class="field" style="width:300px"><label for="mystore">My store for ${esc(e.name.toLowerCase())}</label>
        <select id="mystore" data-key="${esc(e.key)}"><option value="">No favourite yet</option>${allStores().map((s) => `<option value="${s.id}" ${p.store === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="field" style="flex:1;min-width:260px"><label for="ingnotes">My notes</label><textarea id="ingnotes" data-key="${esc(e.key)}" rows="2" placeholder="Brand, size, which aisle…">${esc(p.notes)}</textarea></div>
    </div>`;
}

// ---------- what can I make ----------
VIEWS.make = () => {
  const list = ingIndex().filter((x) => x.recipes.size);
  if (!list.length) return `<h1 class="title">What can I make?</h1><div class="glass empty"><div class="big">${ic('basket')}</div><h2>Add a few recipes first</h2><p>Then pick what's in your kitchen and see which recipes you can cook.</p></div>`;
  return `<div><h1 class="title">What can I make?</h1><div class="sub">Tap what you have. Recipes you can make with the fewest extra things show first.</div></div>
    <section class="panel glass" style="gap:14px">
      <div class="row" style="flex-wrap:wrap"><label class="search" style="flex:1;min-width:280px;min-height:56px;padding:0 14px;border-radius:14px;background:#fff;border:1.5px solid rgba(19,32,58,.16)">${ic('search')}<input id="makeq" type="search" placeholder="Find an ingredient" value="${esc(ui.makeQ)}" style="min-height:52px;font-size:18px" aria-label="Find an ingredient"></label>
        <button class="check" data-act="basics"><span class="box${ui.basics ? ' on' : ''}">${ic('check')}</span>Count salt, pepper, oil &amp; water as on hand</button>
        ${ui.make.size ? `<button class="btn plain sm" data-act="clearmake">${ic('x')}Clear (${ui.make.size})</button>` : ''}</div>
      <div class="chips" id="makechips">${makeChips(list)}</div>
    </section>
    <div id="makeres">${makeResults()}</div>`;
};
function makeChips(list) {
  const q = ui.makeQ.trim().toLowerCase();
  return list.filter((x) => !q || x.name.toLowerCase().includes(q) || ui.make.has(x.key))
    .filter((x) => !(ui.basics && BASICS.has(x.key)))
    .map((x) => `<button class="chip or${ui.make.has(x.key) ? ' on' : ''}" data-act="pick" data-key="${esc(x.key)}" aria-pressed="${ui.make.has(x.key)}">${ui.make.has(x.key) ? ic('check') : ''}${esc(x.name)}</button>`).join('');
}
function makeResults() {
  if (!ui.make.size) return `<div class="glass empty"><div class="big">${ic('basket')}</div><h2>Pick some ingredients</h2><p>Choose a few things from your fridge or pantry above.</p></div>`;
  const rows = [];
  for (const r of data.recipes) {
    const keys = [...new Set(r.ingredients.map((i) => P.ingredientKey(i.name)).filter(Boolean))];
    const used = keys.filter((k) => ui.make.has(k));
    if (!used.length) continue;
    const missing = keys.filter((k) => !ui.make.has(k) && !(ui.basics && BASICS.has(k)));
    rows.push({ r, have: keys.length - missing.length, total: keys.length, missing });
  }
  rows.sort((a, b) => a.missing.length - b.missing.length || b.have - a.have);
  if (!rows.length) return `<div class="glass empty"><h2>No recipe uses those yet</h2><p>Try picking a few more ingredients.</p></div>`;
  return `<div class="grid">${rows.map((x) => card(x.r, x.missing.length
    ? `<div class="why miss">You have ${x.have} of ${x.total} · Need: ${esc(x.missing.slice(0, 4).map(ingLabelFor).join(', ').toLowerCase())}${x.missing.length > 4 ? '…' : ''}</div>`
    : `<div class="why">${ic('check')} You have everything</div>`)).join('')}</div>`;
}

// ---------- shopping list ----------
function addToShopping(r) {
  const f = factorFor(r);
  let n = 0;
  for (const i of r.ingredients) {
    const key = P.ingredientKey(i.name);
    if (data.shopping.some((s) => s.recipeId === r.id && s.key === key && !s.done)) continue;
    data.shopping.push({ id: uid(), key, name: i.name, amount: P.scaleAmount(i.amount, f), unit: i.unit, recipeId: r.id, recipeTitle: r.title, done: false });
    n++;
  }
  persist(); renderSide();
  return n;
}
VIEWS.shopping = () => {
  const items = data.shopping;
  const groups = new Map();
  for (const s of items) { const g = s.recipeTitle || 'Other things'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(s); }
  const ticked = items.filter((s) => s.done).length;
  return `<div class="row" style="flex-wrap:wrap"><div><h1 class="title">Shopping list</h1><div class="sub">${items.length ? `${items.length - ticked} to get · tick what you already have or have bought` : 'Add a recipe\'s ingredients from its page, or add things here.'}</div></div>
      <span class="spacer"></span>${ticked ? `<button class="btn plain sm" data-act="rmticked">${ic('check')}Remove ticked (${ticked})</button>` : ''}${items.length ? `<button class="btn danger sm" data-act="clearshop">${ic('trash')}Clear list</button>` : ''}</div>
    <div class="row glass" style="padding:12px;border-radius:18px"><input id="shopadd" class="input" placeholder="Add an item, e.g. 2 lemons" style="flex:1" aria-label="Add an item"><button class="btn blue" data-act="shopadd">${ic('plus')}Add</button></div>
    ${[...groups].map(([g, list]) => `<section class="panel glass" style="gap:4px"><h2>${ic(g === 'Other things' ? 'cart' : 'pot')}${esc(g)}<span class="right muted small">${list.filter((s) => !s.done).length} left</span></h2>
      ${list.map((s) => { const st = storeById(data.ingredients[s.key]?.store); return `<div class="shop${s.done ? ' done' : ''}">
        <button class="txt" data-act="shoptick" data-id="${s.id}" aria-pressed="${s.done}"><span class="box">${ic('check')}</span><span style="margin-left:8px"><b>${esc([s.amount, s.unit].filter(Boolean).join(' '))}</b>${esc(s.name)}</span></button>
        <span class="act">${st ? `<button class="storebtn" data-act="shopat" data-store="${st.id}" data-q="${esc(P.ingredientLabel(s.name))}" title="Search ${esc(st.name)}"><i data-logo="${esc(st.domain || domainOf(st.url))}"></i>${esc(st.name)}</button>` : ''}
        <button class="storebtn" data-act="ingpage" data-key="${esc(s.key)}">${ic('store')}Where to buy</button>
        <button class="del" data-act="shoprm" data-id="${s.id}" aria-label="Remove ${esc(s.name)}">${ic('x')}</button></span></div>`; }).join('')}</section>`).join('')}
    ${items.length ? '' : `<div class="glass empty"><div class="big">${ic('cart')}</div><h2>Your list is empty</h2><p>Open a recipe and tap “Shopping list” to add everything it needs. Then tick off what you already have.</p></div>`}`;
};

// ---------- settings ----------
VIEWS.settings = () => {
  const s = data.settings;
  const on = s.stores || DEFAULT_STORES;
  return `<h1 class="title">Settings</h1>
  <section class="panel glass"><h2>${ic('spark')}AI helper <span class="right muted small">optional</span></h2>
    <p class="muted">With your own Anthropic API key, the app can read a YouTube video's description or a recipe page that has no recipe data, and write out the ingredients and steps for you. It uses Claude Opus 5.5. Each use is billed to your key.</p>
    ${ui.keySaved
      ? `<div class="settings-row"><span class="okline" style="font-size:18px">${ic('check')}<span>Your key is saved, encrypted with your computer’s secure storage.</span></span><span class="grow"></span><button class="btn danger sm" data-act="rmkey">${ic('trash')}Remove key</button></div>
         <button class="check" data-act="useai"><span class="box${s.useAi !== false ? ' on' : ''}">${ic('check')}</span>Turn on AI by default when adding from a link</button>`
      : `<div class="row end"><div class="field" style="flex:1"><label for="apikey">Anthropic API key</label><input id="apikey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"></div><button class="btn blue" data-act="savekey">${ic('key')}Save key</button></div>
         <div class="hint">${ui.keySecure ? 'The key is encrypted with your computer’s secure storage and only sent to Anthropic.' : 'Secure storage is not available, so a key can’t be saved on this computer.'} Get a key at console.anthropic.com.</div>`}
  </section>
  <section class="panel glass"><h2>${ic('text')}Text size</h2>
    <div class="seg" style="background:rgba(19,32,58,.06)"><button class="${s.textSize !== 'xl' ? 'on' : ''}" data-act="textsize" data-v="large">Large</button><button class="${s.textSize === 'xl' ? 'on' : ''}" data-act="textsize" data-v="xl" style="font-size:20px">Extra large</button></div>
  </section>
  <section class="panel glass"><h2>${ic('store')}Stores for “Where to buy”</h2>
    <div class="storegrid">${STORES.map((st) => `<button class="check" data-act="storetoggle" data-id="${st.id}"><span class="box${on.includes(st.id) ? ' on' : ''}">${ic('check')}</span><i data-logo="${st.domain}"></i>${esc(st.name)}</button>`).join('')}</div>
    ${(s.customStores || []).length ? `<div class="lbl" style="margin-top:6px">Your stores</div>${s.customStores.map((c) => `<div class="settings-row"><i data-logo="${esc(domainOf(c.url))}" style="width:32px;height:32px;border-radius:8px;background:#F1F3F7 center/contain no-repeat;display:block"></i><span class="grow"><b>${esc(c.name)}</b><br><span class="hint">${esc(c.url)}</span></span><button class="btn plain sm" data-act="rmstore" data-id="${c.id}">${ic('trash')}Remove</button></div>`).join('')}` : ''}
    <div class="row end" style="flex-wrap:wrap"><div class="field" style="width:240px"><label for="csname">Add your own store</label><input id="csname" placeholder="Store name"></div>
      <div class="field" style="flex:1;min-width:300px"><label for="csurl">Its search link, with {q} where the search words go</label><input id="csurl" placeholder="https://www.mystore.com/search?q={q}"></div>
      <button class="btn blue" data-act="addstore">${ic('plus')}Add store</button></div>
  </section>
  <section class="panel glass"><h2>${ic('shield')}Your data</h2>
    <p class="muted">Recipes, photos and lists are kept on this computer only. Make a backup file to keep them safe or move them to another computer.</p>
    <div class="row" style="flex-wrap:wrap"><button class="btn blue sm" data-act="export">${ic('download')}Save a backup</button><button class="btn plain sm" data-act="import">${ic('upload')}Restore a backup</button><button class="btn plain sm" data-act="folder">${ic('folder')}Open data folder</button></div>
  </section>`;
};

// ---------- cooking mode ----------
function startCook(r) {
  cook = { id: r.id, step: 0, ing: new Set(), done: new Set(), factor: factorFor(r) };
  window.desk.awake(true);
  r.lastCooked = Date.now(); persist();
  $('#cook').hidden = false; $('#shell').hidden = true;
  renderCook(); renderDock();
}
function exitCook() {
  cook = null;
  window.desk.awake(false);
  $('#cook').hidden = true; $('#cook').innerHTML = ''; $('#shell').hidden = false;
  render();
}
function renderCook() {
  const r = recipeById(cook.id);
  if (!r) return exitCook();
  const n = r.steps.length;
  const s = r.steps[cook.step] || '';
  const times = P.findTimes(s);
  const serv = r.servings ? Math.round(r.servings * cook.factor) : 0;
  $('#cook').innerHTML = `<div class="cookbar glass">
      <button class="btn plain sm" data-act="exitcook">${ic('x')}Exit</button>
      <h2>${esc(r.title)}</h2><span class="spacer"></span>
      <span class="pill awake" title="Your screen won't turn off while cooking mode is open">${ic('sun')}Screen stays on</span>
      ${serv ? `<span class="pill blue">${ic('users')}${plural(serv, 'serving')}</span>` : ''}
    </div>
    <div class="cookgrid">
      <section class="panel glass" style="gap:2px">
        <h2>${ic('basket')}Ingredients <span class="right muted small">${cook.ing.size} of ${r.ingredients.length}</span></h2>
        ${r.ingredients.map((i, k) => `<button class="chk${cook.ing.has(k) ? ' done' : ''}" data-act="cking" data-i="${k}" aria-pressed="${cook.ing.has(k)}"><span class="box">${ic('check')}</span><span class="t"><b>${esc(amountText(i, cook.factor))}</b> ${esc(i.name)}</span></button>`).join('') || '<p class="muted">No ingredients listed.</p>'}
      </section>
      <section class="stage glass">
        ${n ? `<div class="prog">${r.steps.map((_, k) => `<button class="${cook.done.has(k) ? 'd' : k === cook.step ? 'c' : ''}" data-act="gostep" data-i="${k}" aria-label="Go to step ${k + 1}"></button>`).join('')}</div>
        <div class="stepno">Step ${cook.step + 1} of ${n}</div>
        <div class="bigstep">${stepHtml(s, cook.step, r, true)}</div>
        ${times.length ? `<div class="row" style="flex-wrap:wrap">${times.map((t) => { const run = timers.find((x) => x.recipeId === r.id && x.step === cook.step && x.seconds === t.seconds && !x.done); return `<button class="tbig${run ? ' running' : ''}" data-act="timer" data-sec="${t.seconds}" data-step="${cook.step}" data-label="${esc(t.label)}">${ic('timer')}${run ? 'Timer running' : `Start ${esc(t.label)} timer`}</button>`; }).join('')}</div>` : ''}
        <button class="mark" data-act="ckstep" aria-pressed="${cook.done.has(cook.step)}"><span class="box${cook.done.has(cook.step) ? ' on' : ''}">${ic('check')}</span>${cook.done.has(cook.step) ? 'Step done' : 'Mark this step done'}</button>
        <div class="navrow"><button class="btn plain" data-act="prevstep" ${cook.step ? '' : 'disabled'}>${ic('left')}Back</button>
          ${cook.step < n - 1 ? `<button class="btn primary" data-act="nextstep">Next step${ic('right')}</button>` : `<button class="btn primary" data-act="finishcook">${ic('check')}Finish cooking</button>`}</div>`
        : `<div class="bigstep">This recipe has no steps yet.</div><div class="navrow"><button class="btn primary" data-act="exitcook">${ic('check')}Done</button></div>`}
      </section>
      <section class="timers glass" id="cooktimers">${timersPanel(true)}</section>
    </div>`;
}

// ---------- timers ----------
function startTimer(sec, label, recipe, step) {
  const t = { id: uid(), seconds: sec, total: sec, endAt: Date.now() + sec * 1000, left: sec, paused: false, done: false, label, recipeId: recipe?.id || '', recipeTitle: recipe?.title || '', step: step ?? -1, stepText: step >= 0 ? `Step ${step + 1}` : '' };
  timers.push(t);
  ensureAudio();
  toast(`${label} timer started.`);
  refreshTimers(true);
}
function timeLeft(t) { return t.paused ? t.left : Math.max(0, (t.endAt - Date.now()) / 1000); }
function timerHtml(t) {
  const left = timeLeft(t);
  const C = 2 * Math.PI * 30;
  const sub = cook && cook.id === t.recipeId ? t.stepText : [t.stepText, t.recipeTitle].filter(Boolean).join(' · ');
  if (t.done) return `<div class="timer done" data-tid="${t.id}"><div class="bell">${ic('bell')}</div><div><div class="tv">Done!</div><div class="tl">${esc(t.label)}${sub ? ' · ' + esc(sub) : ''}</div><div class="tb"><button data-act="tstop" data-id="${t.id}">Stop</button><button data-act="tadd" data-id="${t.id}">+1 min</button></div></div></div>`;
  return `<div class="timer${t.paused ? ' paused' : ''}" data-tid="${t.id}"><div class="ring"><svg viewBox="0 0 70 70"><circle cx="35" cy="35" r="30" fill="none" stroke="rgba(19,32,58,.1)" stroke-width="7"/><circle data-ring="${t.id}" cx="35" cy="35" r="30" fill="none" stroke="${t.paused ? '#9AA3B5' : '#1C64D9'}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - left / t.total)}"/></svg></div>
    <div style="min-width:0"><div class="tv" data-tv="${t.id}">${P.clock(left)}</div><div class="tl">${esc(t.label)}${sub ? ' · ' + esc(sub) : ''}</div>
    <div class="tb"><button data-act="tpause" data-id="${t.id}" aria-label="${t.paused ? 'Resume' : 'Pause'}">${ic(t.paused ? 'play' : 'pause')}</button><button data-act="tadd" data-id="${t.id}">+1 min</button><button data-act="tstop" data-id="${t.id}" aria-label="Cancel timer">${ic('x')}</button></div></div></div>`;
}
function timersPanel(inCook) {
  const list = [...timers].sort((a, b) => (b.done - a.done) || timeLeft(a) - timeLeft(b));
  return `<h3>${ic('timer')}Timers</h3>${list.map(timerHtml).join('') || `<p class="notimers">${inCook ? 'Tap a blue time in a step to start a timer. You can run several at once.' : ''}</p>`}
    <button class="btn plain sm" data-act="customtimer" style="margin-top:auto">${ic('plus')}Custom timer</button>`;
}
function renderDock() {
  const d = $('#dock');
  if (cook || !timers.length) { d.hidden = true; d.innerHTML = ''; return; }
  d.hidden = false;
  d.className = 'glass';
  d.innerHTML = [...timers].sort((a, b) => (b.done - a.done) || timeLeft(a) - timeLeft(b)).map(timerHtml).join('');
}
function refreshTimers(full) {
  if (cook) { const c = $('#cooktimers'); if (c) c.innerHTML = timersPanel(true); if (full) renderCook(); }
  else if (full && view.name === 'recipe') renderKeep();
  renderDock();
}
setInterval(() => {
  let changed = false;
  for (const t of timers) {
    if (t.done || t.paused) continue;
    const left = timeLeft(t);
    const tv = $$(`[data-tv="${t.id}"]`);
    tv.forEach((el) => (el.textContent = P.clock(left)));
    const C = 2 * Math.PI * 30;
    $$(`[data-ring="${t.id}"]`).forEach((el) => el.setAttribute('stroke-dashoffset', C * (1 - left / t.total)));
    if (left <= 0) { t.done = true; t.doneAt = Date.now(); changed = true; alertDone(t); }
  }
  if (changed) refreshTimers(true);
}, 250);

let audio = null, ringing = null;
function ensureAudio() { try { audio ||= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch {} }
function chime() {
  if (!audio) return;
  const now = audio.currentTime;
  [[880, 0], [1318.5, 0.18], [1760, 0.36], [1318.5, 0.9], [1760, 1.08]].forEach(([f, at]) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, now + at); g.gain.exponentialRampToValueAtTime(0.35, now + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.55);
    o.connect(g).connect(audio.destination); o.start(now + at); o.stop(now + at + 0.6);
  });
}
function alertDone(t) {
  window.desk.notify(`${t.label} timer is done`, [t.recipeTitle, t.stepText].filter(Boolean).join(' · ') || 'Recipes');
  ensureAudio(); chime();
  if (!ringing) ringing = setInterval(() => {
    const live = timers.filter((x) => x.done && Date.now() - x.doneAt < 90000);
    if (!live.length) { clearInterval(ringing); ringing = null; return; }
    chime();
  }, 3000);
}

// ---------- events ----------
const ACT = {
  nav: (b) => { if (b.dataset.to === 'ingredients') ui.ingQ = ''; go(b.dataset.to); },
  new: (b) => startEdit(null, b.dataset.mode),
  open: (b) => go('recipe', { id: b.dataset.id }),
  back: () => back(),
  tag: (b) => { ui.tag = b.dataset.tag; renderKeep(); },
  clearq: () => { ui.q = ''; ui.tag = 'all'; renderKeep('#q'); },
  fav: () => { const r = recipeById(view.id); r.fav = !r.fav; persist(); renderKeep(); },
  edit: () => startEdit(recipeById(view.id)),
  serv: (b) => { const r = recipeById(view.id); const cur = ui.servings[r.id] || r.servings; ui.servings[r.id] = Math.max(1, Math.min(99, cur + +b.dataset.d)); renderKeep(); },
  toshop: () => { const r = recipeById(view.id); const n = addToShopping(r); toast(n ? `Added ${plural(n, 'ingredient')} to your shopping list.` : 'These are already on your shopping list.', 'View list', () => go('shopping')); },
  cook: () => startCook(recipeById(view.id)),
  ingpage: (b) => { ui.ingQ = b.dataset.replace ? ui.ingQ : ''; if (b.dataset.replace) { view.key = b.dataset.key; renderKeep(); } else go('ingredients', { key: b.dataset.key }); },
  openurl: (b) => window.desk.open(b.dataset.url),
  timer: (b) => { const r = recipeById(cook ? cook.id : view.id); startTimer(+b.dataset.sec, b.dataset.label, r, +b.dataset.step); },
  addlink: async () => {
    const url = await dialog({ title: 'Add a link', field: { label: 'Website or YouTube link', placeholder: 'https://…', type: 'url' }, ok: 'Add link' });
    if (!url || !url.trim()) return;
    toast('Reading the link…');
    try {
      const info = await window.desk.linkInfo(url.trim());
      const target = view.name === 'edit' ? ui.draft : recipeById(view.id);
      if (target.links.some((l) => l.url === info.url)) return toast('That link is already here.');
      target.links.push(info);
      if (!target.photo && info.thumb) target.photo = info.thumb;
      if (view.name === 'edit') ui.dirty = true; else persist();
      renderKeep(); toast('Link added.');
    } catch (e) { toast(cleanErr(e)); }
  },
  rmlink: async (b) => {
    const target = view.name === 'edit' ? ui.draft : recipeById(view.id);
    if (!(await dialog({ title: 'Remove this link?', text: target.links[+b.dataset.i].title, ok: 'Remove', danger: true }))) return;
    target.links.splice(+b.dataset.i, 1);
    if (view.name === 'edit') ui.dirty = true; else persist();
    renderKeep();
  },
  mode: (b) => { ui.add.mode = b.dataset.mode; renderKeep(); },
  fetch: () => fetchRecipe(),
  pasteurl: async () => { try { const t = await navigator.clipboard.readText(); if (t) { ui.add.url = t.trim(); renderKeep('#url'); } } catch { $('#url').focus(); toast('Press Ctrl+V to paste.'); } },
  aitoggle: () => {
    if (!ui.keySaved) return toast('Add your Anthropic API key in Settings first.', 'Open Settings', () => go('settings'));
    ui.add.ai = !ui.add.ai; renderKeep();
  },
  pickphoto: async () => { try { setPhoto(await window.desk.pickImage()); } catch (e) { toast(cleanErr(e)); } },
  urlphoto: async () => {
    const u = await dialog({ title: 'Photo from a link', field: { label: 'Link to a picture', placeholder: 'https://…/photo.jpg', type: 'url' }, ok: 'Use photo' });
    if (u) try { setPhoto(await window.desk.imageFromUrl(u)); } catch (e) { toast(cleanErr(e)); }
  },
  rmphoto: () => { ui.draft.photo = null; ui.dirty = true; renderKeep(); },
  adding: () => { ui.draft.ingredients.push({ amount: '', unit: '', name: '' }); renderKeep(`[data-ing="${ui.draft.ingredients.length - 1}"][data-k="amount"]`); },
  rming: (b) => { ui.draft.ingredients.splice(+b.dataset.i, 1); if (!ui.draft.ingredients.length) ui.draft.ingredients.push({ amount: '', unit: '', name: '' }); ui.dirty = true; renderKeep(); },
  pasteings: async () => {
    const t = await dialog({ title: 'Paste ingredients', text: 'One ingredient per line. Amounts and units are split out for you.', field: { label: 'Ingredients', multiline: true, placeholder: '2 cups flour\n1 tsp salt\n3 large eggs' }, ok: 'Add them' });
    if (!t) return;
    const list = t.split(/\r?\n/).map(P.parseIngredient).filter((x) => x && x.name);
    ui.draft.ingredients = [...ui.draft.ingredients.filter((i) => i.name.trim()), ...list];
    if (!ui.draft.ingredients.length) ui.draft.ingredients.push({ amount: '', unit: '', name: '' });
    ui.dirty = true; renderKeep(); toast(`Added ${plural(list.length, 'ingredient')}.`);
  },
  addstep: () => { ui.draft.steps.push(''); renderKeep(`[data-step="${ui.draft.steps.length - 1}"]`); },
  rmstep: (b) => { ui.draft.steps.splice(+b.dataset.i, 1); if (!ui.draft.steps.length) ui.draft.steps.push(''); ui.dirty = true; renderKeep(); },
  pastesteps: async () => {
    const t = await dialog({ title: 'Paste steps', text: 'Each line or numbered item becomes a step.', field: { label: 'Steps', multiline: true, placeholder: '1. Heat the oven to 350°F.\n2. Mix the dry ingredients.' }, ok: 'Add them' });
    if (!t) return;
    const list = t.split(/\r?\n|(?=\s\d{1,2}[.)]\s)/).map((s) => s.replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, '').trim()).filter(Boolean);
    ui.draft.steps = [...ui.draft.steps.filter((s) => s.trim()), ...list];
    if (!ui.draft.steps.length) ui.draft.steps.push('');
    ui.dirty = true; renderKeep(); toast(`Added ${plural(list.length, 'step')}.`);
  },
  rmtag: (b) => { ui.draft.tags.splice(+b.dataset.i, 1); ui.dirty = true; renderKeep(); },
  saverecipe: () => saveRecipe(),
  cancel: () => { const id = ui.draft?.id; go(id ? 'recipe' : 'library', id ? { id } : {}); },
  delete: async () => {
    const d = ui.draft;
    if (!(await dialog({ title: 'Delete this recipe?', text: `“${d.title}” will be removed from your library. This can't be undone unless you have a backup.`, ok: 'Delete', danger: true }))) return;
    data.recipes = data.recipes.filter((r) => r.id !== d.id);
    ui.dirty = false; persist(); hist.length = 0; go('library', {}, false); toast('Recipe deleted.');
  },
  shopat: (b) => { const s = storeById(b.dataset.store); if (s) window.desk.open(storeUrl(s, b.dataset.q)); },
  ingshop: (b) => {
    const key = b.dataset.key, name = ingLabelFor(key);
    if (data.shopping.some((s) => s.key === key && !s.done)) return toast(`${name} is already on your list.`, 'View list', () => go('shopping'));
    data.shopping.push({ id: uid(), key, name, amount: '', unit: '', recipeId: '', recipeTitle: '', done: false });
    persist(); renderSide(); toast(`${name} added to your shopping list.`, 'View list', () => go('shopping'));
  },
  pick: (b) => { const k = b.dataset.key; ui.make.has(k) ? ui.make.delete(k) : ui.make.add(k); $('#makechips').innerHTML = makeChips(ingIndex().filter((x) => x.recipes.size)); $('#makeres').innerHTML = makeResults(); const c = $('[data-act="clearmake"]'); if (!!c !== !!ui.make.size) renderKeep(); else if (c) c.lastChild.textContent = `Clear (${ui.make.size})`; },
  basics: () => { ui.basics = !ui.basics; renderKeep(); },
  clearmake: () => { ui.make.clear(); renderKeep(); },
  shoptick: (b) => { const s = data.shopping.find((x) => x.id === b.dataset.id); s.done = !s.done; persist(); renderKeep(); },
  shoprm: (b) => { data.shopping = data.shopping.filter((x) => x.id !== b.dataset.id); persist(); renderKeep(); },
  shopadd: () => {
    const v = $('#shopadd').value.trim();
    if (!v) return $('#shopadd').focus();
    const p = P.parseIngredient(v);
    data.shopping.push({ id: uid(), key: P.ingredientKey(p.name), name: p.name, amount: p.amount, unit: p.unit, recipeId: '', recipeTitle: '', done: false });
    persist(); renderKeep('#shopadd');
  },
  rmticked: () => { data.shopping = data.shopping.filter((s) => !s.done); persist(); renderKeep(); },
  clearshop: async () => { if (await dialog({ title: 'Clear the shopping list?', text: 'Everything on the list will be removed.', ok: 'Clear list', danger: true })) { data.shopping = []; persist(); renderKeep(); } },
  savekey: async () => {
    try { await window.desk.setKey($('#apikey').value); ui.keySaved = true; data.settings.useAi = true; persist(); renderKeep(); toast('Key saved.'); }
    catch (e) { toast(cleanErr(e)); }
  },
  rmkey: async () => { if (await dialog({ title: 'Remove your API key?', text: 'AI won’t be used until you add a key again.', ok: 'Remove', danger: true })) { await window.desk.clearKey(); ui.keySaved = false; renderKeep(); } },
  useai: () => { data.settings.useAi = data.settings.useAi === false; persist(); renderKeep(); },
  textsize: (b) => { data.settings.textSize = b.dataset.v; applyTextSize(); persist(); renderKeep(); },
  storetoggle: (b) => {
    const on = new Set(data.settings.stores || DEFAULT_STORES);
    on.has(b.dataset.id) ? on.delete(b.dataset.id) : on.add(b.dataset.id);
    data.settings.stores = STORES.map((s) => s.id).filter((id) => on.has(id)); persist(); renderKeep();
  },
  addstore: () => {
    const name = $('#csname').value.trim(); let url = $('#csurl').value.trim();
    if (!name) return toast('Type the store name.'), $('#csname').focus();
    if (!/^https?:\/\//i.test(url)) return toast('The search link must start with https://'), $('#csurl').focus();
    if (!/\{q\}|%s/.test(url)) url += (url.includes('?') ? '&' : '?') + 'q={q}';
    data.settings.customStores.push({ id: 'c_' + uid(), name, url, domain: domainOf(url) });
    persist(); renderKeep(); toast(`${name} added.`);
  },
  rmstore: (b) => { data.settings.customStores = data.settings.customStores.filter((s) => s.id !== b.dataset.id); persist(); renderKeep(); },
  export: async () => { try { await flush(); const p = await window.desk.exportBackup(data); if (p) toast('Backup saved.'); } catch (e) { toast(cleanErr(e)); } },
  import: async () => {
    if (!(await dialog({ title: 'Restore a backup?', text: 'Your current recipes and lists will be replaced by the ones in the backup file.', ok: 'Choose backup file' }))) return;
    try { const d = await window.desk.importBackup(); if (!d) return; data = { ...data, ...d, settings: { ...data.settings, ...(d.settings || {}) } }; await flush(); applyTextSize(); go('library'); toast(`Restored ${plural(data.recipes.length, 'recipe')}.`); }
    catch (e) { toast(cleanErr(e)); }
  },
  folder: () => window.desk.openFolder(),
  exitcook: () => exitCook(),
  finishcook: () => { exitCook(); toast('Enjoy your meal!'); },
  cking: (b) => { const k = +b.dataset.i; cook.ing.has(k) ? cook.ing.delete(k) : cook.ing.add(k); renderCook(); },
  ckstep: () => { cook.done.has(cook.step) ? cook.done.delete(cook.step) : cook.done.add(cook.step); renderCook(); },
  nextstep: () => { const r = recipeById(cook.id); cook.done.add(cook.step); cook.step = Math.min(r.steps.length - 1, cook.step + 1); renderCook(); },
  prevstep: () => { cook.step = Math.max(0, cook.step - 1); renderCook(); },
  gostep: (b) => { cook.step = +b.dataset.i; renderCook(); },
  tpause: (b) => { const t = timers.find((x) => x.id === b.dataset.id); if (t.paused) { t.endAt = Date.now() + t.left * 1000; t.paused = false; } else { t.left = timeLeft(t); t.paused = true; } refreshTimers(); },
  tadd: (b) => { const t = timers.find((x) => x.id === b.dataset.id); if (t.done) { t.done = false; t.paused = false; t.endAt = Date.now() + 60000; t.total = 60; } else if (t.paused) { t.left += 60; t.total += 60; } else { t.endAt += 60000; t.total += 60; } refreshTimers(true); },
  tstop: (b) => { timers = timers.filter((x) => x.id !== b.dataset.id); refreshTimers(true); },
  customtimer: async () => {
    const v = await dialog({ title: 'Custom timer', field: { label: 'How long?', placeholder: 'e.g. 12 min, 1 hr 30 min, 45 sec' }, ok: 'Start timer' });
    if (!v) return;
    let sec = P.findTimes(v).reduce((a, t) => a + t.seconds, 0);
    if (!sec && /^\d+(\.\d+)?$/.test(v.trim())) sec = Math.round(parseFloat(v) * 60);
    if (!sec) return toast('Type a time like “12 min” or “1 hr 30 min”.');
    startTimer(sec, P.fmtDur(sec), cook ? recipeById(cook.id) : null, -1);
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const fn = ACT[b.dataset.act];
  if (fn) { e.preventDefault(); ensureAudio(); fn(b, e); }
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') {
    ui.q = t.value; $('#results').innerHTML = libraryResults();
    const c = $('.search .clear'); if (c) c.hidden = !ui.q;
  } else if (t.id === 'ingq') {
    ui.ingQ = t.value;
    const list = ingIndex();
    $('#ilist').innerHTML = ingList(list, view.key || list[0]?.key);
  } else if (t.id === 'makeq') {
    ui.makeQ = t.value; $('#makechips').innerHTML = makeChips(ingIndex().filter((x) => x.recipes.size));
  } else if (t.id === 'url') { ui.add.url = t.value; }
  else if (t.dataset.f && ui.draft) { ui.draft[t.dataset.f] = t.value; ui.dirty = true; }
  else if (t.dataset.ing !== undefined && ui.draft) { ui.draft.ingredients[+t.dataset.ing][t.dataset.k] = t.value; ui.dirty = true; }
  else if (t.dataset.step !== undefined && ui.draft && t.tagName === 'TEXTAREA') { ui.draft.steps[+t.dataset.step] = t.value; ui.dirty = true; const d = $(`[data-det="${t.dataset.step}"]`); if (d) d.innerHTML = detected(t.value); }
  else if (t.id === 'ingnotes') { pref(t.dataset.key).notes = t.value; persist(); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'mystore') {
    pref(e.target.dataset.key).store = e.target.value; persist();
    renderKeep(); toast(e.target.value ? `${storeById(e.target.value).name} is now your store for this.` : 'Favourite store cleared.');
  }
});
document.addEventListener('keydown', (e) => {
  if (!$('#modal').hidden) return;
  if (cook) {
    if (e.target.closest('input,textarea')) return;
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); const r = recipeById(cook.id); if (cook.step < r.steps.length - 1) ACT.nextstep(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); ACT.prevstep(); }
    else if (e.key === 'Escape') exitCook();
    return;
  }
  if (e.key === 'Enter' && e.target.id === 'url') { e.preventDefault(); fetchRecipe(); }
  if (e.key === 'Enter' && e.target.id === 'shopadd') { e.preventDefault(); ACT.shopadd(); }
  if (e.key === 'Enter' && e.target.id === 'apikey') { e.preventDefault(); ACT.savekey(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (view.name !== 'library') go('library'); setTimeout(() => $('#q')?.focus(), 0); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); startEdit(null); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && view.name === 'edit') { e.preventDefault(); saveRecipe(); }
});
document.addEventListener('paste', async (e) => {
  if (view.name !== 'edit' || e.target.closest('input,textarea')) return;
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); setPhoto(await window.desk.imageFromBytes(new Uint8Array(await f.arrayBuffer()), f.type)); }
});

function applyTextSize() { document.body.style.zoom = data.settings.textSize === 'xl' ? '1.12' : ''; }

// ---------- start ----------
(async () => {
  data = await window.desk.load();
  data.recipes ||= []; data.shopping ||= []; data.ingredients ||= {};
  data.settings.customStores ||= [];
  try { const k = await window.desk.keyStatus(); ui.keySaved = k.saved; ui.keySecure = k.secure; } catch {}
  applyTextSize();
  render();
})();
// For the development test script only.
window.__recipes = { get data() { return data; }, get view() { return view; }, ui, go, startEdit, ACT, get timers() { return timers; }, render };
