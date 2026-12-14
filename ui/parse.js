// Shared text helpers: reading times out of step text, splitting ingredient lines into amount / unit / name,
// scaling amounts, and turning ingredient names into one key per ingredient. Used by the page and the app.
(function (root) {
  const GLYPH = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };
  const GL = Object.keys(GLYPH).join('');
  const WORD = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90 };

  // "1 1/2", "1½", "1.5", "½", "3/4", "two"
  function num(s) {
    s = String(s || '').trim().toLowerCase();
    if (!s) return NaN;
    if (s in WORD) return WORD[s];
    let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/); if (m) return +m[1] + m[2] / m[3];
    m = s.match(/^(\d+)\/(\d+)$/); if (m) return m[1] / m[2];
    m = s.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)?\\s*([${GL}])?$`));
    if (m && (m[1] || m[2])) return (m[1] ? parseFloat(m[1].replace(',', '.')) : 0) + (m[2] ? GLYPH[m[2]] : 0);
    return NaN;
  }

  // ---------- times in step text ----------
  const WORDS = Object.keys(WORD).sort((a, b) => b.length - a.length).join('|');
  const NUM = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?\\s?[${GL}]?|[${GL}]|${WORDS})`;
  const TIME_RE = new RegExp(`(?<![\\w/])(${NUM})(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?(\\s*)(?:-\\s*)?(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![\\w])`, 'gi');
  const RANK = (u) => (/^h/i.test(u) ? 3600 : /^m/i.test(u) ? 60 : 1);

  function findTimes(text) {
    text = String(text || '');
    const raw = [];
    for (const m of text.matchAll(TIME_RE)) {
      const [all, a, b, gap, unit] = m;
      if (unit.length === 1 && (gap || !/\d$/.test(b || a))) continue; // "10m" yes, "a s" / "5 m" no
      if (/^(a|an)$/i.test(a) && b) continue;
      const lo = num(a), hi = b ? num(b) : NaN;
      if (!(lo > 0)) continue;
      const mult = RANK(unit);
      let end = m.index + all.length, extra = 0;
      const half = text.slice(end).match(/^\s+and\s+a\s+half\b/i);
      if (half) { extra = mult / 2; end += half[0].length; }
      raw.push({ start: m.index, end, mult, lo: lo * mult + extra, hi: (hi > 0 ? hi * mult : lo * mult) + extra });
    }
    for (const m of text.matchAll(/\bhalf\s+an?\s+hour\b/gi)) raw.push({ start: m.index, end: m.index + m[0].length, mult: 3600, lo: 1800, hi: 1800 });
    raw.sort((x, y) => x.start - y.start);
    const out = [];
    for (const t of raw) {
      const prev = out[out.length - 1];
      if (prev && t.start < prev.end) continue;
      if (prev && t.mult < prev.minMult && /^\s*(?:and|,)?\s*$/i.test(text.slice(prev.end, t.start))) {
        prev.end = t.end; prev.lo += t.lo; prev.hi += t.hi; prev.minMult = t.mult; continue;
      }
      out.push({ start: t.start, end: t.end, lo: t.lo, hi: t.hi, minMult: t.mult });
    }
    return out
      .filter((t) => t.lo >= 5 && t.lo <= 72 * 3600)
      .map((t) => ({ start: t.start, end: t.end, text: text.slice(t.start, t.end), seconds: Math.round(t.lo), max: Math.round(t.hi), label: (fmtDur(t.lo) + (t.hi > t.lo ? '–' + fmtDur(t.hi) : '')).replace(/^(\d+) (min|hr|sec)–(\d+) \2$/, '$1–$3 $2') }));
  }
  function fmtDur(sec, short) {
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    if (h && m) return `${h} hr ${m} min`;
    if (h) return `${h} hr`;
    if (m && s) return `${m} min ${s} sec`;
    if (m) return short ? `${m} min` : `${m} min`;
    return `${s} sec`;
  }
  function clock(sec) {
    sec = Math.max(0, Math.ceil(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
  }
  function minutesText(min) {
    min = Math.round(+min || 0);
    if (!min) return '';
    const h = Math.floor(min / 60), m = min % 60;
    return h ? (m ? `${h} hr ${m} min` : `${h} hr`) : `${m} min`;
  }
  // "1 hr 10 min", "70", "1:10", "PT1H10M" -> minutes
  function parseMinutes(s) {
    s = String(s || '').trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) return +s;
    let m = s.match(/^(\d+):(\d{1,2})$/); if (m) return +m[1] * 60 + +m[2];
    m = s.match(/^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+)S)?$/i);
    if (m && (m[1] || m[2] || m[3])) return Math.round((+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0));
    const t = findTimes(s);
    if (t.length) return Math.round(t.reduce((a, x) => a + x.seconds, 0) / 60);
    return 0;
  }

  // ---------- ingredient lines ----------
  const UNITS = [
    ['cup', 'cups?|c\\.'], ['tbsp', 'tablespoons?|tbsps?|tbs|tbl|T'], ['tsp', 'teaspoons?|tsps?|t'],
    ['g', 'grams?|gr|g'], ['kg', 'kilograms?|kilos?|kgs?'], ['mg', 'milligrams?|mg'], ['ml', 'millilit(?:er|re)s?|mls?'], ['l', 'lit(?:er|re)s?|l'],
    ['dl', 'decilit(?:er|re)s?|dl'], ['oz', 'ounces?|oz'], ['fl oz', 'fl\\.? ?oz|fluid ounces?'], ['lb', 'pounds?|lbs?'],
    ['pinch', 'pinch(?:es)?'], ['dash', 'dash(?:es)?'], ['clove', 'cloves?'], ['can', 'cans?|tins?'], ['jar', 'jars?'],
    ['slice', 'slices?'], ['stick', 'sticks?'], ['bunch', 'bunch(?:es)?'], ['handful', 'handfuls?'], ['sprig', 'sprigs?'],
    ['package', 'packages?|pkgs?|packets?'], ['piece', 'pieces?|pcs?'], ['quart', 'quarts?|qts?'], ['pint', 'pints?|pts?'],
    ['head', 'heads?'], ['stalk', 'stalks?'], ['bag', 'bags?'], ['bottle', 'bottles?'], ['scoop', 'scoops?'], ['drop', 'drops?'],
  ];
  const UNIT_RE = new RegExp(`^(${UNITS.map((u) => u[1]).join('|')})(?![a-z])\\.?\\s*`, 'i');
  function unitOf(word) {
    for (const [name, pat] of UNITS) if (new RegExp(`^(?:${pat})$`, pat.length < 3 ? '' : 'i').test(word.replace(/\.$/, ''))) return name;
    return word;
  }
  const AMT = `(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?\\s?[${GL}]?|[${GL}])`;
  const AMT_RE = new RegExp(`^(${AMT}(?:\\s*(?:-|–|to)\\s*${AMT})?)\\s*`, 'i');

  function parseIngredient(line) {
    let s = String(line || '').replace(/^[\s▢☐□•●◦‣\-–*·]+/, '').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    let amount = '', unit = '';
    const am = s.match(AMT_RE);
    if (am) { amount = tidyAmount(am[1]); s = s.slice(am[0].length); }
    else { const w = s.match(/^(a|an|one|two|three|four|five|six)\s+/i); if (w && UNIT_RE.test(s.slice(w[0].length))) { amount = String(WORD[w[1].toLowerCase()]); s = s.slice(w[0].length); } }
    const pk = s.match(/^\(([^)]{1,30})\)\s*/); // "(14 oz) can tomatoes"
    let note = '';
    if (pk && amount) { note = pk[1]; s = s.slice(pk[0].length); }
    const um = s.match(UNIT_RE);
    if (um && (amount || /^(pinch|dash|handful)/i.test(um[1]))) {
      const raw = um[1];
      if (!(raw.length <= 2 && /^[tTcl]$/.test(raw) && !amount)) { unit = unitOf(raw); s = s.slice(um[0].length); }
    }
    const alt = s.match(new RegExp(`^(?:\\/\\s*|\\(\\s*)${AMT}\\s*${UNIT_RE.source.slice(1).replace('(?![a-z])\\.?\\s*', '')}\\.?\\s*\\)?\\s*`, 'i'));
    if (alt && amount) { note = note || alt[0].replace(/^[\/(\s]+|[)\s]+$/g, ''); s = s.slice(alt[0].length); }
    s = s.replace(/^of\s+/i, '').trim();
    if (note) s = `${s} (${note})`;
    return { amount, unit, name: s };
  }
  function tidyAmount(a) {
    return String(a).replace(/\s*(?:–|to)\s*/g, '-').replace(/\s*-\s*/g, '-').replace(/(\d)\s+(\d+\/\d+)/, '$1 $2').trim();
  }
  // Number for scaling; ranges keep both ends.
  function amountParts(a) {
    const parts = String(a || '').split(/\s*-\s*/).map(num);
    return parts.every((x) => Number.isFinite(x)) ? parts : null;
  }
  function niceNumber(x) {
    if (!Number.isFinite(x)) return '';
    if (x >= 20) return String(Math.round(x));
    const w = Math.floor(x), f = x - w;
    const fr = [[0, ''], [0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
    let best = fr[0], d = 9;
    for (const c of fr) { const dd = Math.abs(f - c[0]); if (dd < d) { d = dd; best = c; } }
    if (d > 0.06) return String(Math.round(x * 10) / 10);
    const whole = best[0] === 1 ? w + 1 : w;
    return (whole ? String(whole) : '') + best[1] || '0';
  }
  function scaleAmount(a, factor) {
    if (!a || factor === 1) return a || '';
    const p = amountParts(a);
    if (!p) return a;
    return p.map((x) => niceNumber(x * factor)).join('-');
  }

  // ---------- one key per ingredient ----------
  const DESCR = /\b(fresh(?:ly)?|large|small|medium|extra[- ]large|jumbo|chopped|finely|roughly|coarsely|thinly|minced|diced|sliced|grated|shredded|peeled|crushed|softened|melted|cold|warm|hot|room[- ]temperature|whole|boneless|skinless|ripe|organic|packed|heaping|heaped|level|divided|optional|about|approximately|beaten|lightly|cubed|halved|quartered|trimmed|rinsed|drained|cooked|uncooked|raw|dried|good[- ]quality|store[- ]bought|homemade|plain|unsalted|salted|to taste|for serving|for garnish|plus more|cracked|toasted|frozen|thawed|cut into.*|at room temperature)\b/gi;
  const KEEP_S = /(molasses|hummus|couscous|asparagus|swiss|lemongrass|grass|bass|citrus|hibiscus|cactus|watercress|anise|series|species|lentils?)$/i;
  function singular(w) {
    if (KEEP_S.test(w) || w.length < 4) return w;
    if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (/(tomato|potato|mango|avocado|hero)es$/.test(w)) return w.slice(0, -2);
    if (/(ch|sh|ss|x)es$/.test(w)) return w.slice(0, -2);
    if (/[^s]s$/.test(w)) return w.slice(0, -1);
    return w;
  }
  function ingredientKey(name) {
    let s = String(name || '').toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[,;]| - | – /)[0];
    s = s.replace(/\bor\b.*$/, '').replace(DESCR, ' ').replace(/[^a-z0-9'&\- ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) s = String(name || '').toLowerCase().trim();
    const words = s.split(' ');
    words[words.length - 1] = singular(words[words.length - 1]);
    return words.join(' ').slice(0, 60);
  }
  function titleCase(s) { return String(s || '').replace(/\b([a-z])/g, (c) => c.toUpperCase()); }
  // A short name to show for an ingredient: "large eggs, beaten" -> "Eggs", keeping "Pecorino Romano" as written.
  function ingredientLabel(name) {
    let s = String(name || '').replace(/\([^)]*\)/g, ' ').split(/[,;]| - | – /)[0].replace(/\bor\b.*$/i, '');
    s = s.replace(DESCR, ' ').replace(/[^\p{L}\p{N}'&\- ]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (!s) s = String(name || '').trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  const api = { num, findTimes, fmtDur, clock, minutesText, parseMinutes, parseIngredient, tidyAmount, scaleAmount, niceNumber, amountParts, ingredientKey, ingredientLabel, titleCase, singular };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Parse = api;
})(typeof window !== 'undefined' ? window : globalThis);
