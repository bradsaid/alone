#!/usr/bin/env node
// Static site generator for the Alone fan site. No dependencies: `node build.js`
// reads data/ and src/ and writes the finished site to dist/.
//
// Environment overrides (the GitHub Pages workflow sets the first two):
//   SITE_URL   absolute site address, e.g. https://alonegearlist.com
//   BASE_PATH  path prefix when served from a subfolder, e.g. /alone ("" on a custom domain)
//   AMAZON_TAG Amazon Associates tracking ID
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist');
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

function build() {
  const config = readJSON('site.config.json');
  const SITE = config.site_name;
  const SITE_URL = (process.env.SITE_URL || config.site_url).replace(/\/+$/, '');
  const BASE = (process.env.BASE_PATH !== undefined ? process.env.BASE_PATH : config.base_path || '').replace(/\/+$/, '');
  const TAG = process.env.AMAZON_TAG || config.amazon_tag || '';
  const YEAR = new Date().getFullYear();
  const pages = [];
  const warnings = [];

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const u = (p) => BASE + p;
  const abs = (p) => SITE_URL + p;
  const amazonSearch = (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}${TAG ? `&tag=${encodeURIComponent(TAG)}` : ''}`;
  const amazonDp = (asin) => `https://www.amazon.com/dp/${asin}${TAG ? `?tag=${encodeURIComponent(TAG)}` : ''}`;
  const AFF = 'rel="sponsored nofollow noopener" target="_blank"';
  const pad2 = (n) => String(n).padStart(2, '0');
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  const clip = (s, max = 155) => {
    s = String(s).replace(/\s+/g, ' ').trim();
    if (s.length <= max) return s;
    return s.slice(0, s.lastIndexOf(' ', max - 1)).replace(/[,;:.\s]+$/, '') + '…';
  };
  // A meta description built from whole sentences: the first base, plus whichever of the optional
  // extra sentences bring it to 135-155 characters. Nothing is ever cut off mid-sentence.
  const DESC_MIN = 135, DESC_MAX = 155;
  const fitDesc = (bases, extras = []) => {
    const cands = [];
    for (const b of [].concat(bases)) for (let m = 0; m < (1 << extras.length); m++) cands.push([b, ...extras.filter((_, i) => m & (1 << i))].join(' ').replace(/\s+/g, ' ').trim());
    const fits = cands.filter((c) => c.length >= DESC_MIN && c.length <= DESC_MAX);
    if (fits.length) return fits[0];
    const under = cands.filter((c) => c.length <= DESC_MAX).sort((a, b) => b.length - a.length);
    return under[0] || cands.sort((a, b) => a.length - b.length)[0];
  };
  const pctOf = (n, d) => (d ? Math.round((100 * n) / d) : 0);
  // Short questions and answers in plain HTML, written from the data (no FAQ markup).
  const takeaways = (title, qa) => { qa = qa.filter((x) => x && x[1]); return qa.length ? `<div class="takeaways"><h2>${esc(title)}</h2><dl class="qa">${qa.map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${a}</dd></div>`).join('')}</dl></div>` : ''; };
  const listify = (arr) => arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((c) => /\p{L}/u.test(c)).slice(0, 2).join('').toUpperCase();
  const fmtDate = (d) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : null;

  // ---------- data ----------
  const gearData = readJSON('data/gear.json');
  const categories = gearData.categories.map((c) => ({ ...c, url: `/gear/#${c.slug}`, gear: [] }));
  const catBySlug = Object.fromEntries(categories.map((c) => [c.slug, c]));
  const gear = gearData.items.map((g) => ({
    ...g,
    re: g.match.map((m) => new RegExp(m, 'i')),
    url: `/gear/${g.slug}/`,
    cat: catBySlug[g.category] || catBySlug.other,
    uses: [],
    products: [],
  }));
  gear.forEach((g) => g.cat.gear.push(g));
  const matchGear = (raw) => gear.find((g) => g.re.some((r) => r.test(raw))) || null;

  // Products (data/products.json): specific Amazon listings for each gear type. "primary" is the
  // default pick; `for_raw` (a pattern) targets brand-specific raw items such as "Leatherman";
  // `used_by` ties a product to survivalists a source says used it. Entries without an ASIN or
  // with status "hold" stay out of the site (they still show on the review page).
  const productFile = path.join(ROOT, 'data/products.json');
  const allProducts = fs.existsSync(productFile) ? JSON.parse(fs.readFileSync(productFile, 'utf8')).products : [];
  const gearBySlug = Object.fromEntries(gear.map((g) => [g.slug, g]));
  for (const pr of allProducts) {
    if (!pr.asin || pr.status === 'hold') continue;
    const g = gearBySlug[pr.gear];
    if (!g) { warnings.push(`products.json: unknown gear "${pr.gear}" (${pr.name})`); continue; }
    if (pr.image && !fs.existsSync(path.join(ROOT, 'src/assets', pr.image))) { warnings.push(`products.json: missing image ${pr.image}`); pr.image = null; }
    pr.re = pr.for_raw ? new RegExp(pr.for_raw, 'i') : null;
    pr.url = amazonDp(pr.asin);
    pr.title = [pr.brand, pr.name.startsWith(pr.brand) ? pr.name.slice(pr.brand.length).trim() : pr.name].filter(Boolean).join(' ');
    pr.used_by = pr.used_by || [];
    g.products.push(pr);
  }
  const roleRank = { primary: 0, alternate: 1, used: 2, companion: 3 };
  for (const g of gear) {
    g.picks = g.products.filter((p) => !p.re).sort((a, b) => (roleRank[a.role] ?? 2) - (roleRank[b.role] ?? 2));
    g.pick = g.picks.find((p) => p.role === 'primary' || p.role === 'alternate') || null;
  }

  const seasonDir = path.join(ROOT, 'data/seasons');
  const seasons = fs.readdirSync(seasonDir).filter((f) => f.endsWith('.json')).map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(seasonDir, f), 'utf8'));
    // Three kinds: HISTORY's main series ("Alone"), its spin-offs ("Alone: Frozen") and
    // international versions ("Alone Australia"), which number their own seasons.
    s.kind = s.series === 'Alone' ? 'main' : /^Alone:/.test(s.series) ? 'spinoff' : 'international';
    const intl = s.kind === 'international';
    s.code = s.series_short || (intl ? s.series.replace(/^Alone\s+/, '').slice(0, 2).toUpperCase() : '');
    s.name = s.kind === 'main' ? `Season ${s.season}` : intl || s.season > 1 ? `${s.series} Season ${s.season}` : s.series;
    s.full = s.kind === 'main' ? `Alone Season ${s.season}` : s.name;
    s.short = s.kind === 'main' ? `S${s.season}` : intl ? `${s.code} S${s.season}` : s.series.replace(/^Alone:\s*/, '');
    s.kindLabel = s.kind === 'main' ? 'Alone' : intl ? s.series : 'Spin-off';
    s.when = s.premiere_date || `${s.year || 9999}-12-31`;
    s.url = `/seasons/${s.slug}/`;
    // Short place name for cards and titles: data may set location_short, else the text before the first comma.
    s.loc = s.location_short || (s.location ? s.location.split(/,|\(/)[0].trim() : null);
    s.contestants = (s.contestants || []).slice().sort((a, b) => (a.placement ?? 99) - (b.placement ?? 99));
    return s;
  }).sort((a, b) => {
    const rank = { main: 0, international: 1, spinoff: 2 };
    return rank[a.kind] - rank[b.kind] || (a.kind === 'spinoff' ? (a.year - b.year) || a.season - b.season : a.series.localeCompare(b.series) || a.season - b.season);
  });
  seasons.forEach((s, i) => (s.order = i));
  const mainSeasons = seasons.filter((s) => s.kind === 'main');
  const spinoffs = seasons.filter((s) => s.kind === 'spinoff');
  const intlSeries = [...new Set(seasons.filter((s) => s.kind === 'international').map((s) => s.series))];
  const HAS_AU = intlSeries.includes('Alone Australia');

  const people = new Map();
  const unmatched = new Map();
  const allApps = [];
  for (const s of seasons) {
    for (const c of s.contestants) {
      if (!c.slug || !c.name) { warnings.push(`${s.slug}: contestant without slug/name`); continue; }
      let p = people.get(c.slug);
      if (!p) people.set(c.slug, (p = { slug: c.slug, name: c.name, url: `/survivalists/${c.slug}/`, apps: [] }));
      const app = { ...c, season: s, person: p };
      // Season 4 teams shared one list of items: count that kit once in every statistic.
      app.kitKey = c.items_shared_with_partner ? `${s.slug}:${c.team || [c.name, c.partner].sort().join('+')}` : `${s.slug}:${c.slug}`;
      app.items = (c.items || []).map((raw, i) => {
        const g = matchGear(raw);
        if (!g) unmatched.set(raw, [...(unmatched.get(raw) || []), `${c.name} (${s.short})`]);
        return { n: i + 1, raw, gear: g };
      });
      app.items.forEach((it) => it.gear && it.gear.uses.push({ app, raw: it.raw }));
      app.partial = app.items.length > 0 && c.items_complete === false;
      if (app.items.length && app.items.length !== 10 && !app.partial) warnings.push(`${s.slug}: ${c.name} has ${app.items.length} items`);
      if (c.placement === 1 && s.winner_days && c.days !== s.winner_days) warnings.push(`${s.slug}: winner ${c.name} has ${c.days} days but the season says ${s.winner_days}`);
      p.apps.push(app);
      allApps.push(app);
    }
  }
  for (const p of people.values()) {
    p.apps.sort((a, b) => a.season.when.localeCompare(b.season.when) || a.season.order - b.season.order);
    p.latest = p.apps[p.apps.length - 1];
    p.first = p.apps[0];
    p.best = p.apps.reduce((b, a) => ((a.placement ?? 99) < (b.placement ?? 99) ? a : b));
    p.maxDays = Math.max(0, ...p.apps.map((a) => a.days || 0));
    p.wins = p.apps.filter((a) => a.placement === 1);
  }
  const peopleList = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  // One entry per distinct kit (team members who shared a list collapse into one).
  const uniqueKits = (apps) => { const m = new Map(); apps.forEach((a) => m.has(a.kitKey) || m.set(a.kitKey, a)); return [...m.values()]; };
  // Statistics (counts, percentages, rankings) use complete kits only, so a partly known list
  // doesn't drag percentages down. Partial lists still appear on profiles and gear pages.
  const statKit = (a) => a.items.length > 0 && !a.partial;
  const kits = uniqueKits(allApps.filter(statKit));
  for (const g of gear) {
    const gk = uniqueKits(g.uses.map((x) => x.app).filter(statKit));
    g.count = gk.length;
    g.pct = kits.length ? Math.round((100 * g.count) / kits.length) : 0;
    g.winKits = gk.filter((a) => a.placement === 1).length;
    const days = gk.map((a) => a.days).filter((d) => typeof d === 'number');
    g.avgDays = days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null;
  }
  const gearRanked = gear.filter((g) => g.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const winners = allApps.filter((a) => a.placement === 1).sort((a, b) => a.season.order - b.season.order || a.name.localeCompare(b.name));
  const winnerKits = uniqueKits(winners);
  const statWinnerKits = winnerKits.filter(statKit);
  const kitMates = (a) => allApps.filter((x) => x.kitKey === a.kitKey && x !== a);
  const kitNames = (a) => [a, ...kitMates(a)].map((x) => x.name);
  const maxDaysEver = Math.max(1, ...allApps.map((a) => a.days || 0));
  const avgOf = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
  const avgDaysAll = avgOf(kits.map((a) => a.days).filter((d) => typeof d === 'number'));
  const nonWinKits = kits.length - statWinnerKits.length;
  for (const g of gear) {
    g.winPct = pctOf(g.winKits, statWinnerKits.length);
    g.restPct = pctOf(g.count - g.winKits, nonWinKits);
  }
  // Seasons where a gear type was packed most, among seasons with at least three complete kits.
  const seasonShare = (g) => seasons.map((s) => {
    const sk = kits.filter((a) => a.season === s);
    const n = sk.filter((a) => a.items.some((it) => it.gear === g)).length;
    return { s, n, of: sk.length };
  }).filter((x) => x.of >= 3 && x.n > 0).sort((a, b) => b.n / b.of - a.n / a.of || b.n - a.n || a.s.order - b.s.order);
  const gearLink = (g) => `<a href="${u(g.url)}">${esc(g.name.split(' /')[0].toLowerCase())}</a>`;
  const winnersByDays = winners.filter((w) => typeof w.days === 'number').sort((a, b) => b.days - a.days);

  // ---------- components ----------
  const placeText = (a) => a.placement === 1 ? 'Winner' : a.placement ? `${ordinal(a.placement)} place` : (a.season.status === 'airing' ? 'In progress' : 'Placement unknown');
  const daysText = (a) => typeof a.days === 'number' ? plural(a.days, 'day') : '—';
  const avatar = (p, cls = '') => `<span class="avatar ${cls}" style="--h:${hue(p.slug)}" aria-hidden="true">${esc(initials(p.name))}</span>`;
  const chip = (g) => g ? `<a class="chip c-${g.cat.slug}" href="${u(g.url)}">${esc(g.name)}</a>` : '';
  const catChip = (c) => `<span class="chip c-${c.slug} chip-static">${esc(c.name)}</span>`;
  const bar = (days, max, label = '') => typeof days === 'number'
    ? `<span class="bar" title="${esc(label || plural(days, 'day'))}"><span style="width:${Math.max(2, Math.round((100 * days) / max))}%"></span></span>` : '';
  // The product to show for one item: one a source says this survivalist used, else a
  // brand-specific match for the raw text, else the gear type's primary pick.
  const productFor = (g, raw, app) => {
    if (!g) return null;
    const used = app && g.products.find((p) => p.used_by.some((x) => x.slug === app.person.slug && (!x.season || x.season === app.season.slug)));
    return used || g.products.find((p) => p.re && p.re.test(raw)) || g.pick;
  };
  // The used_by entry linking a product to this appearance. confidence "confirmed" means a brand or
  // the survivalist says so; "reported" means fan gear lists only.
  const usedBy = (pr, app) => (pr && app && pr.used_by.find((x) => x.slug === app.person.slug && (!x.season || x.season === app.season.slug))) || null;
  // `lead` marks the one image at the top of a page: loaded eagerly at high priority. All others are lazy.
  const productImg = (pr, cls = 'pimg', lead = false) => pr && pr.image
    ? `<img class="${cls}" src="${u('/assets/' + pr.image)}" alt="${esc(pr.title)}" width="${pr.image_w || 400}" height="${pr.image_h || 400}" ${lead ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" decoding="async"'}>`
    : `<span class="${cls} noimg" aria-hidden="true"></span>`;
  const searchQuery = (g, raw) => g ? g.query : String(raw || '').replace(/\([^)]*\)/g, '').replace(/^\s*[\d.,]+\s*(x|lbs?\.?|pounds?|oz\.?|ft\.?|feet|yards?|m)?\s*(of)?\s*/i, '').trim();
  const amazonBtn = (g, raw, small = false, app = null) => {
    const pr = productFor(g, raw, app);
    const href = pr ? pr.url : (searchQuery(g, raw) ? amazonSearch(searchQuery(g, raw)) : null);
    if (!href) return '';
    const label = small ? 'Amazon' : pr ? 'View on Amazon' : 'Shop on Amazon';
    return `<a class="btn-amz${small ? ' sm' : ''}" href="${esc(href)}" ${AFF}>${esc(label)}<span aria-hidden="true">↗</span></a>`;
  };
  const pickCard = (pr, g, label, lead = false) => `
    <article class="pick">
      <a class="pick-media" href="${esc(pr.url)}" ${AFF} tabindex="-1">${productImg(pr, 'pimg', lead)}</a>
      <div class="pick-body">
        <span class="pick-label">${esc(label)}</span>
        <h3><a href="${esc(pr.url)}" ${AFF}>${esc(pr.title)}</a></h3>
        ${pr.why ? `<p>${esc(pr.why)}</p>` : ''}
        ${['confirmed', 'reported'].map((conf) => {
          const who = pr.used_by.filter((x) => (x.confidence || 'reported') === conf).map((x) => { const p = people.get(x.slug); return p ? `<a href="${u(p.url)}">${esc(p.name)}</a>` : esc(x.slug); });
          return who.length ? `<p class="pick-used">${conf === 'confirmed' ? 'Used on the show by' : 'Reportedly used by'} ${listify([...new Set(who)])}</p>` : '';
        }).join('')}
        <a class="btn-amz" href="${esc(pr.url)}" ${AFF}>View on Amazon<span aria-hidden="true">↗</span></a>
      </div>
    </article>`;
  // The affiliate disclosure goes near the top of every page with Amazon links (see page()), with
  // the date of the oldest check among the product listings that page links to.
  const checkedOn = Object.fromEntries(allProducts.filter((p) => p.asin && p.checked && p.checked.date).map((p) => [p.asin, p.checked.date]));
  const disclosureFor = (body) => {
    if (!body.includes('rel="sponsored')) return '';
    const dates = [...new Set([...body.matchAll(/amazon\.com\/dp\/([A-Z0-9]{10})/g)].map((m) => checkedOn[m[1]]).filter(Boolean))].sort();
    return `<p class="disclosure">Links to Amazon are affiliate links: we may earn a commission at no extra cost to you.${dates.length ? ` Product links last checked ${fmtDate(dates[0])}.` : ''} <a href="${u('/about/#disclosure')}">More</a></p>`;
  };
  const firstOf = (name) => name.split(' ')[0];
  const gearWord = (g) => g.name.split(' /')[0].toLowerCase();

  function kitList(app, { compact = false } = {}) {
    if (!app.items.length) return app.season.allowed_items && app.season.allowed_items.length
      ? `<p class="muted">${esc(app.season.broadcaster || 'HISTORY')} hasn't published ${esc(app.name)}'s 10 items, and we haven't found a reliable source that lists them. They were chosen from <a href="${u(app.season.url)}#approved">this season's approved list</a>.</p>`
      : `<p class="muted">The item list for ${esc(app.name)} hasn't been confirmed yet.</p>`;
    if (compact) {
      return `${app.partial ? `<p class="kit-partial">${app.items.length} of 10 items known</p>` : ''}<ol class="kit-mini">${app.items.map((it) => `<li><span class="n">${pad2(it.n)}</span><span class="t">${esc(it.raw)}</span>${it.gear ? `<a class="dot c-${it.gear.cat.slug}" href="${u(it.gear.url)}" title="${esc(it.gear.name)} on Alone" aria-label="${esc(it.gear.name)}"></a>` : ''}</li>`).join('')}</ol>`;
    }
    return `<ol class="kit">${app.items.map((it) => `
      <li class="kit-item">
        <span class="kit-n">${pad2(it.n)}</span>
        <div class="kit-body">
          <span class="kit-raw">${esc(it.raw)}</span>
          ${it.gear ? `<span class="kit-meta">${chip(it.gear)}<span class="muted">${it.gear.pct}% of all kits</span></span>` : ''}
        </div>
        ${(() => {
          const pr = productFor(it.gear, it.raw, app);
          if (!pr) return `<div class="kit-buy">${amazonBtn(it.gear, it.raw)}</div>`;
          const used = usedBy(pr, app);
          const first = esc(firstOf(app.name));
          const label = used ? (used.confidence === 'confirmed' ? `What ${first} used` : `Reportedly ${first}'s`)
            : pr.re ? 'Same brand as listed' : `Our ${esc(gearWord(it.gear))} pick`;
          return `<div class="kit-buy">
          <span class="kit-thumb">${productImg(pr)}</span>
          <span class="kit-pick"><small${used ? ' class="used"' : ''}${used && used.source ? ` title="Source: ${esc(used.source)}"` : ''}>${label}</small><span class="kit-title">${esc(pr.title)}</span></span>
          ${amazonBtn(it.gear, it.raw, false, app)}
        </div>`;
        })()}
      </li>`).join('')}
    </ol>`;
  }

  // A short summary above a full kit, written from the data: how the survivalist did, how their
  // choices compare with everyone else's, and what the products shown under each item are.
  const topTen = new Set(gearRanked.slice(0, 10));
  function kitSummary(a) {
    if (!a.items.length) return '';
    const first = firstOf(a.name);
    const out = [];
    const days = typeof a.days === 'number' ? ` after ${plural(a.days, 'day')}` : '';
    if (a.placement === 1) out.push(`${first} won ${a.season.full}${days}.`);
    else if (a.placement) out.push(`${first} finished ${ordinal(a.placement)} on ${a.season.full}${days}.`);
    else if (a.season.status === 'airing') out.push(`${first} is on ${a.season.full}, which is still airing.`);
    const gs = [...new Set(a.items.map((it) => it.gear).filter(Boolean))];
    const common = a.partial ? 0 : gs.filter((g) => topTen.has(g)).length;
    if (common) out.push(`${common === gs.length && common === a.items.length ? `All ${common}` : `${common} of the ${a.items.length}`} items on the list ${common === 1 ? 'is' : 'are'} among the ten most-packed on the show.`);
    const rare = gs.slice().sort((x, y) => x.pct - y.pct)[0];
    if (rare && rare.pct <= 20 && !a.partial) out.push(`The rarest choice was the ${gearWord(rare)}, packed in ${rare.pct}% of kits.`);
    const prs = a.items.map((it) => productFor(it.gear, it.raw, a)).filter(Boolean);
    const used = prs.filter((pr) => usedBy(pr, a)).length;
    out.push(used
      ? `${plural(used, 'product')} below ${used === 1 ? 'is one' : 'are ones'} sources tie to ${first}. The rest are our picks for that type of item, not necessarily what ${first} carried.`
      : `Unless marked otherwise, each product below is our pick for that type of item, not necessarily the one ${first} carried.`);
    return `<p class="kit-summary">${esc(out.join(' '))}</p>`;
  }

  const seasonCard = (s) => {
    const w = s.contestants.filter((c) => c.placement === 1);
    return `<a class="card season-card" href="${u(s.url)}">
      <span class="eyebrow">${esc(s.kind === 'spinoff' ? s.series : s.kind === 'international' ? `${s.series} S${s.season}` : `Season ${s.season}`)}${s.year ? ` · ${s.year}` : ''}</span>
      <strong class="season-loc">${esc(s.loc || 'Location TBA')}</strong>
      <span class="muted">${esc(s.country || '')}</span>
      ${s.subtitle ? `<span class="season-sub">${esc(s.subtitle)}</span>` : ''}
      <span class="season-win">${s.status === 'airing' ? 'Now airing' : w.length ? `Winner: ${esc(w.map((c) => c.name).join(' & '))}${s.winner_days ? ` · ${s.winner_days} days` : ''}` : ''}</span>
    </a>`;
  };

  const personCell = (p, sub = '') => `<a class="person" href="${u(p.url)}">${avatar(p)}<span><strong>${esc(p.name)}</strong>${sub ? `<small>${sub}</small>` : ''}</span></a>`;

  // ---------- layout ----------
  // Google Analytics 4 (site.config.json ga4_id). The tag only runs on the live domain, so local
  // previews and test renders aren't counted.
  const GA4 = (config.ga4_id || '').trim();
  const GA_ON = /^G-[A-Z0-9]+$/.test(GA4);
  if (!GA4) warnings.push('site.config.json: ga4_id is empty, so visits are not counted');
  else if (!GA_ON) warnings.push(`site.config.json: ga4_id "${GA4}" is not a GA4 measurement ID (G-XXXXXXXXXX), so visits are not counted`);
  const gaTag = GA_ON ? `<script>
if (location.hostname === ${JSON.stringify(new URL(SITE_URL).hostname)}) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { dataLayer.push(arguments); };
  gtag('js', new Date());
  gtag('config', '${GA4}');
  var ga = document.createElement('script');
  ga.async = true;
  ga.src = 'https://www.googletagmanager.com/gtag/js?id=${GA4}';
  document.head.appendChild(ga);
}
</script>
` : '';
  // Default share image and logo, rendered from scripts/og/ by scripts/render-og.sh.
  const OG_IMAGE = { path: '/assets/og-default.jpg', w: 1200, h: 630, alt: `${SITE}: ${config.tagline}` };
  const ORG_ID = abs('/#organization');
  // Share cards for survivalist and season pages, written to reports/share-cards.json for
  // scripts/render-share-cards.js. `label` shortens a kit item for the card.
  const shareCards = [];
  const cardLabel = (it) => {
    const head = it.raw.split(/:\s| [–-] /)[0].trim();
    return head.length > 30 && it.gear ? it.gear.name.split(' /')[0] : clip(head, 30);
  };
  // ItemList structured data for list pages: entries are { name, path }.
  const itemList = (name, entries) => ({
    '@context': 'https://schema.org', '@type': 'ItemList', name, numberOfItems: entries.length,
    itemListElement: entries.map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: e.name, url: abs(e.path) })),
  });
  const cssFile = fs.readFileSync(path.join(ROOT, 'src/assets/style.css'));
  const jsFile = fs.readFileSync(path.join(ROOT, 'src/assets/app.js'));
  const ver = crypto.createHash('md5').update(cssFile).update(jsFile).digest('hex').slice(0, 8);

  function crumbsHtml(crumbs) {
    if (!crumbs) return { html: '', ld: null };
    const all = [{ name: 'Home', path: '/' }, ...crumbs];
    return {
      html: `<nav class="crumbs" aria-label="Breadcrumb"><ol>${all.map((c, i) => i === all.length - 1 ? `<li aria-current="page">${esc(c.name)}</li>` : `<li><a href="${u(c.path)}">${esc(c.name)}</a></li>`).join('')}</ol></nav>`,
      ld: { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: all.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: abs(c.path) })) },
    };
  }

  function page({ path: p, title, fullTitle = null, description, body, crumbs, jsonld = [], noindex = false, bodyClass = '', card = null }) {
    // A page with a rendered share card (src/assets/og/<key>.jpg) uses it; others use the default image.
    const og = card && fs.existsSync(path.join(ROOT, 'src/assets/og', `${card.key}.jpg`))
      ? { path: `/assets/og/${card.key}.jpg`, w: 1200, h: 630, alt: card.alt } : OG_IMAGE;
    if (card) shareCards.push(card);
    let full = fullTitle || (title === SITE ? SITE : `${title} | ${SITE}`);
    if (!fullTitle && full.length > 60) full = title;
    if (!fullTitle && full.length > 60) warnings.push(`title over 60 chars (${full.length}): ${full}`);
    description = String(description).replace(/\s+/g, ' ').trim();
    if (!noindex && (description.length < DESC_MIN || description.length > DESC_MAX)) warnings.push(`description is ${description.length} chars (want ${DESC_MIN}-${DESC_MAX}): ${p}`);
    if (/…|\.\.\.$/.test(description)) warnings.push(`description is cut off: ${p}`);
    const cr = crumbsHtml(crumbs);
    const ld = [...jsonld, cr.ld].filter(Boolean);
    // A page can place the disclosure itself with <!--disclosure-->; otherwise it goes under the breadcrumbs.
    const disc = disclosureFor(body);
    const placed = body.includes('<!--disclosure-->');
    body = body.replace('<!--disclosure-->', disc);
    const top = cr.html + (placed ? '' : disc);
    const nav = [['/seasons/', 'Seasons'], ['/survivalists/', 'Survivalists'], ['/gear/', 'Gear'], ['/winners/', 'Winners'], ['/shop/', 'Shop']];
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${gaTag}<title>${esc(full)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(abs(p))}">
${noindex ? '<meta name="robots" content="noindex">\n' : ''}<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(abs(p))}">
<meta property="og:image" content="${esc(abs(og.path))}">
<meta property="og:image:width" content="${og.w}">
<meta property="og:image:height" content="${og.h}">
<meta property="og:image:alt" content="${esc(og.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(abs(og.path))}">
<meta name="theme-color" content="#14211b">
<link rel="icon" href="${u('/assets/favicon.svg')}" type="image/svg+xml">
${['barlow-condensed-700-latin', 'barlow-condensed-800-latin', 'barlow-400-latin'].map((f) => `<link rel="preload" href="${u(`/assets/fonts/${f}.woff2`)}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<link rel="stylesheet" href="${u('/assets/style.css')}?v=${ver}">
${ld.map((x) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body class="${bodyClass}" data-base="${esc(BASE)}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-row">
    <a class="brand" href="${u('/')}"><img src="${u('/assets/favicon.svg')}" alt="" width="30" height="30"><span>${esc(SITE)}</span></a>
    <nav class="main-nav" aria-label="Main">${nav.map(([href, label]) => `<a href="${u(href)}"${p.startsWith(href) ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <form class="header-search" action="${u('/search/')}" method="get" role="search">
      <label class="sr" for="q-top">Search</label>
      <input id="q-top" name="q" type="search" placeholder="Search survivalists or gear" autocomplete="off">
    </form>
  </div>
</header>
<main id="main">
${top ? `<div class="wrap">${top}</div>` : ''}
${body}
</main>
<footer class="site-footer">
  <div class="wrap footer-grid">
    <div>
      <a class="brand" href="${u('/')}"><img src="${u('/assets/favicon.svg')}" alt="" width="26" height="26"><span>${esc(SITE)}</span></a>
      <p>${esc(config.tagline)}</p>
    </div>
    <nav aria-label="Footer">
      <a href="${u('/seasons/')}">Season guides</a>
      <a href="${u('/survivalists/')}">Survivalist profiles</a>
      <a href="${u('/gear/')}">Gear rankings</a>
      <a href="${u('/winners/')}">Winners' kits</a>
      <a href="${u('/about/')}">About &amp; disclosure</a>
      ${config.contact_email ? `<a href="${u('/contact/')}">Contact</a>` : ''}
      ${GA_ON ? `<a href="${u('/about/#privacy')}">Privacy</a>` : ''}
    </nav>
    <div class="fine">
      <p id="disclosure-short">As an Amazon Associate we earn from qualifying purchases.</p>
      <p>An independent fan site. Not affiliated with, endorsed or sponsored by HISTORY, A&amp;E Networks${HAS_AU ? ', SBS, ITV Studios Australia' : ''} or the producers of <em>Alone</em>.</p>
      <p>© ${YEAR} ${esc(SITE)}</p>
    </div>
  </div>
</footer>
<script src="${u('/assets/app.js')}?v=${ver}" defer></script>
</body>
</html>
`;
    pages.push({ path: p, html, noindex });
  }

  // ---------- home ----------
  {
    const topGear = gearRanked.slice(0, 8);
    const recentWinners = winnerKits.filter((w) => w.season.kind === 'main').slice(-3).reverse();
    const latest = mainSeasons[mainSeasons.length - 1];
    page({
      path: '/',
      title: SITE,
      fullTitle: "Alone Gear List: Every Survivalist's 10 Items, Winners' Kits & Stats",
      description: fitDesc(`The 10 items every Alone survivalist packed, season by season: ${people.size} profiles, ${seasons.length} season guides, every winner's kit and the most-packed gear.`),
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'Organization', '@id': ORG_ID, name: SITE, url: abs('/'), logo: { '@type': 'ImageObject', url: abs('/assets/logo-512.png'), width: 512, height: 512 }, ...(config.contact_email ? { email: config.contact_email } : {}) },
        { '@context': 'https://schema.org', '@type': 'WebSite', '@id': abs('/#website'), name: SITE, url: abs('/'), description: config.tagline, inLanguage: 'en-US', publisher: { '@id': ORG_ID } },
      ],
      bodyClass: 'home',
      body: `
<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <p class="eyebrow light">The unofficial field guide to HISTORY's <em>Alone</em>${HAS_AU ? ' and <em>Alone Australia</em>' : ''}</p>
      <h1><small class="h1-site">Alone Gear List: </small>Ten Items, Every Survivalist, <span>Every Season</span></h1>
      <p class="lede">${esc(config.tagline)} See what each contestant chose, how long it lasted them, and where to get the same gear.</p>
      <form class="hero-search" action="${u('/search/')}" method="get" role="search">
        <label class="sr" for="q-hero">Search survivalists or gear</label>
        <input id="q-hero" name="q" type="search" placeholder="Try “Roland Welker” or “gill net”" autocomplete="off">
        <button type="submit">Search</button>
      </form>
    </div>
    <dl class="tally">
      <div><dt>Seasons</dt><dd>${seasons.length}</dd></div>
      <div><dt>Survivalists</dt><dd>${people.size}</dd></div>
      <div><dt>Kits logged</dt><dd>${kits.length}</dd></div>
      <div><dt>Items tracked</dt><dd>${kits.reduce((n, a) => n + a.items.length, 0).toLocaleString('en-US')}</dd></div>
    </dl>
  </div>
</section>

<section class="wrap section">
  <div class="section-head">
    <h2>Most-packed gear</h2>
    <a class="more" href="${u('/gear/')}">Full gear rankings →</a>
  </div>
  <!--disclosure-->
  <div class="gear-grid">
    ${topGear.map((g, i) => `
    <article class="card gear-card">
      ${g.pick ? `<a class="gear-media" href="${u(g.url)}" tabindex="-1">${productImg(g.pick)}</a>` : ''}
      <span class="rank">#${i + 1}</span>
      <h3><a href="${u(g.url)}">${esc(g.name)}</a></h3>
      <p class="pct"><strong>${g.pct}%</strong> of kits · ${plural(g.winKits, 'winning kit')}</p>
      ${bar(g.count, gearRanked[0].count, `${g.count} of ${kits.length} kits`)}
      ${g.pick ? `<p class="small pick-line">Our pick: <a href="${esc(g.pick.url)}" ${AFF}>${esc(g.pick.title)}</a></p>` : `<p class="muted small">${esc(clip(g.blurb, 110))}</p>`}
      ${amazonBtn(g)}
    </article>`).join('')}
  </div>
</section>

<section class="band">
  <div class="wrap section">
    <div class="section-head">
      <h2>Season guides</h2>
      <a class="more" href="${u('/seasons/')}">All seasons →</a>
    </div>
    <div class="season-grid">${seasons.slice().sort((a, b) => b.when.localeCompare(a.when) || b.order - a.order).map(seasonCard).join('')}</div>
  </div>
</section>

${recentWinners.length ? `
<section class="wrap section">
  <div class="section-head">
    <h2>Winners' kits</h2>
    <a class="more" href="${u('/winners/')}">Every winner's 10 items →</a>
  </div>
  <div class="winner-grid">
    ${recentWinners.map((w) => `
    <article class="card winner-card">
      ${personCell(w.person, `${esc(w.season.full)} · ${daysText(w)}`)}
      ${kitList(w, { compact: true })}
      <a class="more" href="${u(w.person.url)}">Shop ${esc(w.name.split(' ')[0])}'s kit →</a>
    </article>`).join('')}
  </div>
</section>` : ''}

<section class="wrap section">
  ${(() => {
    const top = gearRanked.slice(0, 5);
    const more = gearRanked.filter((g) => g.count >= 5 && g.winPct - g.pct >= 5).sort((a, b) => (b.winPct - b.pct) - (a.winPct - a.pct)).slice(0, 3);
    const less = gearRanked.filter((g) => g.count >= 5 && g.pct - g.winPct >= 5).sort((a, b) => (b.pct - b.winPct) - (a.pct - a.winPct)).slice(0, 3);
    const lw = winnersByDays[0];
    return takeaways('Alone gear at a glance', [
      ['How many items do Alone contestants get?', `Each survivalist picks 10 items from the show's approved gear list, on top of a clothing allowance and a safety kit. This site has ${kits.length} complete kits on record from ${seasons.length} seasons.`],
      ['What are the most-packed items on Alone?', `${listify(top.map((g) => `${gearLink(g)} (${g.pct}% of kits)`))}. See the <a href="${u('/gear/')}">full rankings</a>.`],
      ["How do winners' kits differ?", [
        more.length ? `Compared with all kits, winners more often packed ${listify(more.map((g) => `${gearLink(g)} (${g.winPct}% of winning kits against ${g.pct}% of all kits)`))}.` : '',
        less.length ? `They less often packed ${listify(less.map((g) => `${gearLink(g)} (${g.winPct}% against ${g.pct}%)`))}.` : '',
        `That is a count of ${statWinnerKits.length} winning kits, so it shows what winners chose, not what made them win.`,
      ].filter(Boolean).join(' ')],
      lw ? ['Who lasted longest?', `<a href="${u(lw.person.url)}">${esc(lw.name)}</a> won ${esc(lw.season.full)} after ${lw.days} days, the longest winning run in our records.`] : null,
    ]);
  })()}
</section>

${latest ? `
<section class="wrap section">
  <div class="callout">
    <div>
      <p class="eyebrow">Latest season</p>
      <h2>${esc(latest.full)}${latest.loc ? `: ${esc(latest.loc)}` : ''}</h2>
      <p>${esc(latest.summary || '')}</p>
    </div>
    <a class="btn" href="${u(latest.url)}">Open the season guide</a>
  </div>
</section>` : ''}
`,
    });
  }

  // ---------- seasons ----------
  page({
    path: '/seasons/',
    title: 'Alone Season Guides: Every Season & Location',
    description: fitDesc(`Guides to all ${seasons.length} seasons of Alone, spin-offs included: filming locations, winners, days lasted, final standings and each survivalist's 10 items.`),
    crumbs: [{ name: 'Seasons', path: '/seasons/' }],
    jsonld: [itemList('Alone seasons', seasons.map((s) => ({ name: s.full, path: s.url })))],
    body: `
<section class="wrap section">
  <h1>Season guides</h1>
  <p class="lede">Where each season was filmed, who won, how long they lasted and what everyone packed.</p>
  <div class="table-wrap">
  <table class="data">
    <thead><tr><th>Season</th><th>Year</th><th>Location</th><th>Winner</th><th class="num">Days</th><th class="num">Cast</th></tr></thead>
    <tbody>
    ${seasons.map((s) => `<tr>
      <td><a href="${u(s.url)}"><strong>${esc(s.name)}</strong></a></td>
      <td>${esc(s.year ?? '')}</td>
      <td>${esc([s.loc, s.country].filter(Boolean).join(', '))}</td>
      <td>${s.status === 'airing' ? '<em>Airing</em>' : esc(s.winner || '—')}</td>
      <td class="num">${esc(s.winner_days ?? '—')}</td>
      <td class="num">${s.contestants.length}</td>
    </tr>`).join('')}
    </tbody>
  </table>
  </div>
</section>
<section class="wrap section">
  <h2>Main series</h2>
  <div class="season-grid">${mainSeasons.map(seasonCard).join('')}</div>
  ${intlSeries.map((name) => `<h2>${esc(name)}</h2><div class="season-grid">${seasons.filter((s) => s.series === name).map(seasonCard).join('')}</div>`).join('')}
  ${spinoffs.length ? `<h2>Spin-offs</h2><div class="season-grid">${spinoffs.map(seasonCard).join('')}</div>` : ''}
</section>`,
  });

  seasons.forEach((s, i) => {
    const prev = seasons[i - 1], next = seasons[i + 1];
    const max = Math.max(1, ...s.contestants.map((c) => c.days || 0));
    const apps = allApps.filter((a) => a.season === s);
    const shownKits = uniqueKits(apps.filter((a) => a.items.length));
    const seasonKits = shownKits.filter(statKit);
    const seasonGear = new Map();
    seasonKits.forEach((a) => new Set(a.items.map((it) => it.gear).filter(Boolean)).forEach((g) => seasonGear.set(g, (seasonGear.get(g) || 0) + 1)));
    const seasonTop = [...seasonGear.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const withKits = seasonKits.length;
    const facts = [
      ['Premiered', fmtDate(s.premiere_date) || s.year],
      ['Location', [s.location, s.country].filter(Boolean).join(', ')],
      ['Survivalists', s.contestant_count || s.contestants.length],
      ['Winner', s.status === 'airing' ? 'Still airing' : s.winner ? `${s.winner}${s.winner_days ? ` (${s.winner_days} days)` : ''}` : null],
      ['Prize', s.prize],
      ['Episodes', s.episodes],
    ].filter(([, v]) => v !== null && v !== undefined && v !== '');
    page({
      path: s.url,
      title: [`${s.full}: ${s.loc} Cast & Gear`, `${s.full}: ${s.loc}`].find((t) => s.loc && t.length <= 60) || `${s.full} Cast & Gear`,
      description: (() => {
        const place = [s.loc, s.country].filter(Boolean).join(', ');
        const head = `${s.full}${s.year ? ` (${s.year})` : ''}${place ? `, filmed in ${place}` : ''}`;
        const won = s.status === 'airing' ? 'The season is still airing.' : s.winner ? `${s.winner} won${s.winner_days ? ` after ${s.winner_days} days` : ''}.` : '';
        const topG = seasonTop[0] ? `The most-packed item was the ${gearWord(seasonTop[0][0])}.` : '';
        return fitDesc([
          `${head}: all ${s.contestants.length} survivalists, final standings, days lasted and the 10 items each one packed.`,
          `${head}: the ${s.contestants.length} survivalists, final standings and the 10 items each one packed.`,
          `${head}: cast, final standings, days lasted and gear.`,
          `${s.full}: cast, final standings, days lasted and gear.`,
        ], [won, topG, 'See every kit and how each person did.']);
      })(),
      crumbs: [{ name: 'Seasons', path: '/seasons/' }, { name: s.name, path: s.url }],
      card: {
        key: `season-${s.slug}`, kind: 'season', ...(s.kind === 'international' ? { series: s.series } : {}), alt: `${s.full}${s.loc ? `: ${s.loc}` : ''}, cast and gear`,
        eyebrow: [s.kindLabel, s.year].filter(Boolean).join(' · '),
        title: s.full, sub: [s.loc, s.country].filter(Boolean).join(', '),
        winner: s.status === 'airing' ? 'Still airing' : s.winner ? `Winner: ${s.winner}${s.winner_days ? ` · ${s.winner_days} days` : ''}` : '',
        lines: withKits >= 3 ? seasonTop.slice(0, 6).map(([g, n]) => `${g.name.split(' /')[0]}|${n} of ${withKits}`) : [],
      },
      jsonld: [{
        '@context': 'https://schema.org', '@type': 'TVSeason', name: s.full, url: abs(s.url),
        ...(s.kind !== 'spinoff' ? { seasonNumber: s.season } : {}),
        ...(s.premiere_date ? { startDate: s.premiere_date } : {}),
        ...(s.episodes ? { numberOfEpisodes: s.episodes } : {}),
        partOfSeries: { '@type': 'TVSeries', name: s.series },
      }],
      body: `
<section class="wrap section page-head">
  <p class="eyebrow">${esc(s.kindLabel)}${s.year ? ` · ${s.year}` : ''}</p>
  <h1>${esc(s.full)}</h1>
  ${s.subtitle ? `<p class="sub">Branded <em>${esc(s.subtitle)}</em></p>` : ''}
  ${s.summary ? `<p class="lede">${esc(s.summary)}</p>` : ''}
  <dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
</section>

<section class="wrap section">
  ${(() => {
    const w = apps.filter((a) => a.placement === 1);
    const place = [s.location, s.country].filter(Boolean).join(', ');
    const last = apps.filter((a) => typeof a.days === 'number').sort((a, b) => a.days - b.days)[0];
    return takeaways(`${s.full} at a glance`, [
      [`Who won ${s.full}?`, s.status === 'airing' ? 'The season is still airing, so there is no winner yet.' : w.length ? `${listify(w.map((a) => `<a href="${u(a.person.url)}">${esc(a.name)}</a>`))} won${s.winner_days ? ` after ${s.winner_days} days` : ''}${s.prize ? `, taking the ${esc(s.prize)} prize` : ''}.` : ''],
      [`Where was ${s.full} filmed?`, place ? `${esc(place)}${s.premiere_date ? `. It premiered on ${fmtDate(s.premiere_date)}` : s.year ? `. It aired in ${s.year}` : ''}.` : ''],
      ['How long did people last?', w.length && s.winner_days && last && last.placement !== 1 ? `From ${plural(last.days, 'day')} (${esc(last.name)}) to ${s.winner_days} days for the winner, across ${plural(apps.length, 'survivalist')}.` : ''],
      [`What gear was packed most in ${s.full}?`, withKits >= 3 ? `${listify(seasonTop.slice(0, 5).map(([g, n]) => `${gearLink(g)} (${n} of ${withKits} kits)`))}.` : ''],
    ]);
  })()}
</section>

<section class="wrap section">
  <h2>Final standings</h2>
  ${s.contestants.length ? `<div class="table-wrap"><table class="data standings">
    <thead><tr><th class="num">Place</th><th>Survivalist</th><th>Days</th><th>How it ended</th></tr></thead>
    <tbody>${apps.map((a) => `<tr${a.placement === 1 ? ' class="win"' : ''}>
      <td class="num">${a.placement === 1 ? '<span class="badge">Winner</span>' : esc(a.placement ? ordinal(a.placement) : '—')}</td>
      <td>${personCell(a.person, esc([a.age ? `${a.age}` : '', a.hometown].filter(Boolean).join(' · ')))}</td>
      <td class="days-cell"><span>${esc(a.days ?? '—')}</span>${bar(a.days, max)}</td>
      <td>${esc(a.exit || '')}</td>
    </tr>`).join('')}</tbody>
  </table></div>` : '<p class="muted">The cast for this season hasn\'t been added yet.</p>'}
</section>

${s.allowed_items && s.allowed_items.length ? `
<section class="wrap section" id="approved">
  <h2>The approved item list</h2>
  <p>Each survivalist chose 10 items from this list of ${s.allowed_items.length}, on top of a set clothing allowance and a basic safety kit.${s.allowed_items_source ? ` Source: <a href="${esc(s.allowed_items_source)}" rel="nofollow noopener" target="_blank">${esc(new URL(s.allowed_items_source).hostname.replace(/^www\./, ''))}</a>.` : ''}</p>
  <ul class="allowed">${s.allowed_items.map((raw) => { const g = matchGear(raw); return `<li>${g && g.count ? `<a href="${u(g.url)}">${esc(raw)}</a>` : esc(raw)}</li>`; }).join('')}</ul>
</section>` : ''}

${shownKits.length ? `
<section class="wrap section">
  <div class="section-head"><h2>What everyone packed</h2><span class="muted">${plural(shownKits.length, 'kit')}${shownKits.length > withKits ? `, ${shownKits.length - withKits} partly known` : ''}</span></div>
  ${apps.some((a) => !a.items.length) ? `<p class="muted">Item lists for ${listify(apps.filter((a) => !a.items.length).map((a) => esc(a.name)))} weren't published.</p>` : ''}
  ${shownKits.length > withKits ? `<p class="muted">${esc(s.broadcaster || 'HISTORY')} didn't publish every survivalist's full list. Where only some items are known, the card says how many, and those kits aren't counted in the percentages on this site.</p>` : ''}
  <div class="kit-grid">
    ${shownKits.map((a) => `
    <article class="card kit-card">
      ${[a, ...kitMates(a)].map((x) => personCell(x.person, `${placeText(x)} · ${daysText(x)}`)).join('')}
      ${kitList(a, { compact: true })}
      <a class="more" href="${u(a.person.url)}">Shop ${esc(kitNames(a).map((n) => n.split(' ')[0]).join(' & '))}'s kit →</a>
    </article>`).join('')}
  </div>
</section>
` : ''}

${withKits ? `
<section class="wrap section">
  <h2>Most-packed items in ${esc(s.full)}</h2>
  <div class="table-wrap"><table class="data">
    <thead><tr><th>Item</th><th>Packed by</th><th></th></tr></thead>
    <tbody>${seasonTop.map(([g, n]) => `<tr>
      <td><a href="${u(g.url)}"><strong>${esc(g.name)}</strong></a></td>
      <td class="days-cell"><span>${n} of ${withKits}</span>${bar(n, withKits)}</td>
      <td class="right">${amazonBtn(g, '', true)}</td>
    </tr>`).join('')}</tbody>
  </table></div>
</section>` : ''}

<nav class="wrap pager" aria-label="Seasons">
  ${prev ? `<a href="${u(prev.url)}">← ${esc(prev.name)}</a>` : '<span></span>'}
  ${next ? `<a href="${u(next.url)}">${esc(next.name)} →</a>` : '<span></span>'}
</nav>`,
    });
  });

  // ---------- survivalists ----------
  page({
    path: '/survivalists/',
    title: 'Alone Survivalists: Every Contestant Profile',
    description: fitDesc(`Profiles of all ${people.size} Alone survivalists, from every season: hometowns, placements, days lasted and the 10 items each one chose to bring.`),
    crumbs: [{ name: 'Survivalists', path: '/survivalists/' }],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Alone survivalists', url: abs('/survivalists/'), description: `Profiles of all ${people.size} Alone survivalists and the 10 items each one brought.`, isPartOf: { '@id': abs('/#website') } }],
    body: `
<section class="wrap section">
  <h1>Survivalists</h1>
  <p class="lede">Every contestant from every season. Filter by name, hometown or season, then open a profile to see their full kit.</p>
  <div class="filters" data-filter-for="people">
    <label class="sr" for="f-people">Filter survivalists</label>
    <input id="f-people" type="search" placeholder="Filter by name or hometown" data-filter-text>
    <label class="sr" for="f-season">Season</label>
    <select id="f-season" data-filter-select="season">
      <option value="">All seasons</option>
      ${seasons.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')}
    </select>
    <label class="check"><input type="checkbox" data-filter-check="winner"> Winners only</label>
    <span class="muted" data-filter-count></span>
  </div>
  <div class="table-wrap"><table class="data" id="people" data-sortable>
    <thead><tr><th data-sort="text">Survivalist</th><th data-sort="text">Season</th><th data-sort="num" class="num">Best finish</th><th data-sort="num" class="num">Most days</th><th data-sort="text">Hometown</th></tr></thead>
    <tbody>${peopleList.map((p) => `<tr data-search="${esc([p.name, p.latest.hometown, p.latest.occupation].filter(Boolean).join(' ').toLowerCase())}" data-season="${esc(p.apps.map((a) => a.season.slug).join(' '))}" data-winner="${p.wins.length ? 1 : 0}">
      <td data-v="${esc(p.name)}">${personCell(p)}</td>
      <td data-v="${p.first.season.order}">${p.apps.map((a) => `<a class="tag" href="${u(a.season.url)}">${esc(a.season.short)}</a>`).join(' ')}</td>
      <td class="num" data-v="${p.best.placement ?? 99}">${p.best.placement === 1 ? '<span class="badge">Winner</span>' : esc(p.best.placement ? ordinal(p.best.placement) : '—')}</td>
      <td class="num" data-v="${p.maxDays}">${p.maxDays || '—'}</td>
      <td>${esc(p.latest.hometown || '')}</td>
    </tr>`).join('')}</tbody>
  </table></div>
</section>`,
  });

  for (const p of people.values()) {
    const L = p.latest;
    const appsDesc = p.apps.slice().reverse();
    const firstName = p.name.split(' ')[0];
    const topNames = [...new Set(L.items.map((it) => it.gear ? it.gear.name.split(' /')[0].toLowerCase() : null).filter(Boolean))].slice(0, 4);
    const summaryBits = p.apps.map((a) => `${a.season.full} (${placeText(a).toLowerCase()}, ${daysText(a)})`);
    page({
      path: p.url,
      title: `${p.name}'s 10 Items on Alone`,
      description: (() => {
        const res = `${firstName} ${L.placement === 1 ? 'won' : L.placement ? `finished ${ordinal(L.placement)}` : 'took part'}${typeof L.days === 'number' ? ` after ${plural(L.days, 'day')}` : ''}.`;
        const lists = [4, 3, 2].filter((k) => topNames.length >= k).map((k) => `${p.name}'s ${L.season.full} kit: ${topNames.slice(0, k).join(', ')} and more.`);
        return L.items.length
          ? fitDesc([...lists, `${p.name}'s items on ${L.season.full}.`], [res, `See all ${L.items.length} items.`, 'Each one has a matching product pick.', `Filmed in ${[L.season.loc, L.season.country].filter(Boolean).join(', ')}.`])
          : fitDesc([`${p.name} on ${L.season.full}: profile, placement and days lasted.`, `${p.name} on ${L.season.full}: profile, final placement and the number of days lasted.`], [res, `Filmed in ${[L.season.loc, L.season.country].filter(Boolean).join(', ')}.`, 'The 10 items were not published for this survivalist.', `See who else was on ${L.season.name}.`]);
      })(),
      crumbs: [{ name: 'Survivalists', path: '/survivalists/' }, { name: p.name, path: p.url }],
      card: (() => {
        // The card shows the latest appearance with a published kit (else the latest appearance).
        const K = [...p.apps].reverse().find((a) => a.items.length) || L;
        return {
          key: `survivalist-${p.slug}`, kind: 'survivalist', alt: `${p.name}'s ${K.items.length ? `${K.items.length} items` : 'profile'} on ${K.season.full}`,
          eyebrow: p.apps.map((a) => a.season.full).join(' · '), title: p.name,
          badge: `${p.apps.length > 1 ? `${K.season.short}: ` : ''}${placeText(K)}${typeof K.days === 'number' ? ` · ${plural(K.days, 'day')}` : ''}`, win: K.placement === 1,
          lines: K.items.map(cardLabel),
          ...(K.partial ? { partial: true } : {}),
          ...(K.season.kind === 'international' ? { series: K.season.series } : {}),
        };
      })(),
      jsonld: [
        { '@context': 'https://schema.org', '@type': 'Person', name: p.name, url: abs(p.url), ...(L.hometown ? { homeLocation: { '@type': 'Place', name: L.hometown } } : {}) },
        ...p.apps.filter((a) => a.items.length).map((a) => {
          const seen = new Set();
          return {
            '@context': 'https://schema.org', '@type': 'ItemList', name: `${kitNames(a).join(' & ')}: items packed on ${a.season.full}`, numberOfItems: a.items.length,
            itemListElement: a.items.map((it) => {
              const url = it.gear && !seen.has(it.gear) ? (seen.add(it.gear), abs(it.gear.url)) : null;
              return { '@type': 'ListItem', position: it.n, name: it.raw, ...(url ? { url } : {}) };
            }),
          };
        }),
      ],
      body: `
<section class="wrap section page-head profile-head">
  ${avatar(p, 'xl')}
  <div>
    <p class="eyebrow">${p.apps.map((a) => esc(a.season.full)).join(' · ')}</p>
    <h1>${esc(p.name)}</h1>
    <p class="sub">${esc([L.age ? `Age ${L.age}${p.apps.length > 1 ? ` on ${L.season.short}` : ''}` : '', L.hometown, L.occupation].filter(Boolean).join(' · '))}</p>
    <ul class="badges">${p.apps.map((a) => `<li${a.placement === 1 ? ' class="win"' : ''}><a href="${u(a.season.url)}">${esc(a.season.short)}</a> ${esc(placeText(a))} · ${esc(daysText(a))}</li>`).join('')}</ul>
  </div>
</section>

${appsDesc.map((a) => {
  const partner = a.partner ? allApps.find((x) => x.season === a.season && x.name === a.partner) : null;
  const castmates = allApps.filter((x) => x.season === a.season && x !== a);
  return `
<section class="wrap section appearance">
  <div class="appearance-grid">
    <div>
      <h2>${p.apps.length > 1 ? `${esc(a.season.full)}: ` : ''}${a.items_shared_with_partner && a.partner
        ? `The ${a.items.length || 10} items ${esc(firstName)} &amp; ${esc(a.partner.split(' ')[0])} shared`
        : a.partial ? `${a.items.length} of the 10 items ${esc(firstName)} brought` : `The ${a.items.length || 10} items ${esc(firstName)} brought`}</h2>
      ${kitSummary(a)}
      ${a.partial ? `<p class="kit-partial">Only ${a.items.length} of ${esc(firstName)}'s 10 items have been published. We'll add the rest if a reliable source lists them.</p>` : ''}
      ${kitList(a)}
      ${a.items_source ? `<p class="source">Item list source: <a href="${esc(a.items_source)}" rel="nofollow noopener" target="_blank">${esc(new URL(a.items_source).hostname.replace(/^www\./, ''))}</a></p>` : ''}
    </div>
    <aside class="side">
      <div class="card">
        <h3>${esc(a.season.full)}</h3>
        <dl class="facts tight">
          <div><dt>Finish</dt><dd>${esc(placeText(a))}</dd></div>
          <div><dt>Days</dt><dd>${esc(a.days ?? '—')}</dd></div>
          ${a.exit && a.placement !== 1 ? `<div><dt>How it ended</dt><dd>${esc(a.exit)}</dd></div>` : ''}
          <div><dt>Location</dt><dd>${esc([a.season.loc, a.season.country].filter(Boolean).join(', '))}</dd></div>
          ${a.partner ? `<div><dt>Teamed with</dt><dd>${partner ? `<a href="${u(partner.person.url)}">${esc(a.partner)}</a>` : esc(a.partner)}</dd></div>` : ''}
        </dl>
        ${a.bio ? `<p>${esc(a.bio)}</p>` : ''}
        <a class="more" href="${u(a.season.url)}">${esc(a.season.name)} guide →</a>
      </div>
      ${castmates.length ? `<div class="card">
        <h3>Also on ${esc(a.season.name)}</h3>
        <ul class="mates">${castmates.map((x) => `<li><a href="${u(x.person.url)}">${esc(x.name)}</a><span class="muted">${esc(x.placement === 1 ? 'Winner' : x.placement ? ordinal(x.placement) : '')}</span></li>`).join('')}</ul>
      </div>` : ''}
    </aside>
  </div>
</section>`;
}).join('')}`,
    });
  }

  // ---------- gear ----------
  page({
    path: '/gear/',
    title: 'Alone Gear: Most-Packed Items Ranked',
    description: fitDesc(`Every item Alone survivalists have brought, ranked by how often it was packed across ${kits.length} kits, with winners' counts and average days lasted.`),
    crumbs: [{ name: 'Gear', path: '/gear/' }],
    jsonld: [itemList('Most-packed gear on Alone', gearRanked.map((g) => ({ name: g.name, path: g.url })))],
    body: `
<section class="wrap section">
  <h1>Alone gear rankings</h1>
  <p class="lede">Every survivalist chooses 10 items from the show's approved list. Here is how often each kind of item has been packed across ${plural(kits.length, 'kit')}, and how many winners took one.</p>
  <div class="filters" data-filter-for="gear-table">
    <label class="sr" for="f-gear">Filter gear</label>
    <input id="f-gear" type="search" placeholder="Filter items" data-filter-text>
    <div class="chips" role="group" aria-label="Category">
      <button type="button" class="chip on" data-filter-chip="">All</button>
      ${categories.filter((c) => c.gear.some((g) => g.count)).map((c) => `<button type="button" class="chip c-${c.slug}" data-filter-chip="${c.slug}" id="${c.slug}">${esc(c.name)}</button>`).join('')}
    </div>
  </div>
  <div class="table-wrap"><table class="data" id="gear-table" data-sortable>
    <thead><tr><th data-sort="num" class="num">#</th><th data-sort="text">Item</th><th data-sort="num">Kits</th><th data-sort="num" class="num">Winners</th><th data-sort="num" class="num">Avg days</th><th></th></tr></thead>
    <tbody>${gearRanked.map((g, i) => `<tr data-search="${esc((g.name + ' ' + g.cat.name).toLowerCase())}" data-chip="${g.cat.slug}">
      <td class="num" data-v="${i + 1}">${i + 1}</td>
      <td data-v="${esc(g.name)}"><div class="item-cell">${g.pick ? productImg(g.pick, 'pimg thumb') : '<span class="pimg thumb noimg" aria-hidden="true"></span>'}<span><a href="${u(g.url)}"><strong>${esc(g.name)}</strong></a><br><span class="chip-row">${catChip(g.cat)}</span></span></div></td>
      <td class="days-cell" data-v="${g.count}"><span>${g.pct}%</span>${bar(g.count, gearRanked[0].count, `${g.count} of ${kits.length} kits`)}</td>
      <td class="num" data-v="${g.winKits}">${g.winKits}</td>
      <td class="num" data-v="${g.avgDays ?? 0}">${g.avgDays ?? '—'}</td>
      <td class="right">${amazonBtn(g, '', true)}</td>
    </tr>`).join('')}</tbody>
  </table></div>
</section>`,
  });

  for (const g of gear) {
    const uses = g.uses.slice().sort((a, b) => (b.app.days ?? -1) - (a.app.days ?? -1));
    const related = g.cat.gear.filter((x) => x !== g && x.count).sort((a, b) => b.count - a.count).slice(0, 4);
    const thin = g.count === 0;
    page({
      path: g.url,
      title: `${g.name} on Alone: Who Packed It`,
      description: thin
        ? `${g.name} on Alone: why survivalists bring one and where to buy it.`
        : fitDesc([
          `${g.name} on Alone: packed in ${g.count} of ${kits.length} kits (${g.pct}%), including ${plural(g.winKits, 'winning kit')}.`,
          `${g.name} on Alone: packed in ${g.count} of ${kits.length} kits, including ${plural(g.winKits, 'winning kit')}.`,
        ], [g.avgDays ? `People who packed it lasted ${g.avgDays} days on average.` : '', 'See who brought it and how they did.', 'Product picks included.']),
      crumbs: [{ name: 'Gear', path: '/gear/' }, { name: g.name, path: g.url }],
      noindex: thin,
      body: `
<section class="wrap section page-head">
  <p class="eyebrow">${esc(g.cat.name)}</p>
  <h1>${esc(g.name)} on <em>Alone</em></h1>
  <p class="lede">${esc(g.blurb)}</p>
  <dl class="facts">
    <div><dt>Kits with one</dt><dd>${g.count} <small>of ${kits.length}</small></dd></div>
    <div><dt>Share of kits</dt><dd>${g.pct}%</dd></div>
    <div><dt>Winning kits with one</dt><dd>${g.winKits} <small>of ${statWinnerKits.length}</small></dd></div>
    <div><dt>Avg days lasted</dt><dd>${g.avgDays ?? '—'}</dd></div>
  </dl>
</section>

${thin ? '' : `
<section class="wrap section" id="numbers">
  <h2>${esc(g.name)} by the numbers</h2>
  ${(() => {
    const top = seasonShare(g).filter((x, i) => i === 0 || x.n / x.of >= 0.2).slice(0, 3);
    const out = [
      `${esc(g.name)} appears in ${g.count} of the ${kits.length} complete kits on record, or ${g.pct}%.`,
      statWinnerKits.length ? `${g.winKits} of ${statWinnerKits.length} winning kits included it (${g.winPct}%), against ${g.restPct}% of the kits that didn't win.` : '',
      g.avgDays !== null && avgDaysAll !== null ? `Survivalists who packed it lasted ${g.avgDays} days on average; the average across every kit is ${avgDaysAll}.` : '',
      top.length ? `It was packed most in ${listify(top.map((x) => `<a href="${u(x.s.url)}">${esc(x.s.full)}</a> (${esc([x.s.loc, x.s.country].filter(Boolean).join(', '))}; ${x.n} of ${x.of} kits)`))}.` : '',
    ].filter(Boolean);
    return `<p class="numbers">${out.join(' ')}</p><p class="muted small">These are counts from the show's published item lists. They show what people chose, not whether the item is why they lasted.</p>`;
  })()}
</section>`}

<section class="wrap section" id="buy">
  <div class="section-head"><h2>Where to buy</h2><a class="more" href="${esc(amazonSearch(g.query))}" ${AFF}>More ${esc(g.name.toLowerCase())} options on Amazon ↗</a></div>
  ${g.products.length ? `<div class="pick-grid">${[...g.picks, ...g.products.filter((p) => p.re)].map((pr, i) => pickCard(pr, g, pr.re ? 'Brand named on a kit list' : pr.role === 'used' ? 'Seen on the show' : pr.role === 'companion' ? 'Pair it with' : i === 0 ? 'Top pick' : 'Also good', i === 0)).join('')}</div>`
    : `<a class="btn-amz lg" href="${esc(amazonSearch(g.query))}" ${AFF}>See ${esc(g.name.toLowerCase())} options on Amazon<span aria-hidden="true">↗</span></a>`}
</section>

${uses.length ? `
<section class="wrap section">
  <h2>Who packed it</h2>
  <div class="table-wrap"><table class="data" data-sortable>
    <thead><tr><th data-sort="text">Survivalist</th><th data-sort="num">Season</th><th data-sort="text">Listed as</th><th data-sort="num" class="num">Finish</th><th data-sort="num" class="num">Days</th></tr></thead>
    <tbody>${uses.map(({ app: a, raw }) => `<tr${a.placement === 1 ? ' class="win"' : ''}>
      <td data-v="${esc(a.name)}">${personCell(a.person)}</td>
      <td data-v="${a.season.order}"><a class="tag" href="${u(a.season.url)}">${esc(a.season.short)}</a></td>
      <td data-v="${esc(raw)}">${esc(raw)}</td>
      <td class="num" data-v="${a.placement ?? 99}">${a.placement === 1 ? '<span class="badge">Winner</span>' : esc(a.placement ? ordinal(a.placement) : '—')}</td>
      <td class="num" data-v="${a.days ?? -1}">${esc(a.days ?? '—')}</td>
    </tr>`).join('')}</tbody>
  </table></div>
  ${uses.some((x) => x.app.partial) ? `<p class="muted small">Includes ${plural(uniqueKits(uses.filter((x) => x.app.partial).map((x) => x.app)).length, 'survivalist')} whose full item list isn't known; they aren't counted in the figures above.</p>` : ''}
</section>` : ''}

${related.length ? `
<section class="wrap section">
  <h2>More ${esc(g.cat.name.toLowerCase())}</h2>
  <div class="gear-grid">${related.map((r) => `
    <article class="card gear-card">
      ${r.pick ? `<a class="gear-media" href="${u(r.url)}" tabindex="-1">${productImg(r.pick)}</a>` : ''}
      <h3><a href="${u(r.url)}">${esc(r.name)}</a></h3>
      <p class="pct"><strong>${r.pct}%</strong> of kits</p>
      ${r.pick ? `<p class="small pick-line">Pictured: ${esc(r.pick.title)}</p>` : ''}
      ${amazonBtn(r)}
    </article>`).join('')}
  </div>
</section>` : ''}`,
    });
  }

  // ---------- shop ----------
  {
    const groups = categories.map((c) => ({ c, gs: c.gear.filter((g) => g.pick && g.count && (g.pick.image || g.count >= 5)).sort((a, b) => b.count - a.count) })).filter((x) => x.gs.length);
    page({
      path: '/shop/',
      title: 'Shop Alone Gear: Our Pick for Every Item',
      description: fitDesc(`Build an Alone-style survival kit: one pick for each item survivalists bring, from ferro rods to gill nets, with how often each gets packed.`),
      crumbs: [{ name: 'Shop', path: '/shop/' }],
      body: `
<section class="wrap section">
  <h1>Shop Alone gear</h1>
  <p class="lede">Our pick for each item survivalists bring on <em>Alone</em>, grouped by what it's for. Percentages show how often each item has been packed across ${plural(kits.length, 'kit')}.</p>
  <!--disclosure-->
  <p class="shop-note">How these were chosen: each pick is the same type of item survivalists list in their 10, not necessarily the exact model anyone carried. Where kit lists or the survivalists themselves name a brand, we lean toward it. The picks come from research into the show's item lists and the makers' own product pages, not from our own field tests. The note under each product says why it fits and how many kits and winning kits carried that item. <a href="${u('/about/#picks')}">How we pick products</a>.</p>
  ${groups.length ? groups.map(({ c, gs }) => `
  <h2 class="shop-cat" id="${c.slug}">${esc(c.name)}</h2>
  <div class="shop-grid">${gs.map((g) => `
    <article class="card shop-card">
      <a class="gear-media" href="${esc(g.pick.url)}" ${AFF} tabindex="-1">${productImg(g.pick, 'pimg', g === groups[0].gs[0])}</a>
      <p class="eyebrow"><a href="${u(g.url)}">${esc(g.name)}</a> · ${g.pct}% of kits</p>
      <h3><a href="${esc(g.pick.url)}" ${AFF}>${esc(g.pick.title)}</a></h3>
      ${g.pick.why ? `<p class="small muted">${esc(g.pick.why)}</p>` : ''}
      <p class="small shop-data">On the show: packed in ${g.count} of ${kits.length} kits and ${g.winKits} of ${statWinnerKits.length} winning kits. <a href="${u(g.url)}">Who packed one</a></p>
      <a class="btn-amz" href="${esc(g.pick.url)}" ${AFF}>View on Amazon<span aria-hidden="true">↗</span></a>
    </article>`).join('')}
  </div>`).join('') : `<p class="muted">Product picks are on their way. Meanwhile, see the <a href="${u('/gear/')}">gear rankings</a>.</p>`}
</section>`,
    });
  }

  // ---------- winners ----------
  {
    const wGear = new Map();
    statWinnerKits.forEach((w) => new Set(w.items.map((it) => it.gear).filter(Boolean)).forEach((g) => wGear.set(g, (wGear.get(g) || 0) + 1)));
    const wTop = [...wGear.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const wKits = statWinnerKits.length;
    page({
      path: '/winners/',
      title: "Every Alone Winner's 10 Items",
      description: fitDesc(`The full 10-item kit of every Alone winner, season by season, with days lasted and the items winners have packed most often across ${statWinnerKits.length} winning kits.`),
      crumbs: [{ name: 'Winners', path: '/winners/' }],
      jsonld: [itemList("Alone winners' kits", winnerKits.map((w) => ({ name: `${kitNames(w).join(' & ')} (${w.season.full})`, path: w.person.url })))],
      body: `
<section class="wrap section">
  <h1>Every winner's 10 items</h1>
  <p class="lede">What the last survivalist standing chose to bring, season by season.</p>
  ${(() => {
    const every = wTop.filter(([, n]) => n === wKits).map(([g]) => g);
    const lw = winnersByDays[0], sw = winnersByDays[winnersByDays.length - 1];
    const avgW = avgOf(winnerKits.map((w) => w.days).filter((d) => typeof d === 'number'));
    return takeaways("Winners' kits at a glance", [
      ['What do Alone winners pack most?', `${listify(wTop.slice(0, 5).map(([g, n]) => `${gearLink(g)} (${n} of ${wKits} winning kits, ${pctOf(n, wKits)}%)`))}.${every.length ? ` Packed by every winner on record: ${listify(every.map((g) => gearWord(g)))}.` : ''}`],
      lw ? ['Which winner lasted longest?', `<a href="${u(lw.person.url)}">${esc(lw.name)}</a>, ${lw.days} days on ${esc(lw.season.full)}${lw.season.loc ? ` (${esc(lw.season.loc)})` : ''}.${sw && sw !== lw ? ` The shortest winning run was ${sw.days} days, by <a href="${u(sw.person.url)}">${esc(sw.name)}</a> on ${esc(sw.season.full)}.` : ''}${avgW ? ` Winners averaged ${avgW} days.` : ''}`] : null,
      ['How many winning kits are counted?', `${wKits} complete winning kits from ${winnerKits.length} wins. A team that shared one list counts once, and a winner whose full list isn't published is shown below but left out of the counts.`],
    ]);
  })()}
  ${wTop.length ? `
  <h2>What winners pack most</h2>
  <div class="table-wrap"><table class="data">
    <thead><tr><th>Item</th><th>Winners who packed it</th><th></th></tr></thead>
    <tbody>${wTop.map(([g, n]) => `<tr>
      <td><a href="${u(g.url)}"><strong>${esc(g.name)}</strong></a></td>
      <td class="days-cell"><span>${n} of ${wKits}</span>${bar(n, wKits)}</td>
      <td class="right">${amazonBtn(g, '', true)}</td>
    </tr>`).join('')}</tbody>
  </table></div>` : ''}
</section>
<section class="wrap section">
  <div class="winner-grid">
    ${winnerKits.map((w) => `
    <article class="card winner-card" id="${esc(w.season.slug)}">
      <p class="eyebrow">${esc(w.season.full)}${w.season.year ? ` · ${w.season.year}` : ''}</p>
      ${[w, ...kitMates(w)].map((x) => personCell(x.person, `${daysText(x)}${w.season.loc ? ` · ${esc(w.season.loc)}` : ''}`)).join('')}
      ${kitList(w, { compact: true })}
      <a class="more" href="${u(w.person.url)}">Shop ${esc(kitNames(w).map((n) => n.split(' ')[0]).join(' & '))}'s kit →</a>
    </article>`).join('')}
  </div>
</section>`,
    });
  }

  // ---------- about, contact, search, 404 ----------
  {
    const author = config.author || {};
    const email = config.contact_email || '';
    const live = allProducts.filter((pr) => pr.asin && pr.status !== 'hold');
    const checkDates = live.map((pr) => pr.checked && pr.checked.date).filter(Boolean).sort();
    if (!author.name) warnings.push('site.config.json: author.name is empty, so the About page has no "Who runs this site" section');
    if (!email) warnings.push('site.config.json: contact_email is empty, so there is no Contact page');
    if (author.photo && !fs.existsSync(path.join(ROOT, 'src/assets', author.photo))) warnings.push(`site.config.json: author photo src/assets/${author.photo} not found`);
    const mail = email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : '';
    page({
      path: '/about/',
      title: 'About & Affiliate Disclosure',
      description: fitDesc(`About ${SITE}, an independent fan guide to the items survivalists bring on Alone: where the data comes from and how Amazon affiliate links work.`),
      crumbs: [{ name: 'About', path: '/about/' }],
      body: `
<section class="wrap section prose">
  <h1>About ${esc(SITE)}</h1>
  <p>${esc(SITE)} is an independent fan site about HISTORY's survival series <em>Alone</em>${HAS_AU ? ' and its Australian version, SBS\'s <em>Alone Australia</em>' : ''}. Every survivalist chooses 10 items from the show's approved gear list before being dropped off alone in the wilderness. We log every kit, season by season, so fans can see what people chose, how those choices played out, and where to find the same kind of gear.</p>
  ${author.name ? `<h2 id="who">Who runs this site</h2>
  <div class="author">
    ${author.photo ? `<img class="author-photo" src="${u('/assets/' + author.photo)}" alt="${esc(author.name)}" width="120" height="120">` : ''}
    <div>
      <p><strong>${esc(author.name)}</strong></p>
      ${author.bio ? `<p>${esc(author.bio)}</p>` : ''}
    </div>
  </div>` : ''}
  <h2>Where the information comes from</h2>
  <p>Item lists come from the cast information HISTORY publishes for each season, checked against episode coverage and community references.${HAS_AU ? ' SBS doesn\'t publish full item lists for <em>Alone Australia</em>, so those come from its published items articles, contestant interviews and the survivalists\' own posts; where only some of a survivalist\'s items are known, their page says so and that kit is left out of our percentages.' : ''} Placements and days lasted follow the broadcast results. Profiles and gear notes are written by us. Each survivalist page links to the source of its item list. If you spot a mistake, ${email ? `email ${mail}` : 'let us know'} and we will fix it.</p>
  <h2 id="picks">How we pick products</h2>
  <p>For each kind of item survivalists bring, we pick a product that fits the job on an <em>Alone</em>-style trip: well reviewed, widely available and sensibly priced. A product labeled "Our … pick" (for example "Our ferro rod pick") is the same type of item a survivalist packed, not necessarily the exact brand or model they carried. "Same brand as listed" means the kit list names that brand. When a reliable source shows the exact product someone used, we say so: "What … used" when the survivalist or the brand confirms it, "Reportedly …'s" when the source is a fan gear list. Nobody pays us to feature a product.</p>
  <p>Product photos are the manufacturers' own photos, taken from their websites or, when a site can't be used, from their dealers' catalogs. They belong to their owners. We don't use Amazon's images.</p>
  <h2 id="checks">How we check links</h2>
  <p>Every product link goes to one specific Amazon listing. For each one we look the listing up on Amazon, confirm that its title matches the product we describe (brand, model, size and pack count), and record the date. Listings that show as unavailable, have no new offer, or open on a different variant are taken off the site until we find a replacement. ${checkDates.length ? `All ${plural(live.length, 'product')} we link to ${live.length === 1 ? 'was' : 'were'} last checked between ${fmtDate(checkDates[0])} and ${fmtDate(checkDates[checkDates.length - 1])}.`.replace(/between (.+) and \1\./, 'on $1.') : ''} Each page with product links shows the date of its oldest check near the top.</p>
  <h2 id="disclosure">Affiliate disclosure</h2>
  <p>As an Amazon Associate we earn from qualifying purchases. Buttons marked "Amazon" link to Amazon product pages or search results, and if you buy something after clicking one we may earn a small commission at no extra cost to you.</p>
  ${GA_ON ? `<h2 id="privacy">Privacy</h2>
  <p>We use Google Analytics to count visits and see which pages and links get used. It sets cookies and records things like the pages you view, the site that sent you, your approximate location, and your device and browser. It doesn't give us your name or email address. See <a href="https://policies.google.com/technologies/partner-sites">how Google uses this information</a>, or opt out with <a href="https://tools.google.com/dlpage/gaoptout">Google's opt-out browser add-on</a>.</p>
  <p>When you follow a link to Amazon, Amazon sets its own cookies so it can credit the purchase to us. <a href="https://www.amazon.com/gp/help/customer/display.html?nodeId=GX7NJQ4ZB8MHFRNJ">Amazon's privacy notice</a> covers what it collects.</p>` : ''}
  ${email ? `<h2 id="contact">Contact</h2>
  <p>Corrections, dead links and suggestions: ${mail}. See the <a href="${u('/contact/')}">contact page</a>.</p>` : ''}
  <h2>Not affiliated with the show</h2>
  <p>This site is not affiliated with, endorsed or sponsored by HISTORY, A&amp;E Television Networks${HAS_AU ? ', SBS, ITV Studios Australia' : ''} or the producers of <em>Alone</em>${HAS_AU ? ' or <em>Alone Australia</em>' : ''}. Show names and trademarks belong to their owners.</p>
</section>`,
    });
    if (email) page({
      path: '/contact/',
      title: 'Contact',
      description: fitDesc(`Contact ${SITE}: report a mistake in a kit list, a wrong placement or day count, or a product link that is dead or goes to the wrong item.`),
      crumbs: [{ name: 'Contact', path: '/contact/' }],
      body: `
<section class="wrap section prose">
  <h1>Contact</h1>
  <p>Email ${mail}.</p>
  <p>The most useful messages point to a specific page and say what is wrong: an item a survivalist didn't bring, a wrong placement or day count, or an Amazon link that is dead or goes to the wrong product. A source (an episode, HISTORY's cast page or the survivalist's own post) helps us fix it quickly.</p>
  <p>We don't accept payment to feature products. See <a href="${u('/about/#picks')}">how we pick products</a>.</p>
</section>`,
    });
  }

  page({
    path: '/search/',
    title: 'Search',
    description: `Search Alone survivalists, seasons and gear.`,
    noindex: true,
    body: `
<section class="wrap section">
  <h1>Search</h1>
  <form class="hero-search page-search" action="${u('/search/')}" method="get" role="search">
    <label class="sr" for="q-page">Search survivalists, seasons or gear</label>
    <input id="q-page" name="q" type="search" placeholder="Name, season, hometown or item" autocomplete="off" autofocus>
    <button type="submit">Search</button>
  </form>
  <div id="search-results" class="search-results" aria-live="polite"></div>
  <noscript><p>Search needs JavaScript. Browse <a href="${u('/survivalists/')}">survivalists</a> or <a href="${u('/gear/')}">gear</a> instead.</p></noscript>
</section>`,
  });

  page({
    path: '/404.html',
    title: 'Page not found',
    description: 'That page could not be found.',
    noindex: true,
    body: `
<section class="wrap section">
  <h1>Lost in the woods</h1>
  <p class="lede">That page doesn't exist. Try the <a href="${u('/seasons/')}">season guides</a>, <a href="${u('/survivalists/')}">survivalists</a> or <a href="${u('/gear/')}">gear rankings</a>.</p>
</section>`,
  });

  // ---------- write ----------
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const pg of pages) {
    const file = pg.path.endsWith('.html') ? path.join(OUT, pg.path) : path.join(OUT, pg.path, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, pg.html);
  }
  fs.cpSync(path.join(ROOT, 'src/assets'), path.join(OUT, 'assets'), { recursive: true });

  const searchIndex = [
    ...peopleList.map((p) => ({ t: 'Survivalist', n: p.name, u: u(p.url), d: p.apps.map((a) => `${a.season.full}: ${placeText(a)}`).join(' · '), k: [p.latest.hometown, p.latest.occupation].filter(Boolean).join(' ') })),
    ...seasons.map((s) => ({ t: 'Season', n: s.full, u: u(s.url), d: [s.location, s.year].filter(Boolean).join(' · '), k: `${s.country || ''} ${s.winner || ''}` })),
    ...gearRanked.map((g) => ({ t: 'Gear', n: g.name, u: u(g.url), d: `${g.pct}% of kits · ${plural(g.winKits, 'winning kit')}`, k: g.cat.name })),
  ];
  fs.writeFileSync(path.join(OUT, 'search-index.json'), JSON.stringify(searchIndex));

  fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'reports/share-cards.json'), JSON.stringify(shareCards, null, 1));
  const missingCards = shareCards.filter((c) => !fs.existsSync(path.join(ROOT, 'src/assets/og', `${c.key}.jpg`))).length;
  if (missingCards) warnings.push(`${missingCards} share card(s) not rendered yet: run node scripts/render-share-cards.js (pages use the default image meanwhile)`);

  const today = new Date().toISOString().slice(0, 10);
  // Sitemap dates (data/lastmod.json, committed): a page's date moves only when its title, description
  // or the visible text of its main content changes, never just because the site was rebuilt.
  const lastmodFile = path.join(ROOT, 'data/lastmod.json');
  const lastmodOld = fs.existsSync(lastmodFile) ? JSON.parse(fs.readFileSync(lastmodFile, 'utf8')) : {};
  const lastmod = {};
  for (const pg of pages.filter((x) => !x.noindex)) {
    const head = (pg.html.match(/<title>[^]*?<\/title>/) || [''])[0] + (pg.html.match(/<meta name="description"[^>]*>/) || [''])[0];
    const main = (pg.html.match(/<main[^]*<\/main>/) || [''])[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const hash = crypto.createHash('md5').update(head + main).digest('hex').slice(0, 12);
    const old = lastmodOld[pg.path];
    lastmod[pg.path] = old && old.hash === hash ? old : { hash, date: today };
  }
  const moved = Object.keys(lastmod).filter((k) => lastmod[k] !== lastmodOld[k]).length;
  if (!process.env.GITHUB_ACTIONS && moved) fs.writeFileSync(lastmodFile, JSON.stringify(lastmod, null, 1) + '\n');
  if (process.env.GITHUB_ACTIONS && moved) warnings.push(`${moved} page(s) changed since data/lastmod.json was last committed: run node build.js locally and commit it`);
  fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.filter((pg) => !pg.noindex).map((pg) => `  <url><loc>${esc(abs(pg.path))}</loc><lastmod>${lastmod[pg.path].date}</lastmod></url>`).join('\n')}
</urlset>
`);
  fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${abs('/sitemap.xml')}\n`);
  if (config.cname) fs.writeFileSync(path.join(OUT, 'CNAME'), config.cname + '\n');
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

  // ---------- product review page (local only, not deployed) ----------
  if (allProducts.length) {
    const statusOf = (pr) => !pr.asin ? 'no ASIN' : pr.status === 'hold' ? 'hold' : 'live';
    // "checked" comes from searching each ASIN on amazon.com (see data/products.json).
    // `checked.accepted` marks a flag that was reviewed and is fine as is (e.g. a multi-size listing).
    const needsLook = (pr) => pr.checked && !pr.checked.accepted && (pr.checked.verdict !== 'match' || pr.checked.availability === 'unavailable');
    const checkedCell = (pr) => {
      const c = pr.checked;
      if (!c) return pr.asin ? '<span class="bad">not checked</span>' : '—';
      const verdict = c.verdict === 'match' ? 'matches' : c.verdict === 'variant' ? 'multi-size or variant listing' : c.verdict;
      return `<span class="${c.verdict === 'match' ? 'ok' : 'warn'}">${esc(verdict)}</span>`
        + (c.availability === 'unavailable' ? ` · <span class="bad">unavailable${c.quote ? `: “${esc(c.quote)}”` : ''}</span>` : '')
        + (c.listing_title ? `<br><small>Amazon: ${esc(clip(c.listing_title, 140))}</small>` : '')
        + (c.note ? `<br><small class="note">${esc(c.note)}</small>` : '')
        + (c.accepted ? `<br><small class="ok">Reviewed, fine as is: ${esc(c.accepted)}</small>` : '')
        + `<br><small>${esc(c.date)}</small>`;
    };
    const rows = allProducts.slice().sort((a, b) => a.gear.localeCompare(b.gear) || (roleRank[a.role] ?? 2) - (roleRank[b.role] ?? 2)).map((pr) => `<tr class="${statusOf(pr).replace(' ', '-')}">
      <td>${pr.image ? `<img src="../src/assets/${esc(pr.image)}" alt="">` : '—'}</td>
      <td><strong>${esc(pr.gear)}</strong><br><small>${esc(pr.for_raw ? `for "${pr.for_raw}"` : pr.role || '')}</small></td>
      <td>${esc(pr.brand || '')} — ${esc(pr.name)}${pr.why ? `<br><small>${esc(pr.why)}</small>` : ''}${pr.notes ? `<br><small class="note">${esc(pr.notes)}</small>` : ''}${(pr.used_by || []).length ? `<br><small>Used by: ${esc(pr.used_by.map((x) => x.slug).join(', '))}</small>` : ''}</td>
      <td>${pr.asin ? `<a href="https://www.amazon.com/dp/${esc(pr.asin)}" target="_blank" rel="noopener">${esc(pr.asin)}</a>` : '—'}</td>
      <td>${pr.asin_source && /^https?:/.test(pr.asin_source) ? `<a href="${esc(pr.asin_source)}" target="_blank" rel="noopener">source</a>` : esc(pr.asin_source || '')}</td>
      <td>${pr.brand_url ? `<a href="${esc(pr.brand_url)}" target="_blank" rel="noopener">brand page</a>` : '—'}</td>
      <td>${statusOf(pr)}</td>
      <td>${checkedCell(pr)}</td>
    </tr>`).join('');
    const attention = allProducts.filter((pr) => statusOf(pr) === 'live' && needsLook(pr));
    fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'reports/product-review.html'), `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Product review</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:24px;color:#1c1e1b}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:8px;vertical-align:top;text-align:left}img{width:90px;height:90px;object-fit:contain;background:#fff;border:1px solid #eee}small{color:#555}.note{color:#a2410f}.ok{color:#2f6b3a}.warn{color:#8a5a00}.bad{color:#b3261e;font-weight:600}h2{font-size:16px;margin-top:24px}li{margin:4px 0}tr.hold,tr.no-ASIN{background:#fff4e5}</style></head><body>
<h1>Product picks: ${allProducts.length} entries</h1>
<p>Every ASIN was checked by searching it on amazon.com: the <em>Checked</em> column shows the listing title Amazon gives that ASIN and any “unavailable” notice. Search snapshots can be out of date, so a quick look in a browser settles it. Links on this page carry no affiliate tag. Set <code>"status": "hold"</code> in data/products.json to take a product off the site, or <code>"live"</code> to put it back. Rows shaded orange are not on the site.</p>
${attention.length ? `<h2>Live on the site but flagged (${attention.length})</h2><ul>${attention.map((pr) => `<li><a href="https://www.amazon.com/dp/${esc(pr.asin)}" target="_blank" rel="noopener">${esc(pr.asin)}</a> ${esc(pr.brand || '')} — ${esc(pr.name)}: ${pr.checked.availability === 'unavailable' ? 'listed as unavailable' : 'multi-size or variant listing'}${pr.checked.note ? ` <small>(${esc(pr.checked.note)})</small>` : ''}</li>`).join('')}</ul>` : ''}
<table><thead><tr><th>Photo</th><th>Gear</th><th>Product</th><th>ASIN</th><th>Where the ASIN came from</th><th>Brand</th><th>Status</th><th>Checked</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
  }

  // ---------- report ----------
  const missingKits = allApps.filter((a) => !a.items.length).map((a) => `${a.name} (${a.season.short})`);
  console.log(`Built ${pages.length} pages to dist/ — ${seasons.length} seasons, ${people.size} survivalists, ${kits.length} kits, ${gearRanked.length} gear types in use.`);
  console.log(`Base path: "${BASE}"  Site URL: ${SITE_URL}  Amazon tag: ${TAG || '(none)'}`);
  if (missingKits.length) console.log(`\nNo item list (${missingKits.length}): ${missingKits.join(', ')}`);
  if (unmatched.size) {
    console.log(`\nItems that matched no gear type (${unmatched.size}) — add a pattern to data/gear.json:`);
    for (const [raw, who] of [...unmatched.entries()].sort()) console.log(`  "${raw}"  ← ${who.join(', ')}`);
  }
  if (warnings.length) console.log(`\nWarnings:\n  ${warnings.join('\n  ')}`);
  return { pages: pages.length, unmatched: unmatched.size };
}

module.exports = { build };
if (require.main === module) build();
