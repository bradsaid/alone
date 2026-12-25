#!/usr/bin/env node
// Checks every Amazon link in the built site (run `node build.js` first) and writes
// reports/affiliate-link-audit.csv with the rows a person should look at.
//
// It checks what can be checked without loading Amazon: the tracking tag, the rel attribute,
// that each /dp/ ASIN is a live product in data/products.json, and what the last recorded check
// of that listing said. It does NOT open Amazon pages: Amazon serves a CAPTCHA to scripts, so
// whether a listing is still in stock has to be confirmed in a browser. Exit code 1 means a
// link is missing its tag or rel, or points at an ASIN the data doesn't know.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.config.json'), 'utf8'));
const TAG = process.env.AMAZON_TAG || config.amazon_tag;
const REL = 'sponsored nofollow noopener';
const products = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/products.json'), 'utf8')).products;
const byAsin = new Map(products.filter((p) => p.asin).map((p) => [p.asin, p]));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.html') ? [path.join(dir, e.name)] : []);
const links = new Map(); // url -> { pages:Set, problems:Set }
let total = 0;
for (const file of walk(DIST)) {
  const page = '/' + path.relative(DIST, file).replace(/index\.html$/, '');
  const html = fs.readFileSync(file, 'utf8');
  for (const m of html.matchAll(/<a\b[^>]*href="(https?:\/\/[^"]*(?:amazon\.[a-z.]+|amzn\.to)[^"]*)"[^>]*>/g)) {
    const tagHtml = m[0];
    const url = m[1].replace(/&amp;/g, '&');
    const u = new URL(url);
    if (u.pathname.startsWith('/gp/help/')) continue; // Amazon's privacy notice on the About page, not a shop link
    total++;
    const rec = links.get(url) || { pages: new Set(), problems: new Set() };
    rec.pages.add(page);
    if (u.hostname !== 'www.amazon.com') rec.problems.add(`unexpected host ${u.hostname}`);
    if (u.searchParams.get('tag') !== TAG) rec.problems.add(`tag is "${u.searchParams.get('tag') || ''}", not ${TAG}`);
    if ((tagHtml.match(/rel="([^"]*)"/) || [])[1] !== REL) rec.problems.add(`rel is not "${REL}"`);
    if (!/target="_blank"/.test(tagHtml)) rec.problems.add('no target="_blank"');
    const dp = u.pathname.match(/^\/dp\/([^/]+)\/?$/);
    if (dp) {
      const pr = byAsin.get(dp[1]);
      if (!/^[A-Z0-9]{10}$/.test(dp[1])) rec.problems.add('ASIN is not 10 letters or digits');
      else if (!pr) rec.problems.add('ASIN is not in data/products.json');
      else if (pr.status === 'hold') rec.problems.add('product is on hold but still linked');
    } else if (!(u.pathname === '/s' && u.searchParams.get('k'))) rec.problems.add('neither a /dp/ASIN link nor a search');
    links.set(url, rec);
  }
}

const rows = [];
let hard = 0;
for (const [url, rec] of links) {
  const asin = (url.match(/\/dp\/([A-Z0-9]{10})/) || [])[1] || '';
  const pr = byAsin.get(asin);
  const c = (pr && pr.checked) || null;
  const notes = [...rec.problems];
  hard += rec.problems.size ? 1 : 0;
  if (pr) {
    if (!c) notes.push('never checked');
    else {
      if (c.availability === 'unavailable') notes.push('last check: listed as unavailable');
      else if (c.availability !== 'available') notes.push('availability not confirmed: open in a browser');
      if (c.verdict !== 'match' && !c.accepted) notes.push(`last check: ${c.verdict}`);
    }
  }
  if (!notes.length) continue;
  rows.push([rec.problems.size ? 'fix' : 'check by hand', asin, pr ? `${pr.brand || ''} ${pr.name}`.trim() : '', pr ? pr.gear : '', asin ? `https://www.amazon.com/dp/${asin}` : url, c ? c.date || '' : '', notes.join('; '), rec.pages.size, [...rec.pages].slice(0, 3).join(' ')]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]) * -1 || a[3].localeCompare(b[3]));
const csv = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
const out = path.join(ROOT, 'reports/affiliate-link-audit.csv');
fs.writeFileSync(out, [['action', 'asin', 'product', 'gear', 'untagged_link', 'last_checked', 'why', 'pages', 'example_pages'], ...rows].map((r) => r.map(csv).join(',')).join('\n') + '\n');
const dps = [...links.keys()].filter((u) => u.includes('/dp/')).length;
console.log(`${total} Amazon links on the site: ${dps} product listings and ${links.size - dps} searches.`);
console.log(`${hard} with a tag, rel or ASIN problem. ${rows.length - hard} product listings to confirm in a browser.`);
console.log(`Wrote ${path.relative(ROOT, out)}`);
process.exit(hard ? 1 : 0);
