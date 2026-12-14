// Builds a Mac app zip on Windows: copies Electron's official darwin zip entry by entry
// (raw bytes, so symlinks and file modes survive), renames Electron.app to Recipes.app,
// drops in app.asar, the icon and a patched Info.plist.
// Usage: node tools/mac-zip.cjs <electron-darwin.zip> <app.asar> <out.zip>
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');
const [src, asarPath, out] = process.argv.slice(2);
const pkg = require('../package.json');
const NAME = pkg.build.productName || pkg.productName || 'Recipes';
const VERSION = pkg.version;

const z = fs.readFileSync(src);
let eocd = z.length - 22;
while (eocd >= 0 && z.readUInt32LE(eocd) !== 0x06054b50) eocd--;
if (eocd < 0) throw new Error('no end of central directory');
const count = z.readUInt16LE(eocd + 10);
let p = z.readUInt32LE(eocd + 16);
if (count === 0xffff || p === 0xffffffff) throw new Error('zip64 source not supported');

const entries = [];
for (let i = 0; i < count; i++) {
  if (z.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central header');
  const e = {
    madeBy: z.readUInt16LE(p + 4), need: z.readUInt16LE(p + 6), flags: z.readUInt16LE(p + 8),
    method: z.readUInt16LE(p + 10), time: z.readUInt16LE(p + 12), date: z.readUInt16LE(p + 14),
    crc: z.readUInt32LE(p + 16), csize: z.readUInt32LE(p + 20), usize: z.readUInt32LE(p + 24),
    attr: z.readUInt32LE(p + 38), off: z.readUInt32LE(p + 42),
  };
  const nl = z.readUInt16LE(p + 28), xl = z.readUInt16LE(p + 30), cl = z.readUInt16LE(p + 32);
  e.name = z.toString('utf8', p + 46, p + 46 + nl);
  if (e.csize === 0xffffffff || e.usize === 0xffffffff || e.off === 0xffffffff) throw new Error('zip64 entry');
  const lnl = z.readUInt16LE(e.off + 26), lxl = z.readUInt16LE(e.off + 28);
  e.data = z.subarray(e.off + 30 + lnl + lxl, e.off + 30 + lnl + lxl + e.csize);
  entries.push(e);
  p += 46 + nl + xl + cl;
}

const now = new Date();
const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
const fresh = (name, buf, mode = 0o100644) => ({
  name, madeBy: 0x031e, need: 20, flags: 0x800, method: 8, time: dosTime, date: dosDate,
  crc: zlib.crc32(buf) >>> 0, usize: buf.length, data: zlib.deflateRawSync(buf, { level: 9 }),
  attr: (mode << 16) >>> 0,
});
const inflate = (e) => (e.method === 0 ? e.data : zlib.inflateRawSync(e.data));

// icon: icns with PNG payloads (ic09 = 512px, ic10 = 1024px slot also accepts 512)
const png = fs.readFileSync(path.join(__dirname, '..', 'icon.png'));
const chunk = (type, data) => { const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(data.length + 8, 4); return Buffer.concat([h, data]); };
const body = Buffer.concat([chunk('ic09', png)]);
const icnsHead = Buffer.alloc(8); icnsHead.write('icns', 0, 'ascii'); icnsHead.writeUInt32BE(body.length + 8, 4);
const icns = Buffer.concat([icnsHead, body]);

const setKey = (xml, key, val) => {
  const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
  return re.test(xml) ? xml.replace(re, `$1${val}$2`) : xml.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${val}</string>`);
};

const outEntries = [];
let sawPlist = false, sawIcon = false;
for (const e of entries) {
  if (!e.name.startsWith('Electron.app/')) { outEntries.push(e); continue; }
  const name = NAME + '.app/' + e.name.slice('Electron.app/'.length);
  if (name === `${NAME}.app/Contents/Resources/default_app.asar`) continue;
  if (name === `${NAME}.app/Contents/Info.plist`) {
    let xml = inflate(e).toString('utf8');
    xml = setKey(xml, 'CFBundleName', NAME);
    xml = setKey(xml, 'CFBundleDisplayName', NAME);
    xml = setKey(xml, 'CFBundleIdentifier', pkg.build.appId);
    xml = setKey(xml, 'CFBundleShortVersionString', VERSION);
    xml = setKey(xml, 'CFBundleVersion', VERSION);
    xml = setKey(xml, 'LSApplicationCategoryType', 'public.app-category.lifestyle');
    outEntries.push(fresh(name, Buffer.from(xml, 'utf8'), (e.attr >>> 16) || 0o100644));
    sawPlist = true; continue;
  }
  if (name === `${NAME}.app/Contents/Resources/electron.icns`) {
    outEntries.push(fresh(name, icns, (e.attr >>> 16) || 0o100644)); sawIcon = true; continue;
  }
  outEntries.push({ ...e, name, flags: (e.flags & ~0x8) | 0x800 });
}
if (!sawPlist || !sawIcon) throw new Error('Info.plist or electron.icns not found');
outEntries.push(fresh(`${NAME}.app/Contents/Resources/app.asar`, fs.readFileSync(asarPath)));
outEntries.push(fresh('How to open Recipes on a Mac.txt', Buffer.from(fs.readFileSync(path.join(__dirname, 'mac-readme.txt'), 'utf8').replace(/\r\n/g, '\n'))));

const fd = fs.openSync(out, 'w');
let pos = 0;
const write = (b) => { fs.writeSync(fd, b); pos += b.length; };
const central = [];
for (const e of outEntries) {
  const nb = Buffer.from(e.name, 'utf8');
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(e.need, 4); h.writeUInt16LE(e.flags & ~0x8, 6);
  h.writeUInt16LE(e.method, 8); h.writeUInt16LE(e.time, 10); h.writeUInt16LE(e.date, 12);
  h.writeUInt32LE(e.crc, 14); h.writeUInt32LE(e.data.length, 18); h.writeUInt32LE(e.usize, 22);
  h.writeUInt16LE(nb.length, 26); h.writeUInt16LE(0, 28);
  const off = pos;
  write(h); write(nb); write(e.data);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.madeBy, 4); c.writeUInt16LE(e.need, 6);
  c.writeUInt16LE(e.flags & ~0x8, 8); c.writeUInt16LE(e.method, 10); c.writeUInt16LE(e.time, 12);
  c.writeUInt16LE(e.date, 14); c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.data.length, 20);
  c.writeUInt32LE(e.usize, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(e.attr >>> 0, 38);
  c.writeUInt32LE(off, 42);
  central.push(c, nb);
}
const cdStart = pos;
for (const b of central) write(b);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(outEntries.length, 8); end.writeUInt16LE(outEntries.length, 10);
end.writeUInt32LE(pos - cdStart, 12); end.writeUInt32LE(cdStart, 16);
write(end);
fs.closeSync(fd);
console.log(`${out}: ${outEntries.length} entries, ${(pos / 1048576).toFixed(1)} MB`);
