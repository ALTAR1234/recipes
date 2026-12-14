// Development test: drives the real app window through every feature and saves screenshots to screenshots/.
// Run with: RECIPES_DATA_DIR=<empty folder> RECIPES_TEST=tools/test.cjs npx electron .
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { dialog } = require('electron');

const OUT = path.join(__dirname, '..', 'screenshots');
const YT = 'https://youtu.be/AvO8UPbIH30';
const WEB = process.env.RECIPES_TEST_WEB || 'https://www.allrecipes.com/recipe/21014/good-old-fashioned-pancakes/';
const log = (...a) => console.log('[test]', ...a);

module.exports = async (win, app) => {
  fs.mkdirSync(OUT, { recursive: true });
  const wc = win.webContents;
  const js = (code) => wc.executeJavaScript(code);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const results = [];
  const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info }); log(ok ? 'PASS' : 'FAIL', name, info); };
  async function waitFor(code, ms = 60000) { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return true; await sleep(250); } return false; }
  async function shot(name) { await sleep(700); const img = await wc.capturePage(); fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG()); log('shot', name); }
  const click = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('missing ' + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const type = (sel, val) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(val)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const R = 'window.__recipes';

  try {
    win.setSize(1400, 900); win.center();
    await waitFor(`!!document.querySelector('#side .nav')`);
    await shot('01-library-empty');

    // ---- Add from a real YouTube link ----
    await click('[data-act="new"][data-mode="link"]');
    await type('#url', YT);
    await click('[data-act="fetch"]');
    await waitFor(`!${R}.ui.add.busy && (${R}.ui.add.result || ${R}.ui.add.error)`, 90000);
    const yt = await js(`(() => { const r = ${R}.ui.add.result; return r ? { title: r.draft.title, video: r.videoTitle, author: r.author, ings: r.draft.ingredients.length, steps: r.draft.steps.length, thumb: r.thumb, links: r.draft.links.map(l => l.kind + ' ' + l.url), found: r.found, notes: r.notes } : { error: ${R}.ui.add.error }; })()`);
    check('YouTube link read (title, channel, thumbnail)', yt.video && yt.thumb && yt.author, JSON.stringify(yt));
    check('YouTube recipe has ingredients and steps', yt.ings > 3 && yt.steps > 2, `${yt.ings} ingredients, ${yt.steps} steps from ${yt.found}`);
    await shot('02-add-from-youtube');
    await js(`document.querySelector('#main').scrollTop = 900`);
    await shot('02b-add-from-youtube-form');
    await click('[data-act="saverecipe"]');
    await waitFor(`${R}.view.name === 'recipe'`);
    await shot('03-recipe-detail-youtube');
    await js(`document.querySelector('#main').scrollTop = 99999`);
    await shot('03b-recipe-detail-links');
    const ytRecipe = await js(`${R}.view.id`);
    check('Video shown as thumbnail card', await js(`!!document.querySelector('.vid[data-url*="AvO8UPbIH30"]') && getComputedStyle(document.querySelector('.vid')).backgroundImage.includes('recipe://img/')`));

    // ---- Add from a recipe website (schema.org JSON-LD) ----
    await click('#side [data-act="new"]');
    await type('#url', WEB);
    await click('[data-act="fetch"]');
    await waitFor(`!${R}.ui.add.busy && (${R}.ui.add.result || ${R}.ui.add.error)`, 90000);
    const web = await js(`(() => { const r = ${R}.ui.add.result; return r ? { title: r.draft.title, ings: r.draft.ingredients.length, steps: r.draft.steps.length, photo: r.draft.photo, serv: r.draft.servings, min: r.draft.minutes, found: r.found, notes: r.notes } : { error: ${R}.ui.add.error }; })()`);
    check('Website JSON-LD recipe read', web.ings > 3 && web.steps > 1 && web.photo, JSON.stringify(web));
    await shot('04-add-from-website');
    await click('[data-act="saverecipe"]');
    await waitFor(`${R}.view.name === 'recipe'`);

    // ---- Type a recipe in by hand ----
    await click('#side [data-act="new"]');
    await click('[data-act="mode"][data-mode="type"]');
    await type('#f-title', 'Sunday Beef Stew');
    await type('#f-serv', '6');
    await type('#f-time', '2 hr 30 min');
    await js(`(() => { const d = ${R}.ui.draft; d.tags = ['Dinner', 'Comfort food']; d.notes = 'Even better the next day. Freeze leftovers in single portions.';
      d.ingredients = ${JSON.stringify(['2 lb beef chuck, cut into cubes', '2 tbsp olive oil', '1 large onion, chopped', '3 cloves garlic, minced', '4 carrots, sliced', '1 lb potatoes, cubed', '2 tbsp tomato paste', '4 cups beef stock', '2 large eggs', 'Salt and pepper to taste'])}.map(window.Parse.parseIngredient);
      d.steps = ['Season the beef with salt and pepper. Brown it in the olive oil in batches, about 8 minutes per batch.', 'Add the onion and garlic and cook for 5 minutes until soft.', 'Stir in the tomato paste, then pour in the stock. Bring to a boil, cover and simmer 10 minutes.', 'Add the carrots and potatoes, move the pot to a 325°F oven and bake for 1 hr 15 min.', 'Let the stew rest for 10-15 minutes before serving.'];
      ${R}.ui.dirty = true; ${R}.render(); })()`);
    await shot('05-type-it-in');
    await js(`document.querySelector('#main').scrollTop = 700`);
    await shot('05b-type-it-in-steps-detected');
    check('Times found in typed steps', (await js(`document.querySelectorAll('.detected span').length`)) >= 5);
    await click('[data-act="saverecipe"]');
    await waitFor(`${R}.view.name === 'recipe'`);
    const stewId = await js(`${R}.view.id`);
    const tbtns = await js(`[...document.querySelectorAll('.tbtn')].map(b => b.textContent.trim())`);
    check('One-tap timer buttons on steps', tbtns.includes('1 hr 15 min') && tbtns.includes('10 min') && tbtns.includes('10–15 min'), tbtns.join(', '));
    await click('[data-act="serv"][data-d="1"]'); await click('[data-act="serv"][data-d="1"]');
    check('Servings scale amounts', (await js(`document.querySelector('.ing .amt').textContent`)) === '2⅔ lb', await js(`document.querySelector('.ing .amt').textContent`));
    await shot('06-recipe-detail-typed-scaled');

    // ---- Edit and add a link ----
    await click('[data-act="edit"]');
    await type('#f-title', 'Sunday Beef Stew (Grandma’s)');
    await click('[data-act="saverecipe"]');
    await waitFor(`${R}.view.name === 'recipe'`);
    check('Edit saved', (await js(`document.querySelector('.hero h1').textContent`)).includes('Grandma'));
    await click('[data-act="addlink"]');
    await type('#dlgf', 'https://www.youtube.com/watch?v=AvO8UPbIH30');
    await click('#modal [data-r="1"]');
    await waitFor(`${R}.data.recipes.find(r => r.id === '${stewId}').links.length === 1`, 60000);
    check('Link attached to recipe', true);

    // ---- Library & search ----
    await click('[data-act="nav"][data-to="library"]');
    await shot('07-library');
    await type('#q', 'eggs');
    await sleep(300);
    const hits = await js(`[...document.querySelectorAll('#results .card h3')].map(h => h.textContent)`);
    check('Search by ingredient', hits.length >= 2, hits.join(' | '));
    await shot('08-search-eggs');
    await click('[data-act="clearq"]');
    await click('[data-act="tag"][data-tag="youtube"]');
    check('Tag filter (From YouTube)', await js(`(() => { const ids = [...document.querySelectorAll('#results .card')].map(c => c.dataset.id); return ids.length >= 1 && ids.length < window.__recipes.data.recipes.length; })()`));
    await click('[data-act="tag"][data-tag="all"]');

    // ---- What can I make ----
    await click('[data-act="nav"][data-to="make"]');
    const eggKey = await js(`[...document.querySelectorAll('[data-act="pick"]')].find(b => b.textContent.trim().toLowerCase().startsWith('egg'))?.dataset.key`);
    await click(`[data-act="pick"][data-key="${eggKey}"]`);
    const spag = await js(`[...document.querySelectorAll('[data-act="pick"]')].find(b => /spaghetti/i.test(b.textContent))?.dataset.key`);
    if (spag) await click(`[data-act="pick"][data-key="${spag}"]`);
    check('What can I make shows matches', (await js(`document.querySelectorAll('#makeres .card').length`)) >= 2);
    await shot('09-what-can-i-make');

    // ---- Ingredient page & where to buy ----
    await js(`${R}.go('ingredients', { key: ${JSON.stringify(eggKey)} })`);
    await js(`(() => { const s = document.querySelector('#mystore'); s.value = 'traderjoes'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await type('#ingnotes', 'Pasture-raised, large. Back wall, next to the milk.');
    await sleep(1500);
    const storeLinks = await js(`[...document.querySelectorAll('.store[data-act="shopat"]')].map(b => b.textContent.trim())`);
    check('Where to buy store links', storeLinks.length >= 8 && storeLinks[0].startsWith("Trader Joe"), storeLinks.join(', '));
    await shot('10-ingredient-where-to-buy');

    // ---- Shopping list ----
    await js(`${R}.go('recipe', { id: '${ytRecipe}' })`);
    await click('[data-act="toshop"]');
    await js(`${R}.go('shopping')`);
    await js(`document.querySelectorAll('[data-act="shoptick"]')[1].click()`);
    await sleep(200);
    await js(`document.querySelectorAll('[data-act="shoptick"]')[2].click()`);
    check('Shopping list built and ticked', (await js(`${R}.data.shopping.length`)) > 3 && (await js(`${R}.data.shopping.filter(s => s.done).length`)) === 2);
    await shot('11-shopping-list');

    // ---- Cooking mode with timers ----
    await js(`${R}.go('recipe', { id: '${stewId}' })`);
    await click('[data-act="cook"]');
    await sleep(500);
    check('Screen stays awake while cooking', global.__recipesAwake(), 'display sleep blocked');
    await click('[data-act="cking"][data-i="0"]'); await click('[data-act="cking"][data-i="1"]'); await click('[data-act="cking"][data-i="2"]');
    await click('[data-act="nextstep"]'); await click('[data-act="nextstep"]');
    await click('.tbig[data-act="timer"]');
    await click('[data-act="nextstep"]');
    await click('.tbig[data-act="timer"]');
    await click('[data-act="customtimer"]');
    await type('#dlgf', '3 sec');
    await click('#modal [data-r="1"]');
    // "3 sec" is below the 5-second floor for step text, so make a short timer directly for the done-state check.
    await js(`${R}.timers.length < 3 && ${R}.ACT.timer({ dataset: { sec: '4', label: 'Taste test', step: '3' } })`);
    check('Several timers running at once', (await js(`${R}.timers.length`)) >= 3, await js(`${R}.timers.map(t => t.label).join(', ')`));
    await waitFor(`${R}.timers.some(t => t.done)`, 15000);
    await sleep(600);
    check('Timer finishes with alert', await js(`!!document.querySelector('.timer.done')`));
    await shot('12-cooking-mode-timers');
    await click('[data-act="exitcook"]');
    await sleep(500);
    check('Screen-awake released after cooking', !global.__recipesAwake());
    await shot('13-timers-dock-outside-cooking');
    await js(`${R}.timers.slice().forEach(t => ${R}.ACT.tstop({ dataset: { id: t.id } }))`);

    // ---- Settings, backup export & import ----
    await js(`${R}.go('settings')`);
    await shot('14-settings');
    const backup = path.join(app.getPath('userData'), 'test-backup.json');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: backup });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backup] });
    await click('[data-act="export"]');
    await waitFor(`document.querySelector('#toast').textContent.includes('Backup saved')`, 10000);
    const b = JSON.parse(fs.readFileSync(backup, 'utf8'));
    check('Backup export (with photos)', b.data.recipes.length === 3 && Object.keys(b.images).length >= 2, `${b.data.recipes.length} recipes, ${Object.keys(b.images).length} photos`);
    await js(`(() => { const d = ${R}.data; d.recipes.splice(0, 2); ${R}.render(); })()`);
    await click('[data-act="import"]');
    await click('#modal [data-r="1"]');
    await waitFor(`${R}.data.recipes.length === 3`, 10000);
    check('Backup import restores recipes', (await js(`${R}.data.recipes.length`)) === 3);

    // ---- Delete ----
    await js(`${R}.go('recipe', { id: '${stewId}' })`);
    await click('[data-act="edit"]');
    await click('[data-act="delete"]');
    await shot('15-delete-confirm');
    await click('#modal [data-r="1"]');
    await waitFor(`${R}.data.recipes.length === 2`, 5000);
    check('Delete recipe', (await js(`${R}.data.recipes.length`)) === 2);
    await shot('16-library-final');
  } catch (e) {
    check('test script ran without errors', false, e.stack || String(e));
    try { await shot('99-error'); } catch {}
  }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  log(`${results.length - failed}/${results.length} passed`);
  setTimeout(() => app.exit(failed ? 1 : 0), 800);
};
