#!/usr/bin/env node
// Local preview: builds the site for the root path, serves dist/ on http://localhost:8080,
// and rebuilds when data/, src/ or build.js change. No dependencies: `node serve.js`
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 8080;
process.env.BASE_PATH = '';
process.env.SITE_URL = `http://localhost:${PORT}`;

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

function rebuild() {
  delete require.cache[require.resolve('./build.js')];
  try { require('./build.js').build(); } catch (e) { console.error('Build failed:', e.message); }
}
rebuild();

let timer;
for (const dir of ['data', 'src']) {
  fs.watch(path.join(ROOT, dir), { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(rebuild, 150); });
}
fs.watch(path.join(ROOT, 'build.js'), () => { clearTimeout(timer); timer = setTimeout(rebuild, 150); });

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(OUT, p);
  if (!file.startsWith(OUT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(404, { 'Content-Type': TYPES['.html'] });
    res.end(fs.existsSync(path.join(OUT, '404.html')) ? fs.readFileSync(path.join(OUT, '404.html')) : 'Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`\nPreview: http://localhost:${PORT}  (Ctrl+C to stop)`));
