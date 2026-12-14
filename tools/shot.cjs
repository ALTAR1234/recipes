// Usage: electron tools/shot.cjs <file.html> <out.png> [width] [height] [selector]
// Renders an HTML file and saves a PNG (full page or one element).
const { app, BrowserWindow } = require('electron');
const path = require('node:path'); const fs = require('node:fs');
const [file, out, w = '1400', h = '900', sel] = process.argv.slice(2).filter(a => !a.startsWith('--') && !a.endsWith('shot.cjs') && a !== '.');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: +w, height: +h, useContentSize: true, enableLargerThanScreen: true, transparent: !!process.env.SHOT_TRANSPARENT, backgroundColor: process.env.SHOT_TRANSPARENT ? '#00000000' : '#ffffff', show: false, webPreferences: { offscreen: true } });
  win.setContentSize(+w, +h);
  await win.loadFile(path.resolve(file));
  await new Promise(r => setTimeout(r, 2500));
  let rect;
  if (sel) rect = await win.webContents.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();window.scrollTo(0,r.top+scrollY);const q=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:Math.round(q.left),y:Math.round(q.top),width:Math.round(q.width),height:Math.round(q.height)}})()`);
  await new Promise(r => setTimeout(r, 600));
  const img = await win.webContents.capturePage(rect);
  fs.writeFileSync(out, img.toPNG());
  app.quit();
});
