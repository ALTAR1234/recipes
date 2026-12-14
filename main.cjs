// Recipes desktop app. The UI is served from the app itself over recipe://app/, your recipes live in
// %APPDATA%\Recipes\data.json, and photos are saved next to it (recipe://img/) so everything works offline.
// Links to websites, videos and store searches open in your browser.
const { app, BrowserWindow, protocol, net, shell, ipcMain, dialog, safeStorage, powerSaveBlocker, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const P = require('./ui/parse.js');

protocol.registerSchemesAsPrivileged([{ scheme: 'recipe', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// A separate data folder can be given for testing, so tests never touch your own recipes.
if (process.env.RECIPES_DATA_DIR && !app.isPackaged) app.setPath('userData', path.resolve(process.env.RECIPES_DATA_DIR));

const UI = path.join(__dirname, 'ui');
const BAR_HEIGHT = 44;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const MODEL = 'claude-opus-5-5';
const web = (u) => /^https?:\/\//i.test(String(u || ''));

if (!app.requestSingleInstanceLock()) app.quit();

const dataDir = () => app.getPath('userData');
const dataFile = () => path.join(dataDir(), 'data.json');
const imgDir = () => path.join(dataDir(), 'images');
const keyFile = () => path.join(dataDir(), 'anthropic-key.bin');

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 920, minWidth: 1040, minHeight: 680, show: false,
    title: 'Recipes', icon: path.join(__dirname, 'icon.png'), backgroundColor: '#F5F7FB',
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 18, y: 15 } }
      : { titleBarOverlay: { color: '#00000000', symbolColor: '#13203A', height: BAR_HEIGHT } }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (web(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('recipe://app/')) return;
    e.preventDefault();
    if (web(url)) shell.openExternal(url);
  });
  win.on('closed', () => { stopAwake(); win = null; });
  win.loadURL('recipe://app/index.html');
}

// ---------- data ----------
function emptyData() { return { version: 1, recipes: [], ingredients: {}, shopping: [], settings: { stores: null, customStores: [], textSize: 'large', useAi: true } }; }
function valid(d) { return d && typeof d === 'object' && Array.isArray(d.recipes); }
function loadData() {
  for (const f of [dataFile(), dataFile() + '.bak']) {
    try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); if (valid(d)) return { ...emptyData(), ...d, settings: { ...emptyData().settings, ...(d.settings || {}) } }; } catch {}
  }
  return emptyData();
}
function saveData(d) {
  if (!valid(d)) throw new Error('Bad data.');
  const text = JSON.stringify(d, null, 1);
  if (text.length > 50e6) throw new Error('Data too large.');
  fs.mkdirSync(dataDir(), { recursive: true });
  if (fs.existsSync(dataFile())) fs.copyFileSync(dataFile(), dataFile() + '.bak');
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, dataFile());
  cleanImages(text);
  return true;
}
// Removes saved photos that no recipe uses any more (store logos and anything saved in the last day stay).
function cleanImages(text) {
  let files = [];
  try { files = fs.readdirSync(imgDir()); } catch { return; }
  const day = Date.now() - 86400e3;
  for (const f of files) {
    if (f.startsWith('logo-') || text.includes('recipe://img/' + f)) continue;
    const p = path.join(imgDir(), f);
    try { if (fs.statSync(p).mtimeMs < day) fs.rmSync(p, { force: true }); } catch {}
  }
}

// ---------- images ----------
const EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico' };
const MIME = Object.fromEntries(Object.entries(EXT).map(([k, v]) => [v, k]));
function storeImage(buf, type, name) {
  const ext = EXT[String(type || '').split(';')[0].trim().toLowerCase()];
  if (!ext || !buf || buf.length < 60 || buf.length > 15e6) return null;
  fs.mkdirSync(imgDir(), { recursive: true });
  const file = (name || crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)) + ext;
  fs.writeFileSync(path.join(imgDir(), file), buf);
  return 'recipe://img/' + file;
}
function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  if (b.slice(0, 3).toString() === 'GIF') return 'image/gif';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return '';
}
async function get(url, ms = 15000, accept, extra = {}) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await net.fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...(accept ? { accept } : {}), ...extra } });
  } finally { clearTimeout(t); }
}
async function downloadImage(url, name) {
  if (!web(url)) return null;
  try {
    const r = await get(url, 20000, 'image/avif,image/webp,image/png,image/*,*/*;q=0.8');
    if (!r.ok) return null;
    let type = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!type.startsWith('image/') || type.includes('svg')) type = sniff(buf);
    return storeImage(buf, type, name);
  } catch { return null; }
}

// ---------- reading pages ----------
const decode = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp|#39|frac12|frac14|frac34|deg|ndash|mdash|rsquo|lsquo|ldquo|rdquo|hellip);/gi, (m, e) => {
  const l = e.toLowerCase();
  if (l[0] === '#') { const n = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', '#39': "'", frac12: '½', frac14: '¼', frac34: '¾', deg: '°', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…' }[l] ?? m;
});
const clean = (s) => decode(String(s ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const oneLine = (s) => clean(s).replace(/\s+/g, ' ').trim();
function meta(html, ...keys) {
  for (const k of keys) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*content=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${k}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m && m[1].trim()) return oneLine(m[1]);
  }
  return '';
}
function abs(u, base) { try { return new URL(decode(u), base).toString(); } catch { return ''; } }
const firstImg = (i) => (typeof i === 'string' ? i : Array.isArray(i) ? firstImg(i[0]) : i && typeof i === 'object' ? i.url || i.contentUrl || '' : '');

function ldRecipe(html) {
  const blobs = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    const t = m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, '');
    try { blobs.push(JSON.parse(t)); } catch { try { blobs.push(JSON.parse(t.replace(/[\u0000-\u001f]+/g, ' '))); } catch {} }
  }
  const seen = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return null; seen.add(o);
    if (Array.isArray(o)) { for (const x of o) { const r = walk(x); if (r) return r; } return null; }
    const t = [].concat(o['@type'] || []).map(String);
    if (t.some((x) => /^Recipe$/i.test(x))) return o;
    for (const v of Object.values(o)) { const r = walk(v); if (r) return r; }
    return null;
  };
  return walk(blobs);
}
function steps(ins) {
  const out = [];
  const add = (x) => {
    if (!x) return;
    if (typeof x === 'string') { for (const line of clean(x).split(/\n+/)) { const s = line.replace(/^\s*(?:step\s*)?\d+[.):]\s*/i, '').trim(); if (s) out.push(s); } return; }
    if (Array.isArray(x)) { x.forEach(add); return; }
    if (typeof x === 'object') {
      if (x.itemListElement) { add(x.itemListElement); return; }
      add(x.text || x.description || x.name || '');
    }
  };
  add(ins);
  return out.filter((s, i) => s.length > 2 && out.indexOf(s) === i).slice(0, 80);
}
function servingsOf(y) {
  const vals = [].concat(y ?? []);
  for (const v of vals) { const m = String(v).match(/\d+/); if (m) return Math.min(+m[0], 200); }
  return 0;
}
function listOf(x) {
  if (!x) return [];
  if (Array.isArray(x)) return x.flatMap(listOf);
  return String(x).split(/\s*,\s*/).map(oneLine).filter(Boolean);
}
function tagsFrom(r) {
  let base = [...listOf(r.recipeCategory), ...listOf(r.recipeCuisine)];
  if (!base.length) base = listOf(r.keywords).slice(0, 3);
  const t = base.filter((s) => !/tested|recipe|easy|best|how to/i.test(s))
    .map((s) => s.replace(/\b\w/g, (c) => c.toUpperCase())).filter((s) => s.length > 1 && s.length < 24);
  return [...new Set(t)].slice(0, 6);
}
function recipeFromLd(r, base) {
  const ingredients = [].concat(r.recipeIngredient || r.ingredients || []).map(oneLine).filter(Boolean).map(P.parseIngredient).filter(Boolean);
  const minutes = P.parseMinutes(r.totalTime) || (P.parseMinutes(r.prepTime) + P.parseMinutes(r.cookTime));
  return {
    title: oneLine(r.name || r.headline || ''),
    imageUrl: abs(firstImg(r.image), base),
    servings: servingsOf(r.recipeYield),
    minutes,
    ingredients,
    steps: steps(r.recipeInstructions),
    tags: tagsFrom(r),
    description: oneLine(r.description || '').slice(0, 500),
  };
}

// Some sites only show their recipe to a real browser. If a plain fetch comes back without one, the page is
// opened in a hidden, sandboxed window (no access to the app or your data) and read from there.
function render(url) {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { partition: 'persist:pages', sandbox: true, contextIsolation: true, nodeIntegration: false, images: false } });
    w.webContents.setAudioMuted(true);
    w.webContents.setUserAgent(UA);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.session.on('will-download', (e) => e.preventDefault());
    let done = false;
    const finish = async () => {
      if (done) return; done = true;
      let out = null;
      try { out = await w.webContents.executeJavaScript('({ html: document.documentElement.outerHTML.slice(0, 5000000), url: location.href })'); } catch {}
      if (!w.isDestroyed()) w.destroy();
      resolve(out);
    };
    w.webContents.once('did-finish-load', () => setTimeout(finish, 2500));
    w.webContents.once('did-fail-load', (e, code, desc, u, main) => { if (main) setTimeout(finish, 500); });
    setTimeout(finish, 25000);
    w.loadURL(url).catch(() => {});
  });
}
async function fetchHtml(url) {
  const r = await get(url, 15000, 'text/html,application/xhtml+xml,*/*;q=0.8');
  return { html: (await r.text()).slice(0, 5e6), ok: r.ok, url: r.url || url };
}
function pageText(html) {
  return clean(html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')).replace(/\n{2,}/g, '\n').slice(0, 60000);
}

// ---------- YouTube ----------
function youtubeId(url) {
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    if (h === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
      if (m) return m[1];
    }
  } catch {}
  return null;
}
function jsonAfter(html, marker) {
  const i = html.indexOf(marker);
  if (i < 0) return null;
  let j = html.indexOf('{', i), depth = 0, str = false, esc = false;
  for (let k = j; k < html.length; k++) {
    const c = html[k];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (!depth) { try { return JSON.parse(html.slice(j, k + 1)); } catch { return null; } } }
  }
  return null;
}
async function youtubeInfo(id) {
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const info = { id, url: watch, title: '', author: '', description: '', seconds: 0, thumb: null };
  try {
    const r = await get(watch + '&hl=en', 15000, 'text/html', { cookie: 'SOCS=CAI; CONSENT=YES+1' });
    const html = await r.text();
    const pr = jsonAfter(html, 'ytInitialPlayerResponse');
    const v = pr && pr.videoDetails;
    if (v) { info.title = v.title || ''; info.author = v.author || ''; info.description = v.shortDescription || ''; info.seconds = +v.lengthSeconds || 0; }
    if (!info.title) info.title = meta(html, 'og:title', 'title');
    if (!info.description) info.description = meta(html, 'og:description', 'description');
  } catch {}
  if (!info.title) {
    try {
      const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, 12000, 'application/json');
      if (r.ok) { const j = await r.json(); info.title = j.title || ''; info.author = j.author_name || ''; }
    } catch {}
  }
  for (const q of ['maxresdefault', 'sddefault', 'hqdefault']) {
    info.thumb = await downloadImage(`https://i.ytimg.com/vi/${id}/${q}.jpg`, `yt-${id}`);
    if (info.thumb) break;
  }
  return info;
}
// Reads "Ingredients" / "Method" sections that many cooks put in the video description.
function recipeFromDescription(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  let mode = '', ingredients = [], stepsOut = [];
  const isHead = (l) => l.replace(/[^\w ]/g, '').trim();
  for (const l of lines) {
    const h = isHead(l).toLowerCase();
    if (/^(ingredients?|what you.ll need|you will need|shopping list)( for .*)?:?$/.test(h) || /^ingredients?\b.{0,30}:$/i.test(l)) { mode = 'i'; continue; }
    if (/^(method|instructions?|directions?|steps?|preparation|how to make it|recipe steps)( for .*)?:?$/.test(h)) { mode = 's'; continue; }
    if (!l) { continue; }
    if (/^(utensils|equipment|tools|kitchen tools|gear|what i used)\b/i.test(h)) { mode = ''; continue; }
    if (/^(https?:\/\/|#|follow|subscribe|music|chapters?|timestamps?|equipment|instagram|tiktok|facebook|website|blog|\d{1,2}:\d{2})/i.test(l)) { if (mode && !/^\d{1,2}:\d{2}/.test(l)) mode = ''; continue; }
    if (mode === 'i') { if (l.length < 120) { const p = P.parseIngredient(l); if (p && p.name) ingredients.push(p); } }
    else if (mode === 's') stepsOut.push(l.replace(/^\s*(?:step\s*)?\d+[.):-]\s*/i, '').replace(/^[-•*]\s*/, ''));
  }
  return { ingredients: ingredients.slice(0, 60), steps: stepsOut.filter((s) => s.length > 3).slice(0, 60) };
}
const SOCIAL = /(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|twitter\.com|x\.com|pinterest\.|amzn\.to|amazon\.|patreon\.com|linktr\.ee|bit\.ly\/?$|spotify\.com|discord\.|threads\.net)/i;

// ---------- AI (optional, your own key) ----------
async function getKey() {
  try {
    if (!fs.existsSync(keyFile()) || !(await safeStorage.isAsyncEncryptionAvailable())) return '';
    const r = await safeStorage.decryptStringAsync(fs.readFileSync(keyFile()));
    if (r.shouldReEncrypt) fs.writeFileSync(keyFile(), await safeStorage.encryptStringAsync(r.result));
    return r.result || '';
  } catch { return ''; }
}
const AI_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['is_recipe', 'title', 'servings', 'total_minutes', 'ingredients', 'steps', 'tags'],
  properties: {
    is_recipe: { type: 'boolean' },
    title: { type: 'string' },
    servings: { type: 'integer' },
    total_minutes: { type: 'integer' },
    ingredients: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['amount', 'unit', 'name'], properties: { amount: { type: 'string' }, unit: { type: 'string' }, name: { type: 'string' } } } },
    steps: { type: 'array', items: { type: 'string' } },
    tags: { type: 'array', items: { type: 'string' } },
  },
};
async function aiExtract(source) {
  const key = await getKey();
  if (!key) throw new Error('Add your Anthropic API key in Settings to use AI.');
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120000 });
  const req = {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_SCHEMA } },
    system: 'You read cooking videos and recipe pages and write out the recipe. Use only what the source says; never invent ingredients or steps. Keep amounts as written (e.g. "1 1/2", "200"), use short units (cup, tbsp, tsp, g, ml, oz, lb, clove, can) or an empty string, and put preparation notes after the name ("garlic, minced"). Write each step as one clear sentence or two, keeping any times and temperatures. servings and total_minutes are 0 when the source does not say. Give 1-4 short tags (meal, cuisine or main ingredient). If the source has no recipe, set is_recipe to false and leave the lists empty.',
    messages: [{ role: 'user', content: `${source.kind === 'youtube' ? 'YouTube video' : 'Web page'}: ${source.url}\nTitle: ${source.title}\n${source.author ? 'Channel: ' + source.author + '\n' : ''}\n<source_text>\n${source.text}\n</source_text>\n\nWrite out the recipe from this source.` }],
  };
  let res;
  try {
    // Server-side fallback lets the request be answered by another model if this one declines it.
    res = await client.beta.messages.create({ ...req, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Anthropic didn\'t accept that API key. Check it in Settings.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic is busy or your key hit its limit. Try again in a minute.');
    if (e instanceof Anthropic.BadRequestError && /fallback/i.test(e.message)) res = await client.messages.create(req);
    else throw new Error('AI step failed: ' + (e.message || e));
  }
  if (res.stop_reason === 'refusal') throw new Error('The AI declined to read this one. You can type the recipe in.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('The AI reply could not be read. Try again.'); }
  return j;
}

// ---------- add from link ----------
async function fromLink(url, opts = {}) {
  url = String(url || '').trim();
  if (!/^https?:\/\//i.test(url) && /^[\w.-]+\.[a-z]{2,}\//i.test(url)) url = 'https://' + url;
  if (!web(url)) throw new Error('Paste a full link that starts with https://');
  const notes = [];
  const yt = youtubeId(url);
  if (yt) {
    const v = await youtubeInfo(yt);
    if (!v.title && !v.thumb) throw new Error("Couldn't reach that YouTube video. Check the link and your internet connection.");
    const draft = { title: v.title, photo: v.thumb, servings: 0, minutes: 0, ingredients: [], steps: [], tags: [], notes: '', links: [{ url: v.url, title: v.title, kind: 'youtube', thumb: v.thumb, author: v.author, seconds: v.seconds }] };
    const desc = recipeFromDescription(v.description);
    let how = [];
    if (desc.ingredients.length) { draft.ingredients = desc.ingredients; how.push(`${desc.ingredients.length} ingredients`); }
    if (desc.steps.length) { draft.steps = desc.steps; how.push(`${desc.steps.length} steps`); }
    // A cook's own recipe page linked in the description usually has the full recipe.
    let linkedText = '';
    const urls = [...new Set((v.description.match(/https?:\/\/[^\s)]+/g) || []).map((u) => u.replace(/[.,]+$/, '')))].filter((u) => !SOCIAL.test(u)).slice(0, 3);
    for (const u of urls) {
      try {
        const page = await fetchHtml(u);
        const r = ldRecipe(page.html);
        if (r) {
          const rec = recipeFromLd(r, page.url);
          if (rec.ingredients.length) draft.ingredients = rec.ingredients;
          if (rec.steps.length) draft.steps = rec.steps;
          if (rec.title) draft.title = rec.title;
          if (rec.imageUrl) { const ph = await downloadImage(rec.imageUrl); if (ph) draft.photo = ph; }
          draft.servings = draft.servings || rec.servings; draft.minutes = draft.minutes || rec.minutes;
          draft.tags = rec.tags.slice(0, 4);
          draft.links.push({ url: page.url, title: rec.title || meta(page.html, 'og:title') || new URL(page.url).hostname, kind: 'web', thumb: null, domain: new URL(page.url).hostname.replace(/^www\./, '') });
          how = [`the recipe page linked in the video (${new URL(page.url).hostname.replace(/^www\./, '')})`];
          break;
        }
        if (!linkedText) linkedText = pageText(page.html).slice(0, 20000);
      } catch {}
    }
    if (opts.ai && (await getKey())) {
      try {
        const j = await aiExtract({ kind: 'youtube', url: v.url, title: v.title, author: v.author, text: `Video description:\n${v.description}${linkedText ? '\n\nLinked page:\n' + linkedText : ''}` });
        if (j.is_recipe && j.ingredients.length) {
          draft.ingredients = j.ingredients.map((i) => ({ amount: P.tidyAmount(i.amount || ''), unit: i.unit || '', name: i.name || '' })).filter((i) => i.name);
          if (j.steps.length) draft.steps = j.steps;
          draft.title = j.title || draft.title; draft.servings = j.servings || draft.servings; draft.minutes = j.total_minutes || draft.minutes;
          draft.tags = (j.tags || []).slice(0, 4);
          how = [`AI: ${draft.ingredients.length} ingredients and ${draft.steps.length} steps`];
          draft.ai = true;
        } else notes.push('The AI found no written recipe in this video\'s description.');
      } catch (e) { notes.push(e.message); }
    } else if (opts.ai && !(await getKey())) notes.push('Add your Anthropic API key in Settings to let AI pull out ingredients and steps.');
    draft.title = draft.title.replace(/\s*[|｜]\s*[^|｜]*$/, '').replace(/\s*#\w+/g, '').trim() || draft.title;
    if (!draft.ingredients.length && !draft.steps.length) notes.push('This video\'s description has no written recipe. Add the ingredients and steps yourself, or turn on AI.');
    return { draft, source: 'youtube', found: how, notes, author: v.author, seconds: v.seconds, thumb: v.thumb, videoTitle: v.title };
  }

  let page = null, rec = null;
  try { page = await fetchHtml(url); const r = ldRecipe(page.html); if (r) rec = recipeFromLd(r, page.url); } catch {}
  if (!rec) {
    const rp = await render(url);
    if (rp && rp.html) { page = { html: rp.html, url: rp.url || url }; const r = ldRecipe(rp.html); if (r) rec = recipeFromLd(r, page.url); }
  }
  if (!page) throw new Error("Couldn't reach that page. Check the link, or type the recipe in.");
  const host = new URL(page.url).hostname.replace(/^www\./, '');
  const title = (rec && rec.title) || meta(page.html, 'og:title', 'twitter:title') || oneLine((page.html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '');
  const imgUrl = (rec && rec.imageUrl) || abs(meta(page.html, 'og:image', 'twitter:image'), page.url);
  const photo = imgUrl ? await downloadImage(imgUrl) : null;
  const draft = { title, photo, servings: rec?.servings || 0, minutes: rec?.minutes || 0, ingredients: rec?.ingredients || [], steps: rec?.steps || [], tags: rec?.tags || [], notes: '', links: [{ url: page.url, title: title || host, kind: 'web', thumb: photo, domain: host }] };
  let how = rec ? [`recipe data on ${host}`] : [];
  if (!rec) {
    if (opts.ai && (await getKey())) {
      try {
        const j = await aiExtract({ kind: 'web', url: page.url, title, text: pageText(page.html) });
        if (j.is_recipe && j.ingredients.length) {
          draft.ingredients = j.ingredients.map((i) => ({ amount: P.tidyAmount(i.amount || ''), unit: i.unit || '', name: i.name || '' })).filter((i) => i.name);
          draft.steps = j.steps; draft.servings = j.servings; draft.minutes = j.total_minutes; draft.tags = j.tags.slice(0, 4);
          draft.title = j.title || title; draft.ai = true;
          how = [`AI: ${draft.ingredients.length} ingredients and ${draft.steps.length} steps`];
        } else notes.push('The AI found no recipe on that page.');
      } catch (e) { notes.push(e.message); }
    } else notes.push(`${host} doesn't publish recipe data, so only the title and photo were filled in.${(await getKey()) ? ' Turn on AI to read the page.' : ''}`);
  }
  return { draft, source: 'web', found: how, notes, domain: host };
}

// A link added to a recipe: title and picture for the card.
async function linkInfo(url) {
  url = String(url || '').trim();
  if (!web(url)) throw new Error('Paste a full link that starts with https://');
  const yt = youtubeId(url);
  if (yt) { const v = await youtubeInfo(yt); return { url: v.url, title: v.title || 'YouTube video', kind: 'youtube', thumb: v.thumb, author: v.author, seconds: v.seconds }; }
  const host = new URL(url).hostname.replace(/^www\./, '');
  try {
    const page = await fetchHtml(url);
    const title = meta(page.html, 'og:title', 'twitter:title') || oneLine((page.html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '') || host;
    const img = abs(meta(page.html, 'og:image', 'twitter:image'), page.url);
    return { url: page.url || url, title, kind: 'web', thumb: img ? await downloadImage(img) : null, domain: host };
  } catch { return { url, title: host, kind: 'web', thumb: null, domain: host }; }
}

// ---------- store logos (fetched once, kept on disk) ----------
const logoJobs = new Map();
function storeLogo(domain) {
  domain = String(domain || '').toLowerCase().replace(/^www\./, '').trim();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null;
  const name = 'logo-' + domain.replace(/[^a-z0-9]+/g, '_');
  try { const f = fs.readdirSync(imgDir()).find((x) => x.startsWith(name + '.')); if (f) return 'recipe://img/' + f; } catch {}
  if (!logoJobs.has(domain)) {
    logoJobs.set(domain, (async () => {
      for (const u of [`https://www.google.com/s2/favicons?domain=${domain}&sz=128`, `https://icons.duckduckgo.com/ip3/${domain}.ico`, `https://www.${domain}/apple-touch-icon.png`]) {
        const r = await downloadImage(u, name); if (r) return r;
      }
      return null;
    })());
  }
  return logoJobs.get(domain);
}

// ---------- keep the screen on while cooking ----------
let awakeId = null;
function startAwake() { if (awakeId == null || !powerSaveBlocker.isStarted(awakeId)) awakeId = powerSaveBlocker.start('prevent-display-sleep'); return true; }
if (!app.isPackaged) global.__recipesAwake = () => awakeId != null && powerSaveBlocker.isStarted(awakeId);
function stopAwake() { if (awakeId != null && powerSaveBlocker.isStarted(awakeId)) powerSaveBlocker.stop(awakeId); awakeId = null; return false; }

// ---------- backup ----------
function backupWithImages(d) {
  const text = JSON.stringify(d);
  const images = {};
  for (const m of text.matchAll(/recipe:\/\/img\/([\w.-]+)/g)) {
    const f = m[1]; if (images[f]) continue;
    try { images[f] = fs.readFileSync(path.join(imgDir(), f)).toString('base64'); } catch {}
  }
  return { app: 'Recipes', exported: new Date().toISOString(), data: d, images };
}

// ---------- IPC (only from the app's own page) ----------
const fromApp = (e) => win && !win.isDestroyed() && e.sender === win.webContents && String(e.senderFrame?.url || '').startsWith('recipe://app/');
const handle = (name, fn) => ipcMain.handle(name, (e, ...a) => { if (!fromApp(e)) throw new Error('Not allowed.'); return fn(...a); });

handle('data:load', () => loadData());
handle('data:save', (d) => saveData(d));
handle('link:recipe', (url, opts) => fromLink(url, opts || {}));
handle('link:info', (url) => linkInfo(url));
handle('logo:get', (domain) => storeLogo(domain));
handle('image:fromUrl', async (url) => { const u = await downloadImage(String(url || '').trim()); if (!u) throw new Error("That link isn't a picture the app could save."); return u; });
handle('image:fromBytes', (bytes, type) => { const u = storeImage(Buffer.from(bytes), type || sniff(Buffer.from(bytes))); if (!u) throw new Error("That file isn't a supported picture."); return u; });
handle('image:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a photo', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const buf = fs.readFileSync(r.filePaths[0]);
  return storeImage(buf, MIME[path.extname(r.filePaths[0]).toLowerCase().replace('.jpeg', '.jpg')] || sniff(buf));
});
handle('open', (url) => { if (web(url)) shell.openExternal(url); });
handle('folder', () => shell.openPath(dataDir()));
handle('awake', (on) => (on ? startAwake() : stopAwake()));
handle('notify', (title, body) => {
  if (!Notification.isSupported()) return false;
  const n = new Notification({ title: String(title).slice(0, 100), body: String(body).slice(0, 200), icon: path.join(__dirname, 'icon.png'), silent: true });
  n.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  n.show();
  if (win && !win.isFocused()) win.flashFrame(true);
  return true;
});
handle('key:status', async () => ({ saved: !!(await getKey()), secure: await safeStorage.isAsyncEncryptionAvailable() }));
handle('key:set', async (key) => {
  key = String(key || '').trim();
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw new Error('That doesn\'t look like an Anthropic API key (it starts with sk-ant-).');
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Windows secure storage isn\'t available, so the key was not saved.');
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(keyFile(), await safeStorage.encryptStringAsync(key));
  return true;
});
handle('key:clear', () => { fs.rmSync(keyFile(), { force: true }); return true; });
handle('backup:export', async (d) => {
  const r = await dialog.showSaveDialog(win, { title: 'Save a backup', defaultPath: path.join(app.getPath('documents'), `Recipes backup ${new Date().toISOString().slice(0, 10)}.json`), filters: [{ name: 'Recipes backup', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(backupWithImages(d)));
  return r.filePath;
});
handle('backup:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Restore a backup', properties: ['openFile'], filters: [{ name: 'Recipes backup', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const b = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  const d = b && b.data ? b.data : b;
  if (!valid(d)) throw new Error("That file isn't a Recipes backup.");
  fs.mkdirSync(imgDir(), { recursive: true });
  for (const [f, data] of Object.entries(b.images || {})) {
    if (/^[\w.-]+$/.test(f) && !fs.existsSync(path.join(imgDir(), f))) fs.writeFileSync(path.join(imgDir(), f), Buffer.from(data, 'base64'));
  }
  return d;
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  app.setAppUserModelId('com.aireason.recipes');
  protocol.handle('recipe', (req) => {
    const u = new URL(req.url);
    const root = u.host === 'app' ? UI : u.host === 'img' ? imgDir() : null;
    if (!root) return new Response('Not found', { status: 404 });
    const file = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (!file.startsWith(root + path.sep)) return new Response('Not allowed', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  // Test hook (development only): runs a script that drives the window and saves screenshots.
  if (process.env.RECIPES_TEST && !app.isPackaged) win.webContents.once('did-finish-load', () => require(path.resolve(process.env.RECIPES_TEST))(win, app));
});
app.on('window-all-closed', () => app.quit());
