#!/usr/bin/env node
// Downloads each product's brand photo (`image_source` in data/products.json) into
// src/assets/products/, shrinks it to 600px on the long side with macOS `sips`, and records
// `image`, `image_w` and `image_h` back into data/products.json. The photos are committed with
// the site, so this only runs on your Mac when products change.
//
//   node scripts/fetch-product-images.js           # fetch photos that are missing
//   FORCE=1 node scripts/fetch-product-images.js   # re-fetch every photo
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data/products.json');
const OUT_DIR = path.join(ROOT, 'src/assets/products');
const MAX = 600;
const FORCE = process.env.FORCE === '1';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

const hasSips = (() => { try { execFileSync('sips', ['--help'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const sips = (...args) => execFileSync('sips', args, { encoding: 'utf8' });
const dims = (file) => {
  const out = sips('-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', file);
  return { w: Number(/pixelWidth: (\d+)/.exec(out)[1]), h: Number(/pixelHeight: (\d+)/.exec(out)[1]), alpha: /hasAlpha: yes/.test(out) };
};

// Only trust the bytes: a real JPEG, PNG or WebP file, whatever the server claims.
function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

async function main() {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'product-photos-'));
  const failed = [];
  let fetched = 0;

  for (const pr of data.products) {
    if (!pr.id || !pr.image_source) continue;
    if (!FORCE && pr.image && fs.existsSync(path.join(ROOT, 'src/assets', pr.image))) continue;
    try {
      const res = await fetch(pr.image_source, { headers: { 'User-Agent': UA, Accept: 'image/jpeg,image/png,image/webp;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 15 * 1024 * 1024) throw new Error('file over 15 MB');
      const kind = sniff(buf);
      if (!kind) throw new Error(buf.subarray(4, 12).toString('latin1').startsWith('ftypavi') ? 'server sent AVIF' : 'not a JPEG, PNG or WebP image');
      const src = path.join(tmp, `${pr.id}.${kind}`);
      fs.writeFileSync(src, buf);

      let ext = kind, out;
      if (hasSips) {
        const d = dims(src);
        ext = 'jpg';   // sips puts transparent areas on white, and JPEG is a fraction of the size
        out = path.join(OUT_DIR, `${pr.id}.${ext}`);
        const args = [];
        if (Math.max(d.w, d.h) > MAX) args.push('-Z', String(MAX));
        args.push('-s', 'format', 'jpeg', '-s', 'formatOptions', '82');
        sips(...args, src, '--out', out);
        const f = dims(out);
        pr.image_w = f.w; pr.image_h = f.h;
      } else {
        out = path.join(OUT_DIR, `${pr.id}.${ext}`);
        fs.copyFileSync(src, out);
        delete pr.image_w; delete pr.image_h;
      }
      for (const old of ['jpg', 'png', 'webp']) {
        const p = path.join(OUT_DIR, `${pr.id}.${old}`);
        if (old !== ext && fs.existsSync(p)) fs.unlinkSync(p);
      }
      pr.image = `products/${pr.id}.${ext}`;
      fetched++;
      console.log(`ok    ${pr.id}  ${pr.image_w || '?'}x${pr.image_h || '?'}`);
    } catch (e) {
      failed.push(pr.id);
      console.log(`FAIL  ${pr.id}  ${e.message}  (${pr.image_source})`);
    }
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n');
  console.log(`\n${fetched} photo(s) saved to src/assets/products/${failed.length ? `, ${failed.length} failed: ${failed.join(', ')}` : ''}`);
  if (!hasSips) console.log('sips not found: photos were saved at full size.');
}

main();
