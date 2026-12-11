#!/usr/bin/env node
// Renders a 1200x630 share card (og:image) for every survivalist and season page into
// src/assets/og/, from reports/share-cards.json, which `node build.js` writes. Uses headless
// Chrome and `sips` on macOS. The cards are committed with the site, like the product photos.
//
//   node build.js && node scripts/render-share-cards.js    # render new or changed cards
//   FORCE=1 node scripts/render-share-cards.js              # re-render every card
//
// Then run `node build.js` again so the pages point at the new cards.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LIST = path.join(ROOT, 'reports/share-cards.json');
const DONE = path.join(ROOT, 'reports/share-cards-rendered.json');
const OUT = path.join(ROOT, 'src/assets/og');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FORCE = process.env.FORCE === '1';
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
const host = new URL(config.site_url).host;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fileUrl = (p) => 'file://' + p.split(path.sep).map(encodeURIComponent).join('/');
const font = (family, weight, file) => `@font-face { font-family: '${family}'; font-weight: ${weight}; src: url(${fileUrl(path.join(ROOT, 'src/assets/fonts', file))}) format('woff2'); }`;

const CSS = `
${font('Barlow Condensed', 600, 'barlow-condensed-600-latin.woff2')}
${font('Barlow Condensed', 700, 'barlow-condensed-700-latin.woff2')}
${font('Barlow Condensed', 800, 'barlow-condensed-800-latin.woff2')}
${font('Barlow', 500, 'barlow-500-latin.woff2')}
html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
.card { box-sizing: border-box; width: 1200px; height: 630px; padding: 56px 72px 48px; color: #f3efe5;
  background: linear-gradient(160deg, #14211b 0%, #0f1a15 100%); border-top: 10px solid #c4511b;
  display: grid; grid-template-columns: 1fr 470px; grid-template-rows: auto 1fr auto; column-gap: 56px;
  font-family: 'Barlow', sans-serif; }
.d { font-family: 'Barlow Condensed', sans-serif; text-transform: uppercase; }
.brand { grid-column: 1 / -1; display: flex; align-items: center; gap: 14px; font-weight: 800; font-size: 30px; letter-spacing: .05em; }
.brand img { width: 46px; height: 46px; }
.main { align-self: center; }
.eyebrow { font-weight: 700; letter-spacing: .12em; font-size: 26px; color: #c4511b; margin: 0 0 10px; }
h1 { font-weight: 800; font-size: 96px; line-height: .92; margin: 0; letter-spacing: .01em; }
h1.long { font-size: 80px; }
.sub { font-size: 30px; color: rgba(243,239,229,.85); margin: 18px 0 0; }
.badge { display: inline-block; margin-top: 26px; font-weight: 800; letter-spacing: .07em; font-size: 30px; padding: 6px 16px; border-radius: 8px; border: 2px solid rgba(243,239,229,.35); }
.badge.win { background: #d6a03a; border-color: #d6a03a; color: #14211b; }
.list { align-self: center; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12); border-radius: 14px; padding: 22px 28px; }
.list h2 { font-weight: 700; letter-spacing: .12em; font-size: 22px; color: #a9bca3; margin: 0 0 10px; }
.list ol { list-style: none; margin: 0; padding: 0; }
.list li { display: flex; gap: 14px; align-items: baseline; font-size: 25px; line-height: 1.32; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.list li .n { font-family: 'Barlow Condensed', sans-serif; font-weight: 800; color: #c4511b; width: 30px; flex: none; }
.list li .v { margin-left: auto; font-family: 'Barlow Condensed', sans-serif; font-weight: 700; color: #a9bca3; }
.list.big li { font-size: 30px; line-height: 1.45; }
.foot { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: flex-end; font-size: 22px; color: rgba(243,239,229,.6); }
.foot .url { font-weight: 700; letter-spacing: .08em; color: #a9bca3; font-size: 24px; }
`;

function html(c) {
  const logo = fileUrl(path.join(ROOT, 'src/assets/favicon.svg'));
  const list = c.kind === 'survivalist'
    ? (c.lines.length ? `<div class="list"><h2 class="d">${c.partial ? `${c.lines.length} of 10 items known` : `The ${c.lines.length} items`}</h2><ol>${c.lines.map((l, i) => `<li><span class="n">${String(i + 1).padStart(2, '0')}</span><span>${esc(l)}</span></li>`).join('')}</ol></div>` : '<div></div>')
    : (c.lines.length ? `<div class="list big"><h2 class="d">Most packed</h2><ol>${c.lines.map((l) => { const [name, v] = l.split('|'); return `<li><span>${esc(name)}</span><span class="v">${esc(v)}</span></li>`; }).join('')}</ol></div>` : '<div></div>');
  const main = c.kind === 'survivalist'
    ? `<p class="eyebrow d">${esc(c.eyebrow)}</p><h1 class="d${c.title.length > 16 ? ' long' : ''}">${esc(c.title)}</h1>${c.badge ? `<span class="badge d${c.win ? ' win' : ''}">${esc(c.badge)}</span>` : ''}`
    : `<p class="eyebrow d">${esc(c.eyebrow)}</p><h1 class="d${c.title.length > 16 ? ' long' : ''}">${esc(c.title)}</h1>${c.sub ? `<p class="sub">${esc(c.sub)}</p>` : ''}${c.winner ? `<span class="badge d">${esc(c.winner)}</span>` : ''}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><div class="card">
  <div class="brand d"><img src="${logo}" alt="">${esc(config.site_name)}</div>
  <div class="main">${main}</div>
  ${list}
  <div class="foot"><span>The unofficial field guide to ${c.series ? `<em>${esc(c.series)}</em>` : "HISTORY's <em>Alone</em>"}</span><span class="url d">${esc(host)}</span></div>
</div></body></html>`;
}

function main() {
  if (!fs.existsSync(LIST)) { console.log('reports/share-cards.json not found: run node build.js first.'); process.exit(1); }
  if (!fs.existsSync(CHROME)) { console.log(`Google Chrome not found at ${CHROME}.`); process.exit(1); }
  const cards = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const done = !FORCE && fs.existsSync(DONE) ? JSON.parse(fs.readFileSync(DONE, 'utf8')) : {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'share-cards-'));
  fs.mkdirSync(OUT, { recursive: true });
  let n = 0;
  for (const c of cards) {
    const doc = html(c);
    const hash = crypto.createHash('md5').update(doc).digest('hex');
    const jpg = path.join(OUT, `${c.key}.jpg`);
    if (done[c.key] === hash && fs.existsSync(jpg)) continue;
    const page = path.join(tmp, `${c.key}.html`), png = path.join(tmp, `${c.key}.png`);
    fs.writeFileSync(page, doc);
    execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
      '--virtual-time-budget=2000', '--window-size=1200,630', `--screenshot=${png}`, fileUrl(page)], { stdio: 'ignore' });
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '65', png, '--out', jpg], { stdio: 'ignore' });
    done[c.key] = hash;
    n++;
    if (n % 20 === 0) console.log(`  ${n} rendered…`);
  }
  // Remove cards for pages that no longer exist.
  const keep = new Set(cards.map((c) => `${c.key}.jpg`));
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.jpg') && !keep.has(f)) { fs.unlinkSync(path.join(OUT, f)); delete done[f.replace(/\.jpg$/, '')]; }
  fs.writeFileSync(DONE, JSON.stringify(done, null, 1));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${n} share card(s) rendered to src/assets/og/ (${cards.length} in all). Run node build.js to use them.`);
}

main();
