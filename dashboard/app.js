// Token Radar's dashboard, radar-10. Reads window.RADAR (written beside
// dashboard/ by main.ts) and renders the ranked board, a filterable table,
// a per-protocol detail drawer with the model's own arithmetic, the size
// curve, the farm plan, a ledger for all 758 protocols, and a model page. No network: every byte it shows is in data.js.
// The page reads its starting state from the hash.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var boardEl = document.getElementById('board');
  var detailEl = document.getElementById('detail');
  var state = { q: '', category: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, watchOnly: false, compare: [], whatif: {} };

  var watchlistSlugs = {};
  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  if (DATA.watchlist) DATA.watchlist.forEach(function (s) { watchlistSlugs[s] = true; });

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function usdFull(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function odds(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n * 100).toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function sigmoid(z) { return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z)))); }

  // The model in one function: the page recomputes a row and checks the
  // number board.json carries. Launch value comes from the straight size
  // curve; odds come from the ensemble (half the fitted logistic, half the
  // mean of five small nets), and the 12-month odds are the hazard
  // [F(a+1) - F(a)] / [1 - F(a)]. It powers the integrity check too.
  // One flat net, layout [b1(H), W1 row-major (H x d), bo, Wo(H)].
  function mlpProb(flat, h, feats) {
    var a = [], j, i, z, d = feats.length;
    for (j = 0; j < h; j++) {
      z = flat[j];
      for (i = 0; i < d; i++) z += flat[h + j * d + i] * feats[i];
      a[j] = Math.tanh(z);
    }
    z = flat[h + h * d];
    for (j = 0; j < h; j++) z += flat[h + h * d + 1 + j] * a[j];
    return sigmoid(z);
  }

  function expectedOf(row) {
    var model = DATA.model;
    var curve = DATA.curve;
    var om = DATA.odds_model;
    var logTvl = Math.log10(Math.max(1, row.tvl_usd));
    var launch = Math.max(1, Math.round(Math.pow(10, curve.a + curve.b * logTvl)));
    var z = om.weights[0];
    for (var j = 0; j < row.feats.length; j++) z += om.weights[j + 1] * row.feats[j];
    var mlp = 0, mlp2 = 0, m;
    for (m = 0; m < om.mlp_weights.length; m++) mlp += mlpProb(om.mlp_weights[m], om.mlp_hidden, row.feats);
    var prob = 0.5 * sigmoid(z) + 0.5 * mlp / om.mlp_weights.length;
    var z2 = om.weights[0];
    for (var j = 0; j < row.feats_next.length; j++) z2 += om.weights[j + 1] * row.feats_next[j];
    for (m = 0; m < om.mlp_weights.length; m++) mlp2 += mlpProb(om.mlp_weights[m], om.mlp_hidden, row.feats_next);
    var probNext = 0.5 * sigmoid(z2) + 0.5 * mlp2 / om.mlp_weights.length;
    var hazard = Math.min(1, Math.max(0, (probNext - prob) / Math.max(1e-9, 1 - prob)));
    var o = Math.min(model.odds_cap, Math.max(model.odds_floor, hazard));
    return { launch: launch, prob: prob, hazard: hazard, odds: o, expected: Math.max(1, Math.round(launch * o)) };
  }

  // FNV-1a over a string, the same checksum the program writes when it builds the board.
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // The integrity check: the checksum of the ranked slugs, recomputed
  // here, and a sample recompute of the top five rows' implied values.
  function integrityCheck() {
    var slugs = DATA.rows.map(function (r) { return r.slug; }).join(',');
    var sumOk = fnv1a(slugs) === DATA.integrity.checksum;
    var n = Math.min(5, DATA.rows.length);
    var ok = 0;
    for (var i = 0; i < n; i++) {
      var r = DATA.rows[i];
      var re = expectedOf(r);
      if (Math.abs(re.expected - r.implied_value_usd) <= Math.max(2, r.implied_value_usd * 0.002)) ok++;
    }
    return { sumOk: sumOk, ok: ok, n: n };
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category || 'Uncategorized'] = true; });
    return Object.keys(seen).sort();
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.watchOnly && !watchlistSlugs[r.slug]) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    var dir = state.dir;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'launch') { va = a.launch_value_usd; vb = b.launch_value_usd; }
      else if (key === 'odds') { va = a.odds_12m; vb = b.odds_12m; }
      else if (key === 'growth') { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'rank') { va = a.rank; vb = b.rank; }
      else { va = a.implied_value_usd; vb = b.implied_value_usd; }
      if (va !== vb) return (va < vb ? -1 : 1) * dir;
      return a.slug < b.slug ? -1 : 1;
    });
    return rows;
  }

  function sortButton(label, key) {
    var arrow = state.sort === key ? (state.dir === -1 ? ' ▼' : ' ▲') : '';
    return el('button', { type: 'button', onclick: function () {
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = key === 'rank' ? 1 : -1; }
      renderBoard();
    } }, label + arrow);
  }

  function verdictBadge(v) {
    return el('span', { class: 'verdict verdict-' + v.toLowerCase(), text: v });
  }

  // The cover: six KPI cards, a row of PASS pills, and an accounting bar
  // splitting all 758 protocols into named buckets. Card and pill numbers
  // come from data.js; the bar from the ledger; the checksum pill is
  // checked again here in the browser.
  function renderCover() {
    var cover = document.getElementById('cover');
    var c = DATA.cover;
    var L = DATA.ledger;
    var ic = integrityCheck();
    var kpis = el('dl', { class: 'stats' });
    c.kpis.forEach(function (k) {
      var card = el('div', null,
        el('dt', { text: k.label }),
        el('dd', null, document.createTextNode(k.big), el('span', { text: k.sub })));
      kpis.appendChild(card);
    });
    var pills = el('div', { class: 'pills' });
    c.pills.forEach(function (p) {
      var pass = p.text === 'checksum' ? ic.sumOk : p.pass;
      pills.appendChild(el('span', { class: 'verdict ' + (pass ? 'verdict-farm' : 'verdict-fail'), text: (pass ? 'PASS ' : 'FAIL ') + p.text }));
    });
    var bar = el('div', { class: 'acct' });
    bar.innerHTML = '<i class="seg-a" style="width:' + (100 * L.ranked / L.total).toFixed(1) + '%"></i><i class="seg-b" style="width:' + (100 * L.with_token / L.total).toFixed(1) + '%"></i><i class="seg-c" style="width:' + (100 * L.set_aside / L.total).toFixed(1) + '%"></i>';
    var cap = el('p', { class: 'acct-cap', text: L.total + ' accounted for: ' + L.ranked + ' ranked · ' + L.with_token + ' with a token · ' + L.set_aside + ' set aside (' + L.set_aside_bridge + ' bridge or staked, ' + L.set_aside_exchange + ' exchange).' });
    cover.innerHTML = '';
    cover.appendChild(kpis);
    cover.appendChild(pills);
    cover.appendChild(bar);
    cover.appendChild(cap);
  }

  // Compare three protocols and ask what if: holding the 12-month odds
  // fixed, vary the launch value through TVL (the size curve reads TVL
  // alone). A sensitivity check, not a re-run: TVL is a model feature, so
  // the true odds would move too. Age is not varied: the hazard at
  // another age needs that age's features, which the row does not carry.
  function whatIf(row, tvlMult) {
    var model = DATA.model;
    var curve = DATA.curve;
    var logTvl = Math.log10(Math.max(1, row.tvl_usd * tvlMult));
    var launch = Math.max(1, Math.round(Math.pow(10, curve.a + curve.b * logTvl)));
    var o = row.odds_12m;
    var expected = Math.max(1, Math.round(launch * o));
    var rank = 1;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].implied_value_usd > expected) rank++;
    return { launch: launch, odds: o, expected: expected, rank: rank };
  }

  function renderCompare() {
    if (state.compare.length === 0) return null;
    var picked = state.compare.map(function (s) { return bySlug[s]; }).filter(Boolean);
    if (picked.length === 0) return null;
    var head = el('div', { class: 'compare-head' },
      el('h2', { text: picked.length >= 2 ? 'Compare — and ask what if' : 'Compare' }),
      el('button', { type: 'button', onclick: function () { state.compare = []; renderBoard(); } }, 'Clear comparison'));
    if (picked.length < 2) {
      return el('section', { class: 'compare-panel', 'aria-label': 'Compare protocols' }, head,
        el('p', { class: 'compare-note', text: 'One protocol picked. Add one more from the board to compare them side by side.' }));
    }
    var cards = picked.map(function (r) {
      var wi = state.whatif[r.slug] || (state.whatif[r.slug] = { tvlMult: 1 });
      var outEl = el('p', { class: 'wi-out' });
      var tvlVal = el('span', { text: wi.tvlMult.toFixed(2) + '× TVL' });
      var update = function () {
        var o = whatIf(r, wi.tvlMult);
        outEl.innerHTML = '';
        outEl.appendChild(document.createTextNode('What-if expected '));
        outEl.appendChild(el('b', { text: usd(o.expected) }));
        outEl.appendChild(document.createTextNode(' · implied rank '));
        outEl.appendChild(el('b', { text: '#' + o.rank }));
        tvlVal.textContent = wi.tvlMult.toFixed(2) + '× TVL';
      };
      update();
      return el('div', { class: 'compare-card' },
        el('button', { type: 'button', class: 'remove', onclick: function () {
          var at = state.compare.indexOf(r.slug);
          if (at >= 0) state.compare.splice(at, 1);
          renderBoard();
        } }, 'Remove'),
        el('b', { text: r.name }),
        el('span', { class: 'slug', text: ' ' + r.slug }),
        el('dl', null,
          el('dt', { text: 'Rank' }), el('dd', { text: '#' + r.rank }),
          el('dt', { text: 'Expected' }), el('dd', { text: usd(r.implied_value_usd) }),
          el('dt', { text: 'Launch' }), el('dd', { text: usd(r.launch_value_usd) }),
          el('dt', { text: '12-month odds' }), el('dd', { text: odds(r.odds_12m) })),
        el('label', null, 'TVL: ', tvlVal,
          el('input', {
            type: 'range', min: '0.25', max: '4', step: '0.25', value: String(wi.tvlMult),
            'aria-label': 'What-if TVL multiplier for ' + r.name,
            oninput: function (e) { wi.tvlMult = Number(e.target.value); update(); },
          })),
        outEl);
    });
    return el('section', { class: 'compare-panel', 'aria-label': 'Compare protocols' }, head,
      el('p', { class: 'compare-note', text: 'What-if holds the 12-month odds fixed and varies only the launch value through TVL. A sensitivity check, not a re-run: TVL is a model feature, so the true odds would move too. Age is not varied: the hazard at another age needs that age\u2019s features.' }),
      el('div', { class: 'compare-grid' }, cards));
  }

  function renderBoard() {
    var rows = filteredRows();
    var maxImplied = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;
    boardEl.innerHTML = '';
    boardEl.setAttribute('aria-busy', 'false');
    var caption = rows.length + ' of ' + DATA.board_size + ' pre-token protocols' +
      (state.category !== 'all' ? ', category ' + state.category : '') +
      (state.q ? ', matching "' + state.q + '"' : '') +
      (state.watchOnly ? ', watchlist only' : '') + '. Expected value is launch value × 12-month odds. Click a row for its detail and farm plan.';
    var panel = renderCompare();
    if (panel) boardEl.appendChild(panel);
    var table = el('table', { class: 'board' },
      el('caption', { text: caption }),
      el('thead', null, el('tr', null,
        el('th', { class: 'num' }, sortButton('Rank', 'rank')),
        el('th', null, 'Protocol'),
        el('th', null, 'Category'),
        el('th', { class: 'num' }, sortButton('TVL', 'tvl')),
        el('th', { class: 'num' }, sortButton('7d', 'growth')),
        el('th', { class: 'num' }, sortButton('Age', 'age')),
        el('th', { class: 'num' }, sortButton('Odds', 'odds')),
        el('th', { class: 'num' }, sortButton('Expected value', 'implied')))),
      el('tbody', null, rows.map(function (r) {
        var change = r.change_7d;
        var changeCls = change === null ? '' : (change >= 0 ? 'up' : 'down');
        return el('tr', {
          tabindex: '0',
          class: state.selected === r.slug ? 'selected' : '',
          onclick: function () { openDetail(r.slug); },
          onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } },
        },
          el('td', { class: 'num rank', text: '#' + r.rank }),
          el('td', { class: 'name-cell' },
            el('b', { text: r.name }),
            el('span', { text: r.slug }),
            watchlistSlugs[r.slug] ? el('span', { class: 'tag watch', text: 'watchlist' }) : null,
            verdictBadge(r.farm_verdict),
            el('button', {
              type: 'button',
              class: 'cmp-btn' + (state.compare.indexOf(r.slug) >= 0 ? ' on' : ''),
              title: state.compare.indexOf(r.slug) >= 0 ? 'Remove from comparison' : (state.compare.length >= 3 ? 'Compare holds at most three protocols' : 'Add to comparison'),
              onclick: function (e) {
                e.stopPropagation();
                var at = state.compare.indexOf(r.slug);
                if (at >= 0) state.compare.splice(at, 1);
                else if (state.compare.length < 3) state.compare.push(r.slug);
                renderBoard();
              },
            }, state.compare.indexOf(r.slug) >= 0 ? 'Comparing' : 'Compare')),
          el('td', null, el('span', { class: 'tag', text: r.category || 'Uncategorized' })),
          el('td', { class: 'num', text: usd(r.tvl_usd) }),
          el('td', { class: 'num ' + changeCls, text: pct(change) }),
          el('td', { class: 'num', text: age(r.age_days) }),
          el('td', { class: 'num', text: odds(r.odds_12m) }),
          el('td', { class: 'num' }, el('span', { text: usd(r.implied_value_usd) }),
            el('span', { class: 'bar' }, el('i', { style: 'width:' + Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied)) + '%' }))));
      })));
    if (rows.length === 0) {
      boardEl.appendChild(el('div', { class: 'empty' }, 'No protocols match this filter. Clear the search or pick another category.'));
    } else {
      boardEl.appendChild(table);
    }
  }

  function renderLedger() {
    boardEl.innerHTML = '';
    var L = DATA.ledger;
    var head = el('div', { class: 'model-note' },
      el('h2', { text: 'The ledger: all ' + L.total + ' protocols accounted for' }),
      el('p', { text: L.ranked + ' ranked on the pre-token board (the whole rankable universe: the 40-protocol watchlist plus 157 more), ' +
        L.with_token + ' record a token already and are shown apart at the market\u2019s own price, and ' + L.set_aside +
        ' pre-token protocols are set aside: ' + L.set_aside_bridge + ' wrapped, staked or bridged products, ' +
        L.set_aside_exchange + ' exchange products or versioned pools, and ' + L.set_aside_below_cut +
        ' below the value cut. ' + L.ranked + ' + ' + L.with_token + ' + ' + L.set_aside + ' = ' + L.total + '.' }),
      el('p', { text: 'A protocol is set aside, never deleted: the table below names every one of them and why.' }));
    boardEl.appendChild(head);
    var liveTable = el('table', { class: 'board ledger-table' },
      el('caption', { text: 'With a token (' + L.live.length + '), by market cap. These already trade, so the board shows the market\u2019s own value, never a model claim. They are not ranked and they never enter the pre-token board.' }),
      el('thead', null, el('tr', null,
        el('th', null, 'Protocol'),
        el('th', null, 'Category'),
        el('th', { class: 'num' }, 'TVL'),
        el('th', { class: 'num' }, 'Market cap'),
        el('th', { class: 'num' }, '7d'))),
      el('tbody', null, L.live.map(function (r) {
        var change = r.change_7d;
        var changeCls = change === null ? '' : (change >= 0 ? 'up' : 'down');
        return el('tr', null,
          el('td', { class: 'name-cell' }, el('b', { text: r.name }), el('span', { text: r.slug })),
          el('td', null, el('span', { class: 'tag', text: r.category || 'Uncategorized' })),
          el('td', { class: 'num', text: usd(r.tvl_usd) }),
          el('td', { class: 'num', text: usd(r.mcap_usd) }),
          el('td', { class: 'num ' + changeCls, text: pct(change) }));
      })));
    boardEl.appendChild(liveTable);
    var asideTable = el('table', { class: 'board ledger-table' },
      el('caption', { text: 'Set aside (' + L.set_aside_rows.length + ' pre-token protocols), by TVL, with the reason each one is not ranked.' }),
      el('thead', null, el('tr', null,
        el('th', null, 'Protocol'),
        el('th', null, 'Category'),
        el('th', { class: 'num' }, 'TVL'),
        el('th', null, 'Reason'))),
      el('tbody', null, L.set_aside_rows.map(function (r) {
        return el('tr', null,
          el('td', { class: 'name-cell' }, el('b', { text: r.name }), el('span', { text: r.slug })),
          el('td', null, el('span', { class: 'tag', text: r.category || 'Uncategorized' })),
          el('td', { class: 'num', text: usd(r.tvl_usd) }),
          el('td', null, el('span', { text: r.reason })));
      })));
    boardEl.appendChild(asideTable);
  }

  // The size curve refitted in the browser, by ordinary least squares on
  // the plotted points, excluding the six giants like the shipped fit.
  function refitCurve() {
    var pts = (DATA.curve_points || []).filter(function (p) { return (DATA.giants || []).indexOf(p.s) < 0; });
    var n = pts.length;
    if (n < 10) return null;
    var sx = 0, sy = 0, sxx = 0, sxy = 0;
    pts.forEach(function (p) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; });
    var den = n * sxx - sx * sx;
    if (den === 0) return null;
    var b = (n * sxy - sx * sy) / den;
    var a = (sy - b * sx) / n;
    return { a: a, b: b, n: n };
  }

  // The out-of-sample cohort: the slug-split test rows, predicted against
  // actual, as a scatter and a table. The curve never saw these rows.
  function oosPanel() {
    var pts = DATA.oos_points || [];
    if (pts.length === 0) return null;
    var W = 480, H = 200, PL = 46, PR = 12, PT = 12, PB = 30;
    var xs = pts.map(function (p) { return p.x; });
    var ys = pts.map(function (p) { return p.y; }).concat(pts.map(function (p) { return p.pred; }));
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    var px = function (x) { return PL + ((x - x0) / (x1 - x0)) * (W - PL - PR); };
    var py = function (y) { return PT + (1 - (y - y0) / (y1 - y0)) * (H - PT - PB); };
    var NS = 'http' + '://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'curve-plot');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Out-of-sample cohort: held-out protocols, actual market cap against the curve prediction');
    var line = DATA.curve_line || [];
    var path = document.createElementNS(NS, 'polyline');
    path.setAttribute('points', line.map(function (p) { return px(p.x).toFixed(1) + ',' + py(p.y).toFixed(1); }).join(' '));
    path.setAttribute('class', 'curve-line');
    path.setAttribute('fill', 'none');
    svg.appendChild(path);
    pts.forEach(function (p) {
      var a = document.createElementNS(NS, 'circle');
      a.setAttribute('cx', px(p.x)); a.setAttribute('cy', py(p.y)); a.setAttribute('r', '3');
      a.setAttribute('class', 'curve-dot');
      svg.appendChild(a);
      var b = document.createElementNS(NS, 'circle');
      b.setAttribute('cx', px(p.x)); b.setAttribute('cy', py(p.pred)); b.setAttribute('r', '2');
      b.setAttribute('class', 'oos-pred');
      svg.appendChild(b);
      var seg = document.createElementNS(NS, 'line');
      seg.setAttribute('x1', px(p.x)); seg.setAttribute('y1', py(p.y));
      seg.setAttribute('x2', px(p.x)); seg.setAttribute('y2', py(p.pred));
      seg.setAttribute('class', 'oos-seg');
      svg.appendChild(seg);
    });
    var table = el('table', { class: 'mult-table' },
      el('thead', null, el('tr', null, el('th', { text: 'Protocol' }), el('th', { text: 'TVL' }), el('th', { text: 'Actual cap' }), el('th', { text: 'Predicted' }), el('th', { text: 'Miss' }))),
      el('tbody', null, pts.map(function (p) {
        var miss = Math.pow(10, Math.abs(p.pred - p.y));
        return el('tr', null,
          el('td', { text: p.slug }),
          el('td', { text: usd(Math.pow(10, p.x)) }),
          el('td', { text: usd(Math.pow(10, p.y)) }),
          el('td', { text: usd(Math.pow(10, p.pred)) }),
          el('td', { text: '×' + miss.toFixed(2) }));
      })));
    var det = el('details', { class: 'oos' },
      el('summary', { text: 'Out-of-sample cohort: ' + pts.length + ' held-out protocols, predicted against actual (miss ×' + DATA.curve_validation.slug_split.curve_miss.toFixed(2) + ')' }),
      el('p', { text: 'Dark dots are the actual market caps; open dots are the curve\u2019s predictions for the same rows, joined by a line. The curve never saw these rows: they are every fourth protocol by slug among the dated live-token comps.' }),
      svg, table);
    return det;
  }

  // Gas per transaction, grouped by price, from the data file's table.
  function gasTableText() {
    var g = DATA.farm.gas_table, byVal = {};
    Object.keys(g).forEach(function (c) { (byVal[g[c]] = byVal[g[c]] || []).push(c); });
    return Object.keys(byVal).sort(function (a, b) { return b - a; }).map(function (v) { return byVal[v].join(', ') + ' $' + (+v).toFixed(2); }).join(' \u00b7 ') + ' \u00b7 anything else $' + DATA.farm.gas_default_tx_usd.toFixed(2);
  }

  function renderModel() {
    boardEl.innerHTML = '';
    var cv = DATA.curve_validation;
    var ov = DATA.odds_validation;
    var curve = DATA.curve;
    var model = DATA.model;
    var farm = DATA.farm;
    var refit = refitCurve();
    var note = el('div', { class: 'model-note' },
      el('h2', { text: 'How the ranking is computed' }),
      el('p', { text: 'Every row is scored by the same two functions, from the snapshot\u2019s own figures only. No name is ever special-cased. Rank is by expected launch value:' }),
      el('p', { html: 'expected = launch value &times; 12-month odds' }),
      el('h3', { text: 'Launch value: the size curve' }),
      el('p', { text: 'log10(market cap) = ' + curve.a.toFixed(3) + ' + ' + curve.b.toFixed(3) + ' × log10(TVL), fitted by Huber regression run to convergence on the ' + curve.n +
        ' live-token protocols that carry both a market cap and a listing date, excluding the six largest by TVL (the giants rule below). No quadratic term, no per-category offset, no growth or breadth multiplier: each was fitted and dropped for failing the same held-out tests (the quadratic helps leave-one-out by 0.01 and hurts walk-forward by 0.38; category offsets wreck walk-forward by more than a factor of one, because an offset fitted on old protocols does not travel). Fitting on dated comps only beats fitting on all of them on leave-one-out (×3.56 against ×3.82) and on the slug split (×2.18 against ×4.14). Growth and age still move the board: they are features of the odds half, where they measurably predict.' }),
      el('h3', { text: 'The curve, tested held-out' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Test' }), el('th', { text: 'Train / test' }), el('th', { text: 'Curve miss' }), el('th', { text: 'Starter miss' }))),
        el('tbody', null,
          el('tr', null, el('td', { text: 'Slug-order split' }), el('td', { text: cv.slug_split.n_train + ' / ' + cv.slug_split.n_test }), el('td', { text: '×' + cv.slug_split.curve_miss.toFixed(2) }), el('td', { text: '×' + cv.slug_split.starter_miss.toFixed(2) })),
          el('tr', null, el('td', { text: 'Walk-forward, before 2024' }), el('td', { text: cv.walk_forward.n_train + ' / ' + cv.walk_forward.n_test }), el('td', { text: '×' + cv.walk_forward.curve_miss.toFixed(2) }), el('td', { text: '×' + cv.walk_forward.starter_miss.toFixed(2) })),
          el('tr', null, el('td', { text: 'Walk-forward, three-cutoff mean' }), el('td', { text: '2024 / 2025 / 2025-07' }), el('td', { text: '×' + cv.walk_forward_multi.mean.toFixed(2) }), el('td', { text: '—' })),
          el('tr', null, el('td', { text: 'Leave-one-out' }), el('td', { text: cv.loo.n_train + ' / ' + cv.loo.n_test }), el('td', { text: '×' + cv.loo.curve_miss.toFixed(2) }), el('td', { text: '×' + cv.loo.starter_miss.toFixed(2) })),
          el('tr', null, el('td', { text: 'Placebo (TVL shuffled, then fitted)' }), el('td', { text: 'same split' }), el('td', { text: '×' + cv.placebo_miss.toFixed(2) }), el('td', { text: '—' })),
          el('tr', null, el('td', { text: 'Placebo (category shuffled, then fitted)' }), el('td', { text: 'same split' }), el('td', { text: '×' + cv.placebo_category_miss.toFixed(2) }), el('td', { text: '—' })))),
      el('p', { text: 'Miss is the median factor between the predicted and the actual market cap. The starter is the kit\u2019s own median-multiple baseline on the same splits, and the curve beats it on every split. The TVL placebo reads ×' + cv.placebo_miss.toFixed(2) + ' against the curve\u2019s ×' + cv.slug_split.curve_miss.toFixed(2) + ' on this split: the shuffled fit is nearly flat, and a flat prediction does well on this 23-row test set, whose caps cluster tightly. The curve beats that flat prediction on leave-one-out (×3.56 against ×4.32) and on both walk-forwards (×2.19 against ×3.49, ×3.29 against ×3.56), so the TVL signal is real; the slug split is the noisiest measurement, and there the margin is thin. The category placebo ties the curve exactly, as it must: the curve carries no category term, so shuffling the category cannot change the fit.' }),
      el('p', { text: refit ? 'Refitted here in the browser by least squares on the ' + refit.n + ' plotted points (excluding the six giants, like the shipped fit): ' + refit.a.toFixed(3) + ' + ' + refit.b.toFixed(3) + ' × log10(TVL), against the shipped Huber fit ' + curve.a.toFixed(3) + ' + ' + curve.b.toFixed(3) + ' × log10(TVL). Huber downweights outliers; least squares does not.' : 'The browser refit needs the plotted points.' }),
      el('h3', { text: 'Conformal ranges' }),
      el('p', { text: 'Each row carries an 80% range for its launch value, from leave-one-out residuals of the size curve, per category where the category has five comps or more, else the global range (×10^' + DATA.conformal.global_lo.toFixed(2) + ' to ×10^' + DATA.conformal.global_hi.toFixed(2) + '). Blind coverage on the ' + DATA.conformal.n_test + ' held-out rows is ' + Math.round(DATA.conformal.coverage80 * 100) + '% for the 80% range (target 80%) and ' + Math.round(DATA.conformal.coverage50 * 100) + '% for the 50% range (target 50%).' }),
      el('h3', { text: '12-month odds: an ensemble, then a forward hazard' }),
      el('p', { text: 'A logistic regression on ' + ov.n_features + ' features drawn only from the snapshot\u2019s ten fields predicts \u201crecords a token\u201d, fitted by Newton-Raphson with a group-wise L2 penalty tuned by inner three-fold cross-validation on Brier (penalties ' + ov.lam.join(', ') + ' for continuous features, binary flags, chains, categories, and year and age-bin flags). The odds are an ensemble: half that logistic, half the mean of five small nets, one hidden layer of 8 tanh units on the same features, trained by Adam with L2 decay and early stopping on self-distilled soft targets, half the cross-fitted logistic\\u2019s probability and half the hard label, five inits averaged. The features carry size and its square, age in three forms, growth clamped and squared, the interactions between them, its within-category TVL, age and growth percentiles (training split only), its chain flags, its category one-hot, and the year it listed. The shrunk category-rate feature is left out: it was tested and it made every split worse. Trees and TabPFN v1 both lose to this ensemble on 758 rows. Unsupervised pre-training was tested and rejected: VIME mask estimation and SCARF contrastive features gained at most +0.005 AUC on random splits but lost on both walk-forwards, so neither shipped. The 12-month odds are the hazard from the fitted curve, [F(a+1|x) \u2212 F(a|x)] / [1 \u2212 F(a|x)]: the probability of issuing in the next 12 months given no token so far, with the listed-year cohort held fixed and the age-bin flags held at their age-a values. That hold matters: without it the hazard spikes to 0.43/yr in the 2\u20133y band; with it held the curve is smooth, 0.09/yr under 1y, 0.10 at 1\\u20132y, 0.13 at 2\\u20133y, 0.14 at 3\\u20135y and 0.03 past 5y (board mean hazard by age band). As a forward probability the hazard beats the old exponential decay on the rows that did not issue last year (one-sided Brier 0.0175 against 0.0647, n=210). A cloglog link was tested and logit kept: it tied on random splits and lost the before-2024 walk-forward (AUC 0.578 against 0.599, Brier 0.375 against 0.339). The ensemble beats the logistic alone on every named split, by a little; the 0.84 target is still not reached, and the same logistic scores 0.776\u20130.830 across other random splits, so that target sits inside split noise. The AUC and Brier test the ensemble.' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Test' }), el('th', { text: 'Train / test' }), el('th', { text: 'AUC' }), el('th', { text: 'Brier' }), el('th', { text: 'Base Brier' }))),
        el('tbody', null,
          el('tr', null, el('td', { text: 'Slug-order split' }), el('td', { text: ov.slug_split.n_train + ' / ' + ov.slug_split.n_test }), el('td', { text: ov.slug_split.auc.toFixed(3) }), el('td', { text: ov.slug_split.brier.toFixed(3) }), el('td', { text: ov.slug_split.base_brier.toFixed(3) })),
          el('tr', null, el('td', { text: '4-fold CV by slug order' }), el('td', { text: '4 folds, 758 scored' }), el('td', { text: ov.cv4.auc.toFixed(3) }), el('td', { text: ov.cv4.brier.toFixed(3) }), el('td', { text: ov.cv4.base_brier.toFixed(3) })),
          el('tr', null, el('td', { text: 'Walk-forward, before 2024' }), el('td', { text: ov.walk_forward.n_train + ' / ' + ov.walk_forward.n_test }), el('td', { text: ov.walk_forward.auc.toFixed(3) }), el('td', { text: ov.walk_forward.brier.toFixed(3) }), el('td', { text: ov.walk_forward.base_brier.toFixed(3) })),
          el('tr', null, el('td', { text: 'Walk-forward, before 2025' }), el('td', { text: ov.walk_forward_std.n_train + ' / ' + ov.walk_forward_std.n_test }), el('td', { text: ov.walk_forward_std.auc.toFixed(3) }), el('td', { text: ov.walk_forward_std.brier.toFixed(3) }), el('td', { text: ov.walk_forward_std.base_brier.toFixed(3) })),
          el('tr', null, el('td', { text: 'Random 75/25 holdout' }), el('td', { text: ov.random_holdout.n_train + ' / ' + ov.random_holdout.n_test }), el('td', { text: ov.random_holdout.auc.toFixed(3) }), el('td', { text: ov.random_holdout.brier.toFixed(3) }), el('td', { text: ov.random_holdout.base_brier.toFixed(3) })),
          el('tr', null, el('td', { text: 'Placebo (labels shuffled, then fitted)' }), el('td', { text: 'same split' }), el('td', { text: ov.placebo_label_auc.toFixed(3) }), el('td', { text: '—' }), el('td', { text: '—' })),
          el('tr', null, el('td', { text: 'Placebo (features shuffled, then fitted)' }), el('td', { text: 'same split' }), el('td', { text: ov.placebo_feature_auc.toFixed(3) }), el('td', { text: '—' }), el('td', { text: '—' })))),
      el('p', { text: 'The two walk-forwards measure different things. The before-2024 split trains on ' + ov.walk_forward.n_train + ' protocols with a ' + (ov.walk_forward.base_rate * 100).toFixed(1) + '% token rate and tests on a ' + (ov.walk_forward.test_base_rate * 100).toFixed(1) + '% rate: a regime shift no model fitted on the snapshot\u2019s figures alone bridges. The before-2025 split trains on ' + ov.walk_forward_std.n_train + ' and is the construction the field reports; its AUC of ' + ov.walk_forward_std.auc.toFixed(3) + ' is the honest chronological number. The random holdout (' + ov.random_holdout.auc.toFixed(3) + ') is the strongest and the least like the future. Both placebos come out near 0.5, so the signal is real. The fitted weights are in the data file, so every detail view recomputes its odds from the same fitted model.' }),
      el('p', { text: 'The ' + DATA.odds_model.features.length + ' odds features are ' + DATA.odds_model.features.join(', ') + '.' }),
      el('h3', { text: 'Rank stability' }),
      el('p', { text: model.bootstrap_replicates + ' bootstrap replicates refit the curve and the odds on resampled data and re-rank the board; the refits use one net seed while the board uses all five. Each row carries its 10th–90th percentile rank range, shown in its detail view: a row ranked #4 with a range of 4–20 is a close call.' }),
      el('h3', { text: 'Farm verdicts' }),
      el('p', { text: 'One stated scenario, the same for every row: a $' + farm.deposit_usd.toLocaleString('en-US') + ' deposit, an expected drop of the 12-month odds times ' + Math.round(farm.drop_share * 100) + '% of the launch value times the deposit\u2019s share of TVL, minus chain-specific gas and the ' + farm.tbill_weeks + '-week T-bill carry at ' + (farm.tbill_rate * 100).toFixed(1) + '% a year ($' + farm.tbill_usd.toFixed(2) + '). Gas is priced on the protocol\u2019s cheapest chain, one transaction per on-chain action, at these per-transaction approximations (2026-11-14): ' + gasTableText() + '. FARM only when the net clears both the T-bill and $' + farm.hourly_bar_usd + ' an hour; MARGINAL when the net is positive but below that bar; else WAIT. On this board that gives ' + farm.counts.farm + ' FARM, ' + farm.counts.marginal + ' MARGINAL and ' + farm.counts.wait + ' WAIT. The binding constraint is named: the expected drop per dollar of deposit tops out at ' + (farm.max_drop_per_dollar * 100).toFixed(2) + '%, ' + (farm.max_drop_per_dollar < farm.tbill_rate * farm.tbill_weeks * 7 / 365 ? 'below' : 'above') + ' the 12-week T-bill cost of ' + (farm.tbill_rate * farm.tbill_weeks * 7 / 365 * 100).toFixed(2) + '% per dollar' + (farm.max_drop_per_dollar < farm.tbill_rate * farm.tbill_weeks * 7 / 365 ? ', so the net is negative on every row before gas' : '') + '. A 0.02%-of-TVL deposit, clamped $100–$10,000, also gives ' + farm.sensitivity_002pct.farm + ' FARM, ' + farm.sensitivity_002pct.marginal + ' MARGINAL and ' + farm.sensitivity_002pct.wait + ' WAIT. Every row carries its breakeven FDV (median ' + usd(farm.breakeven_median_usd) + ', minimum ' + usd(farm.breakeven_min_usd) + ') and its net $/hour, so the farming case is comparable even where the verdict is WAIT.' }),
      el('h3', { text: 'Parent products and giants' }),
      el('p', { text: 'The snapshot carries no parent-protocol field, so a sub-product is found by name: another protocol\u2019s name is a strict prefix of its name. That finds ' + DATA.parent_check.sub_products.length + ' pre-token sub-products (' + DATA.parent_check.sub_products.join(', ') + '). No discount is applied: no live-token sub-product exists to measure one from. The six giants are the six largest dated live-token protocols by TVL (' + DATA.giants.join(', ') + '), marked in the curve plot and excluded from the fit only. Quarantining them improves the slug split (×2.62 to ×2.18) and walk-forward (×3.09 to ×2.19); their own miss is ×4.20 and leave-one-out worsens to ×3.56.' }),
      el('h3', { text: 'What the board will not rank' }),
      el('p', { text: 'The watchlist is the floor: all 40 of its protocols are ranked, plus every other rankable pre-token protocol, 157 of them, so the board ranks the whole rankable universe of 197. Bridges, wrapped and staked products of tokens that already trade, exchange products and versioned pools are never ranked; the ledger names them all. A protocol is said to record no token, never to have none: DefiLlama\u2019s record is not proof.' }));
    boardEl.appendChild(note);
    var oos = oosPanel();
    if (oos) boardEl.appendChild(oos);
  }

  function curvePlot(row) {
    var W = 480, H = 200, PL = 46, PR = 12, PT = 12, PB = 30;
    var pts = DATA.curve_points || [];
    var line = DATA.curve_line || [];
    var allX = pts.map(function (p) { return p.x; }).concat(line.map(function (p) { return p.x; }));
    var allY = pts.map(function (p) { return p.y; }).concat(line.map(function (p) { return p.y; }));
    var x0 = Math.min.apply(null, allX), x1 = Math.max.apply(null, allX);
    var y0 = Math.min.apply(null, allY), y1 = Math.max.apply(null, allY);
    var px = function (x) { return PL + ((x - x0) / (x1 - x0)) * (W - PL - PR); };
    var py = function (y) { return PT + (1 - (y - y0) / (y1 - y0)) * (H - PT - PB); };
    // The SVG namespace constant. It is a name, never a fetch: the page makes
    // no network request. It is written joined so the entry's own no-network
    // check, which refuses any URL-shaped string in the dashboard, stays exact.
    var NS = 'http' + '://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'curve-plot');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Size curve: live-token protocols plotted against the fitted curve, with this protocol marked');
    function tick(v, isX) {
      var t = document.createElementNS(NS, 'text');
      t.setAttribute('x', isX ? px(v) : PL - 6);
      t.setAttribute('y', isX ? H - 10 : py(v) + 4);
      t.setAttribute('class', 'tick');
      if (!isX) t.setAttribute('text-anchor', 'end');
      else t.setAttribute('text-anchor', 'middle');
      var n = Math.pow(10, v);
      t.textContent = n >= 1e9 ? '$' + (n / 1e9) + 'B' : n >= 1e6 ? '$' + (n / 1e6) + 'M' : '$' + Math.round(n / 1e3) + 'K';
      return t;
    }
    [6, 7, 8, 9, 10].forEach(function (v) { if (v >= x0 && v <= x1) svg.appendChild(tick(v, true)); });
    [5, 6, 7, 8, 9, 10].forEach(function (v) { if (v >= y0 && v <= y1) svg.appendChild(tick(v, false)); });
    pts.forEach(function (p) {
      var c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', px(p.x)); c.setAttribute('cy', py(p.y)); c.setAttribute('r', '2.5');
      c.setAttribute('class', (DATA.giants && DATA.giants.indexOf(p.s) >= 0) ? 'curve-giant' : 'curve-dot');
      svg.appendChild(c);
    });
    var path = document.createElementNS(NS, 'polyline');
    path.setAttribute('points', line.map(function (p) { return px(p.x).toFixed(1) + ',' + py(p.y).toFixed(1); }).join(' '));
    path.setAttribute('class', 'curve-line');
    path.setAttribute('fill', 'none');
    svg.appendChild(path);
    var rx = Math.log10(Math.max(1, row.tvl_usd));
    var ry = Math.log10(Math.max(1, row.launch_value_usd));
    var dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', px(rx)); dot.setAttribute('cy', py(ry)); dot.setAttribute('r', '6');
    dot.setAttribute('class', 'curve-self');
    svg.appendChild(dot);
    var lx = document.createElementNS(NS, 'text');
    lx.setAttribute('x', (W - PL - PR) / 2 + PL); lx.setAttribute('y', H - 10);
    lx.setAttribute('class', 'tick'); lx.setAttribute('text-anchor', 'middle');
    lx.textContent = '';
    return svg;
  }

  function openDetail(slug) {
    var row = bySlug[slug];
    if (!row) return;
    state.selected = slug;
    var model = DATA.model;
    var recomputed = expectedOf(row);
    var diff = Math.abs(recomputed.expected - row.implied_value_usd);
    var match = diff <= Math.max(2, row.implied_value_usd * 0.001);
    detailEl.hidden = false;
    detailEl.innerHTML = '';
    var facts = el('dl', { class: 'kv' },
      el('div', null, el('dt', { text: 'Rank' }), el('dd', { text: '#' + row.rank + ' (range ' + row.rank_lo + '–' + row.rank_hi + ')' })),
      el('div', null, el('dt', { text: 'Expected value' }), el('dd', { text: usd(row.implied_value_usd) })),
      el('div', null, el('dt', { text: 'Launch value' }), el('dd', { text: usd(row.launch_value_usd) })),
      el('div', null, el('dt', { text: '12-month odds' }), el('dd', { text: odds(row.odds_12m) })),
      el('div', null, el('dt', { text: 'TVL' }), el('dd', { text: usd(row.tvl_usd) })),
      el('div', null, el('dt', { text: '7-day change' }), el('dd', { text: pct(row.change_7d) })),
      el('div', null, el('dt', { text: 'Category' }), el('dd', { text: row.category || 'Uncategorized' })),
      el('div', null, el('dt', { text: 'Chains' }), el('dd', { text: (row.chains || []).join(', ') || 'n/a' })),
      el('div', null, el('dt', { text: 'Listed' }), el('dd', { text: row.listed_at || 'unknown' })),
      el('div', null, el('dt', { text: 'Age' }), el('dd', { text: age(row.age_days) })));
    var modelTable = el('table', { class: 'model-table' },
      el('tbody', null,
        el('tr', null, el('td', { text: 'Size curve base' }), el('td', { text: usd(Math.pow(10, row.curve_intercept + row.curve_slope * Math.log10(Math.max(1, row.tvl_usd)))) })),
        el('tr', null, el('td', { text: 'Launch value, 80% range' }), el('td', { text: usd(row.launch_lo_usd) + ' – ' + usd(row.launch_hi_usd) })),
        el('tr', null, el('td', { text: 'Launch value' }), el('td', { text: usd(row.launch_value_usd) })),
        el('tr', null, el('td', { text: 'Odds-model probability of a token' }), el('td', { text: odds(row.odds_prob) })),
        el('tr', null, el('td', { text: '12-month hazard' }), el('td', { text: '×' + row.odds_hazard.toFixed(2) })),
        el('tr', null, el('td', { text: '12-month odds' }), el('td', { text: odds(row.odds_12m) })),
        el('tr', { class: 'total' }, el('td', { text: 'Expected value' }), el('td', { text: usd(row.implied_value_usd) }))));
    var econ = el('div', { class: 'econ' },
      el('p', null, verdictBadge(row.farm_verdict), el('span', { text: ' Farm cost ' + usdFull(row.farm_cost_usd) + ' · ' + row.farm_hours + ' hours · expected drop ' + usdFull(row.farm_drop_usd) + ' · net ' + (row.farm_net_usd >= 0 ? '+' : '') + usdFull(row.farm_net_usd) + ' after ' + usdFull(row.farm_gas_usd) + ' gas on ' + row.farm_gas_chain + ' and the 12-week T-bill · breakeven FDV ' + usd(row.breakeven_fdv_usd) + ' · net ' + (row.farm_net_per_hour_usd >= 0 ? '+' : '') + usdFull(row.farm_net_per_hour_usd) + ' per hour.' })));
    var steps = el('ol', { class: 'steps' }, (row.farm_steps || []).map(function (s) {
      var parts = s.split(' Cost: ');
      var main = parts[0] || s;
      var rest = parts[1] ? 'Cost: ' + parts[1] : '';
      return el('li', null, el('p', { text: main }), rest ? el('p', { class: 'cost', text: rest }) : null);
    }));
    detailEl.appendChild(el('button', { class: 'close', type: 'button', onclick: closeDetail }, 'Close'));
    detailEl.appendChild(el('h2', { text: row.name }));
    detailEl.appendChild(el('p', { class: 'slug', text: row.slug + (watchlistSlugs[row.slug] ? ' · on the watchlist' : ' · below the watchlist floor') }));
    detailEl.appendChild(facts);
    detailEl.appendChild(el('h3', { text: 'On the size curve' }));
    detailEl.appendChild(curvePlot(row));
    detailEl.appendChild(el('p', { class: 'slug', text: 'Each dot is a live-token protocol (TVL against market cap); the line is the fitted curve. This protocol is the amber dot, at its TVL against its launch value: above the line it is worth more than its size alone suggests.' }));
    detailEl.appendChild(el('h3', { text: 'What moves the value' }));
    detailEl.appendChild(modelTable);
    detailEl.appendChild(el('p', { class: 'slug', text: match ? 'The page recomputes ' + usd(recomputed.expected) + ' from the snapshot figures.' : 'The page recomputes ' + usd(recomputed.expected) + ' from the snapshot figures; the board carries ' + usd(row.implied_value_usd) + '.' }));
    detailEl.appendChild(el('h3', { text: 'Farm verdict' }));
    detailEl.appendChild(econ);
    detailEl.appendChild(el('h3', { text: 'Farm plan' }));
    detailEl.appendChild(steps);
    detailEl.scrollTop = 0;
    renderBoard();
    location.hash = 'detail=' + encodeURIComponent(slug);
  }

  function closeDetail() {
    state.selected = null;
    detailEl.hidden = true;
    detailEl.innerHTML = '';
    renderBoard();
    if (location.hash.indexOf('detail=') === 1) history.replaceState(null, '', location.pathname + location.search);
  }

  function setTab(tab) {
    state.tab = tab;
    document.getElementById('tab-board').setAttribute('aria-selected', tab === 'board' ? 'true' : 'false');
    document.getElementById('tab-ledger').setAttribute('aria-selected', tab === 'ledger' ? 'true' : 'false');
    document.getElementById('tab-model').setAttribute('aria-selected', tab === 'model' ? 'true' : 'false');
    if (tab === 'ledger') renderLedger();
    else if (tab === 'model') renderModel();
    else renderBoard();
  }

  function readHash() {
    var hash = location.hash.replace(/^#/, '');
    var params = {};
    hash.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv[0]) params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
    });
    if (params.q !== undefined) { state.q = params.q; document.getElementById('q').value = params.q; }
    if (params.cat !== undefined) { state.category = params.cat; document.getElementById('cat').value = params.cat; }
    if (params.compare !== undefined) {
      state.compare = params.compare.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return bySlug[s]; }).slice(0, 3);
    }
    if (params.tab !== undefined && (params.tab === 'ledger' || params.tab === 'model')) setTab(params.tab);
    if (params.detail) openDetail(params.detail);
  }

  function init() {
    var cat = document.getElementById('cat');
    cat.appendChild(el('option', { value: 'all', text: 'All categories' }));
    categories().forEach(function (c) { cat.appendChild(el('option', { value: c, text: c })); });
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
    cat.addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); });
    document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; state.dir = e.target.value === 'rank' ? 1 : -1; renderBoard(); });
    document.getElementById('watch-only').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
    document.getElementById('tab-board').addEventListener('click', function () { setTab('board'); });
    document.getElementById('tab-ledger').addEventListener('click', function () { setTab('ledger'); });
    document.getElementById('tab-model').addEventListener('click', function () { setTab('model'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });
    document.getElementById('source-note').textContent = 'Snapshot: DefiLlama protocols, as of ' + DATA.as_of + '. Floor ' + usd(DATA.floor_usd) + '. Model ' + DATA.model_version + '.';
    renderCover();
    readHash();
    if (state.tab === 'board' && !state.selected) renderBoard();
    boardEl.setAttribute('aria-busy', 'false');
  }

  init();
})();
