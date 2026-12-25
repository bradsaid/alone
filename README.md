# Alone Gear List

A static fan site for HISTORY's *Alone* and SBS's *Alone Australia*: season guides, survivalist profiles, and the 10 items each survivalist brought, with Amazon affiliate links for every item.

It has no dependencies. `build.js` reads the JSON in `data/` and writes plain HTML to `dist/`, and GitHub Actions publishes `dist/` to GitHub Pages.

## Run it locally

```sh
node serve.js        # build, serve on http://localhost:8080, and rebuild when files change
node build.js        # one-off build into dist/
```

Requires Node 18 or newer. The build prints:
- any raw item text that doesn't match a gear type (add a pattern in `data/gear.json`)
- any survivalist with no item list
- any page title over 60 characters, and any meta description outside 135–155 characters (descriptions are built from whole sentences by `fitDesc`, never cut off)

## Where things live

| Path | What it is |
| --- | --- |
| `site.config.json` | Site name, tagline, address, Amazon tag, the author and contact email shown on the About and Contact pages, and the Google Analytics ID (`ga4_id`; empty values hide those parts) |
| `data/seasons/*.json` | One file per season, spin-off or international season (`australia-s1.json`…): season facts plus every contestant's placement, days, bio and items |
| `data/unpublished/` | *Alone: The Beast* and *The Skills Challenge*. Researched but not built: no personal item lists, and most results are missing. Move a file into `data/seasons/` to publish it |
| `data/products.json` | Amazon products for each gear type (ASIN, brand photo, short note, who used it on the show) |
| `data/candidates/` | Raw product research the products file was built from |
| `scripts/fetch-product-images.js` | Downloads and shrinks brand photos into `src/assets/products/` |
| `scripts/render-share-cards.js` | Renders the share image (og:image) for each survivalist and season page into `src/assets/og/` |
| `scripts/render-og.sh` | Renders the default share image and the logo from `scripts/og/` |
| `scripts/audit-affiliate-links.js` | After a build, checks every Amazon link for the tracking tag, `rel` and a known ASIN, and writes `reports/affiliate-link-audit.csv`: the listings to confirm in a browser. It never loads Amazon pages |
| `data/lastmod.json` | Written by local builds and committed: the sitemap date of each page. A date moves only when that page's title, description or visible text changes. Run `node build.js` and commit this file with any change |
| `reports/product-review.html` | Written by every build (not deployed, not committed): every product with its photo and an untagged Amazon link, for checking |
| `data/gear.json` | The gear catalog: categories, item types, the patterns that map raw item text to a type, write-ups, Amazon search queries |
| `build.js` | The generator (every page template is in here) |
| `src/assets/` | `style.css`, `app.js` (filters, sorting, search), `favicon.svg` |
| `.github/workflows/deploy.yml` | Builds and deploys to GitHub Pages on every push to `main` |

### Pages generated

- `/` home: most-packed gear, season cards, recent winners' kits
- `/seasons/` and `/seasons/<slug>/`: standings, days bars, every kit, the season's most-packed items
- `/survivalists/` (filterable, sortable) and `/survivalists/<slug>/`: the 10-item kit with an Amazon button on every item
- `/gear/` (rankings) and `/gear/<slug>/`: who packed it, winners, average days, where to buy
- `/winners/`: every winner's kit
- `/about/` (includes the affiliate disclosure), `/search/`, `404.html`, `sitemap.xml`, `robots.txt`

## Editing data

**Fix a contestant**: edit their entry in `data/seasons/<season>.json`. A person who appears in more than one season (returning seasons, *Alone: Frozen*) must use the same `slug` everywhere; the profile page then shows every appearance.

**Add a season**: add `data/seasons/s14.json` using the same shape as the others. Optional fields: `status: "airing"` (no winner yet), `location_short` (the name shown on cards; defaults to the text before the first comma of `location`), `partner` / `team` on contestants (Season 4).

**Series**: `"series": "Alone"` is HISTORY's main series; a series starting `Alone:` (e.g. `Alone: Frozen`) is a spin-off; anything else (e.g. `Alone Australia`) is an international version with its own season numbers, its own section on `/seasons/`, and a short code from `series_short` (`AU`, shown as "AU S2"). `broadcaster` (e.g. `"SBS"`) names who publishes the lists; it defaults to HISTORY.

**Item lists that are only partly known** (common for *Alone Australia*, where SBS doesn't publish full lists): list the known items and set `"items_complete": false`. The page says how many of the 10 are known, and the kit is left out of every count and percentage, so a three-item list doesn't skew the rankings. A season's `allowed_items` (the approved list contestants chose from) and `allowed_items_source` are shown on its page; contestants with no known items link to it. Put only items a source says the person chose in `items`; things they're merely seen using on screen go in `notes`.

## Products and photos

Every item on a survivalist's page links to a specific Amazon product from `data/products.json`. For each item, the site picks:
1. a product a source ties to that survivalist (`used_by`). It is labeled "What Jodi used" when a brand or the survivalist confirms it (`confidence: "confirmed"`), or "Reportedly Roland's" when only fan gear lists say so (`"reported"`);
2. otherwise a product for a brand named in the raw item (`for_raw`, e.g. "swiss army");
3. otherwise the gear type's `primary` pick ("Our pick").

Gear types with no product fall back to an Amazon search for the gear type's `query`. Product roles: `primary`, `alternate`, `raw`, `used` (seen on the show), `companion` (shown as "Pair it with", e.g. arrows for a bow).

**Checking ASINs**: the ASINs came from web searches of Amazon listings, not from opening each page (Amazon serves a CAPTCHA to automated fetches). On 2026-12-08 every ASIN was re-checked by searching the ASIN itself on amazon.com; each product's `checked` field records the listing title Amazon gives it, any "currently unavailable" notice, and a note. All 100 pointed at the intended product. Listings shown as unavailable were put on hold where another pick covers the same gear. `reports/product-review.html` lists the live products still flagged at the top, so a quick look in a browser settles them. To pull a product off the site, set `"status": "hold"`; to put it back, `"live"`. If a flagged product is fine as it is (say, a listing where the shopper picks a size), add an `"accepted"` reason inside its `checked` field and the report stops flagging it.

**Adding a product**: add an entry to `data/products.json` with `id`, `gear`, `role`, `brand`, `name`, `asin`, `why` and `image_source` (the photo URL on the brand's own site), then run `node scripts/fetch-product-images.js` and commit the new photo in `src/assets/products/`.

**Photos** are the manufacturers' own product photos, not Amazon's. Amazon only allows its images through the Creators API, which needs approval tied to recent sales. Once you have Creators API keys, product photos can come from Amazon instead, along with live stock checks.

## Share images

Survivalist and season pages each have their own 1200×630 share card in `src/assets/og/`; other pages use `src/assets/og-default.jpg`. After adding a season or changing a kit, run `node build.js && node scripts/render-share-cards.js && node build.js`, then commit the new cards. The script only re-renders cards whose content changed (`FORCE=1` redoes all), and `node build.js` warns when a card is missing; that page uses the default image until it's rendered.

## Amazon Associates

The tag in `site.config.json` (`amazon_tag`) is added to every Amazon link. It is currently the same tag as nakedandafraidfan.com. To report this site separately, create a new tracking ID in Associates Central (Account → Manage Tracking IDs) and put it here.

Built in, as Amazon requires: the disclosure sentence in every footer, a short note beside every block of affiliate buttons, the full disclosure on `/about/`, and `rel="sponsored nofollow"` on every affiliate link. The site shows no prices and no Amazon product images: Amazon only allows those through its Creators API (the Product Advertising API was shut down in 2026). Photos are the brands' own.

## Click tracking

When `ga4_id` is set, `src/assets/app.js` sends a Google Analytics 4 event for every click on a link that leaves the site (middle-clicks included):

- `affiliate_click` for a link to Amazon, with `link_type` (`product` or `search`), `asin` or `search_term`, `item_name`, `page_path` and `is_affiliate` (the link carries our tag).
- `outbound_click` for any other outside link (sources, brand pages), with `link_domain` and `link_url`.

To see them in GA4: Reports > Engagement > Events. To break them down by product or page, register `item_name`, `asin`, `link_type`, `page_path` and `link_domain` as event-scoped custom dimensions (Admin > Custom definitions). Mark `affiliate_click` as a key event to count it as a conversion. Like the page-view tag, events are sent only on the live domain.

## Deploying to GitHub Pages

1. Create a GitHub repo (e.g. `alone`) and push this folder to its `main` branch.
2. In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Every push to `main` then rebuilds and deploys. The first deploy appears at `https://<user>.github.io/<repo>/`.

The workflow reads the live address from GitHub, so links follow whatever domain Pages is serving.

### Custom domain

Live at **https://alonegearlist.com** (registered at GoDaddy). The old `https://bradsaid.github.io/alone/` redirects there.

1. **Settings → Pages → Custom domain** is set to `alonegearlist.com`, with **Enforce HTTPS** on once the certificate is issued.
2. GoDaddy DNS: A records `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` on `@`, plus a `www` CNAME to `bradsaid.github.io`.
3. `site.config.json` has `site_url` set to the domain, `base_path` set to `""` and `cname` set, so local builds match production.
4. Submit `https://alonegearlist.com/sitemap.xml` in Google Search Console.
