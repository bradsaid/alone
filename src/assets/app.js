// Table filters, sortable columns and the search page. Pages work without it.
(function () {
  'use strict';
  var base = document.body.getAttribute('data-base') || '';

  // ---- filters: <div class="filters" data-filter-for="tableId"> ----
  document.querySelectorAll('[data-filter-for]').forEach(function (box) {
    var table = document.getElementById(box.getAttribute('data-filter-for'));
    if (!table) return;
    var rows = Array.prototype.slice.call(table.tBodies[0].rows);
    var text = box.querySelector('[data-filter-text]');
    var selects = box.querySelectorAll('[data-filter-select]');
    var checks = box.querySelectorAll('[data-filter-check]');
    var chips = box.querySelectorAll('[data-filter-chip]');
    var count = box.querySelector('[data-filter-count]');
    var chip = '';

    function apply() {
      var q = text ? text.value.trim().toLowerCase() : '';
      var shown = 0;
      rows.forEach(function (r) {
        var ok = !q || (r.getAttribute('data-search') || r.textContent.toLowerCase()).indexOf(q) !== -1;
        selects.forEach(function (s) {
          var v = s.value, key = s.getAttribute('data-filter-select');
          if (ok && v) ok = (' ' + (r.getAttribute('data-' + key) || '') + ' ').indexOf(' ' + v + ' ') !== -1;
        });
        checks.forEach(function (c) {
          if (ok && c.checked) ok = r.getAttribute('data-' + c.getAttribute('data-filter-check')) === '1';
        });
        if (ok && chip) ok = r.getAttribute('data-chip') === chip;
        r.hidden = !ok;
        if (ok) shown++;
      });
      if (count) count.textContent = shown + ' of ' + rows.length;
    }
    if (text) text.addEventListener('input', apply);
    selects.forEach(function (s) { s.addEventListener('change', apply); });
    checks.forEach(function (c) { c.addEventListener('change', apply); });
    chips.forEach(function (b) {
      b.addEventListener('click', function () {
        chip = b.getAttribute('data-filter-chip');
        chips.forEach(function (x) { x.classList.toggle('on', x === b); });
        apply();
      });
    });
    var hash = location.hash.slice(1);
    if (hash) chips.forEach(function (b) { if (b.getAttribute('data-filter-chip') === hash) b.click(); });
    apply();
  });

  // ---- sortable tables: <table data-sortable>, <th data-sort="num|text">, cells carry data-v ----
  document.querySelectorAll('table[data-sortable]').forEach(function (table) {
    var ths = table.tHead.rows[0].cells;
    Array.prototype.forEach.call(ths, function (th, i) {
      var kind = th.getAttribute('data-sort');
      if (!kind) return;
      th.tabIndex = 0;
      function sort() {
        var dir = th.getAttribute('aria-sort') === 'ascending' ? -1 : 1;
        Array.prototype.forEach.call(ths, function (x) { x.removeAttribute('aria-sort'); });
        th.setAttribute('aria-sort', dir === 1 ? 'ascending' : 'descending');
        var body = table.tBodies[0];
        var rows = Array.prototype.slice.call(body.rows);
        rows.sort(function (a, b) {
          var x = a.cells[i].getAttribute('data-v') || a.cells[i].textContent;
          var y = b.cells[i].getAttribute('data-v') || b.cells[i].textContent;
          return (kind === 'num' ? (parseFloat(x) || 0) - (parseFloat(y) || 0) : x.localeCompare(y)) * dir;
        });
        rows.forEach(function (r) { body.appendChild(r); });
      }
      th.addEventListener('click', sort);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sort(); } });
    });
  });

  // ---- search page ----
  var results = document.getElementById('search-results');
  if (results) {
    var input = document.getElementById('q-page');
    var q = new URLSearchParams(location.search).get('q') || '';
    input.value = q;
    var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
    fetch(base + '/search-index.json').then(function (r) { return r.json(); }).then(function (index) {
      function run() {
        var terms = norm(input.value).split(/\s+/).filter(Boolean);
        if (!terms.length) { results.innerHTML = ''; return; }
        var hits = index.map(function (e) {
          var name = norm(e.n), hay = norm(e.n + ' ' + e.d + ' ' + e.k);
          if (!terms.every(function (t) { return hay.indexOf(t) !== -1; })) return null;
          var atWord = function (h, t) { return h.indexOf(t) === 0 || h.indexOf(' ' + t) !== -1 || h.indexOf('(' + t) !== -1; };
          var score = terms.reduce(function (s, t) { return s + (name.indexOf(t) === 0 ? 5 : atWord(name, t) ? 4 : atWord(hay, t) ? 2 : 1); }, 0);
          return { e: e, s: score };
        }).filter(Boolean).sort(function (a, b) { return b.s - a.s; }).slice(0, 60);
        results.innerHTML = hits.length
          ? hits.map(function (h) { return '<a class="result" href="' + esc(h.e.u) + '"><span class="tag">' + esc(h.e.t) + '</span><span><strong>' + esc(h.e.n) + '</strong><small>' + esc(h.e.d) + '</small></span></a>'; }).join('')
          : '<p class="muted">Nothing matched “' + esc(input.value) + '”.</p>';
      }
      input.addEventListener('input', function () {
        history.replaceState(null, '', input.value ? '?q=' + encodeURIComponent(input.value) : location.pathname);
        run();
      });
      run();
    });
  }
})();
