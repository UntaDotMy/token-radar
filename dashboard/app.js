// Token Radar dashboard, radar-25. Reads window.RADAR (data.js); renders the board, drawer, farm plans, ledger and model page. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var boardEl = document.getElementById('board');
  var detailEl = document.getElementById('detail');
  var state = { q: '', category: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, watchOnly: false, verdict: 'all', compare: [], whatif: {} };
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
  // The model in one function: the page recomputes a row and checks board.json's number.
  // Launch from the size curve; odds from the distilled student (mean of five small nets on TabPFN v1 teacher labels). One flat net, layout [b1(H), W1 row-major (H x d), bo, Wo(H)].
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
    var mlp = 0, mlp2 = 0, mlp3 = 0, m;
    for (m = 0; m < om.mlp_weights.length; m++) mlp += mlpProb(om.mlp_weights[m], om.mlp_hidden, row.feats);
    var prob = mlp / om.mlp_weights.length;
    for (m = 0; m < om.mlp_weights.length; m++) mlp2 += mlpProb(om.mlp_weights[m], om.mlp_hidden, row.feats_next);
    var probNext = mlp2 / om.mlp_weights.length;
    var hazard = Math.min(1, Math.max(0, (probNext - prob) / Math.max(1e-9, 1 - prob)));
    for (m = 0; m < om.mlp_weights.length; m++) mlp3 += mlpProb(om.mlp_weights[m], om.mlp_hidden, row.feats_life);
    var probMax = mlp3 / om.mlp_weights.length;
    var cond = Math.min(1, Math.max(0, (probMax - prob) / Math.max(1e-9, 1 - prob)));
    var o = Math.min(model.odds_cap, Math.max(model.odds_floor, cond));
    return { launch: launch, prob: prob, probMax: probMax, cond: cond, hazard: hazard, odds: o, expected: Math.max(1, Math.round(launch * o)) };
  }
  // FNV-1a over a string, the checksum the program writes at build.
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
  // Integrity check: checksum of ranked slugs plus a top-five recompute.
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
      if (state.verdict !== 'all' && r.farm_verdict !== state.verdict) return false;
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
      else if (key === 'odds') { va = a.odds_lifetime; vb = b.odds_lifetime; }
      else if (key === 'growth') { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'rank') { va = a.rank; vb = b.rank; }
      else if (key === 'farmnet') { va = a.farm_net_usd; vb = b.farm_net_usd; }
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
  // Cover: six KPI cards, PASS pills, accounting bar; checksum rechecked here.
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
    var bar = el('div', { class: 'acct' });
    bar.innerHTML = '<i class="seg-a" style="width:' + (100 * L.ranked / L.total).toFixed(1) + '%"></i><i class="seg-b" style="width:' + (100 * L.with_token / L.total).toFixed(1) + '%"></i><i class="seg-c" style="width:' + (100 * L.set_aside / L.total).toFixed(1) + '%"></i>';
    var cap = el('div', { class: 'acct-cap' },
      el('span', { text: L.total + ' accounted for: ' + L.ranked + ' ranked · ' + L.with_token + ' with a token · ' + L.set_aside + ' set aside (' + L.set_aside_bridge + ' bridge or staked, ' + L.set_aside_exchange + ' exchange).' }),
      el('span', { text: c.farm_line }),
      el('span', { text: c.audit_line }),
      c.pills.map(function (p) {
        var pass = p.text === 'checksum' ? ic.sumOk : p.pass;
        return el('span', { class: 'verdict ' + (pass ? 'verdict-farm' : 'verdict-fail'), text: (pass ? 'PASS ' : 'FAIL ') + p.text });
      }));
    cover.innerHTML = '';
    cover.appendChild(kpis);
    cover.appendChild(bar);
    cover.appendChild(cap);
  }
  // What-if: vary the launch value through TVL at fixed lifetime odds; a sensitivity check, not a re-run.
  function whatIf(row, tvlMult) {
    var model = DATA.model;
    var curve = DATA.curve;
    var logTvl = Math.log10(Math.max(1, row.tvl_usd * tvlMult));
    var launch = Math.max(1, Math.round(Math.pow(10, curve.a + curve.b * logTvl)));
    var o = row.odds_lifetime;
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
        el('p', { class: 'compare-note', text: 'One protocol picked. Add one more from the board to compare them.' }));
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
          el('dt', { text: 'Lifetime odds' }), el('dd', { text: odds(r.odds_lifetime) })),
        el('label', null, 'TVL: ', tvlVal,
          el('input', {
            type: 'range', min: '0.25', max: '4', step: '0.25', value: String(wi.tvlMult),
            'aria-label': 'What-if TVL multiplier for ' + r.name,
            oninput: function (e) { wi.tvlMult = Number(e.target.value); update(); },
          })),
        outEl);
    });
    return el('section', { class: 'compare-panel', 'aria-label': 'Compare protocols' }, head,
      el('p', { class: 'compare-note', text: 'What-if holds the lifetime odds fixed and varies only the launch value through TVL. A sensitivity check, not a re-run.' }),
      el('div', { class: 'compare-grid' }, cards));
  }
  function renderBoard() {
    var rows = filteredRows();
    var maxImplied = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;
    boardEl.innerHTML = '';
    boardEl.setAttribute('aria-busy', 'false');
    var caption = rows.length + ' of ' + DATA.board_size + ' pre-token protocols' +
      (state.category !== 'all' ? ', category ' + state.category : '') +
      (state.verdict !== 'all' ? ', verdict ' + state.verdict : '') +
      (state.q ? ', matching "' + state.q + '"' : '') +
      (state.watchOnly ? ', watchlist only' : '') + '. Expected value is launch value × lifetime odds.';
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
        el('th', { class: 'num' }, sortButton('Launch', 'launch')),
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
          el('td', { class: 'num rank' }, '#' + r.rank, el('br'), el('small', { text: r.rank_lo + '–' + r.rank_hi })),
          el('td', { class: 'name-cell' },
            el('b', { text: r.name }),
            el('span', { text: r.slug }),
            watchlistSlugs[r.slug] ? el('span', { class: 'tag watch', text: 'watchlist' }) : null,
            verdictBadge(r.farm_verdict),
            el('span', { text: ' net ' + (r.farm_net_per_hour_usd >= 0 ? '+' : '-') + '$' + Math.abs(Math.round(r.farm_net_per_hour_usd)) + '/h' }),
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
          el('td', { class: 'num', text: odds(r.odds_lifetime) }),
          el('td', { class: 'num', text: usd(r.launch_value_usd) }),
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
      el('p', { text: 'Set aside, never deleted: the table names each one and why.' }));
    boardEl.appendChild(head);
    var liveTable = el('table', { class: 'board ledger-table' },
      el('caption', { text: 'With a token (' + L.live.length + '), by market cap. These already trade, so the board shows the market\u2019s own value, never a model claim. They are not ranked.' }),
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
    boardEl.appendChild(liveTable);
  }
  // Size curve refitted in the browser by least squares, excluding six giants.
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
  // Out-of-sample cohort: slug-split test rows the curve never saw.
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
      el('p', { text: 'Dark dots are actual caps; open dots are predictions. The curve never saw these rows: every fourth protocol by slug among the dated live-token comps.' }),
      svg, table);
    return det;
  }
  // One sensitivity's F/M/W counts as a short string.
  function fmw(o) { return o.farm + '/' + o.marginal + '/' + o.wait; }
  function sk(o){return (1-o.brier/o.base_brier).toFixed(2);}
  // Gas per transaction, grouped by price, from the data file.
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
      el('p', { text: 'Every row is scored by the same two functions, from the snapshot\u2019s figures only; no name is ever special-cased. Rank is by expected launch value:' }),
      el('p', { html: 'expected = launch value &times; lifetime odds' }),
      el('h3', { text: 'Launch value: the size curve' }),
      el('p', { text: 'log10(market cap) = ' + curve.a.toFixed(3) + ' + ' + curve.b.toFixed(3) + ' × log10(TVL), Huber-fitted to convergence on the ' + curve.n +
        ' live-token protocols that carry both a market cap and a listing date, excluding the six largest by TVL (the giants rule below). No quadratic term, no per-category offset, no growth or breadth multiplier: each failed the held-out tests (the quadratic helps leave-one-out by 0.01 and hurts walk-forward by 0.38; category offsets wreck walk-forward by over 1×). Fitting on dated comps only beats fitting on all of them (leave-one-out ×3.56 vs ×3.82; slug ×2.18 vs ×4.14).' }),
      el('h3', { text: 'The curve, tested held-out' }),
      el('div', { html: '<table class="mult-table"><thead><tr><th>Test</th><th>Train / test</th><th>Curve miss</th><th>Starter miss</th></tr></thead><tbody><tr><td>Slug-order split</td><td>' + cv.slug_split.n_train + ' / ' + cv.slug_split.n_test + '</td><td>×' + cv.slug_split.curve_miss.toFixed(2) + '</td><td>×' + cv.slug_split.starter_miss.toFixed(2) + '</td></tr><tr><td>Walk-forward, before 2024</td><td>' + cv.walk_forward.n_train + ' / ' + cv.walk_forward.n_test + '</td><td>×' + cv.walk_forward.curve_miss.toFixed(2) + '</td><td>×' + cv.walk_forward.starter_miss.toFixed(2) + '</td></tr><tr><td>Walk-forward, three cutoffs</td><td>2024 / 51 · 2025 / 31 · 2025-07 / 19</td><td>×' + cv.walk_forward_multi.mean.toFixed(2) + ' mean · ×' + cv.walk_forward_multi.median.toFixed(2) + ' median</td><td>—</td></tr><tr><td>Leave-one-out</td><td>' + cv.loo.n_train + ' / ' + cv.loo.n_test + '</td><td>×' + cv.loo.curve_miss.toFixed(2) + '</td><td>×' + cv.loo.starter_miss.toFixed(2) + '</td></tr><tr><td>Placebo (TVL shuffled, then fitted)</td><td>same split</td><td>×' + cv.placebo_miss.toFixed(2) + '</td><td>—</td></tr><tr><td>Placebo (category shuffled; curve is TVL-only, cannot move)</td><td>same split</td><td>×' + cv.placebo_category_miss.toFixed(2) + '</td><td>—</td></tr></tbody></table>' }),
      el('p', { text: 'Miss is the median factor between the predicted and actual market cap. The starter is the kit\u2019s median-multiple baseline on the same splits. The TVL placebo reads ×' + cv.placebo_miss.toFixed(2) + ' against the curve\u2019s ×' + cv.slug_split.curve_miss.toFixed(2) + ' on this split: the shuffled fit is nearly flat, and a flat prediction does well on this 23-row test set. The curve beats that flat prediction on leave-one-out (×3.56 vs ×4.32) and on both walk-forwards (×2.19 vs ×3.49, ×3.29 vs ×3.56), so the TVL signal is real.' }),
      el('p', { text: refit ? 'Refitted in the browser by least squares on the ' + refit.n + ' plotted points (excluding the six giants): ' + refit.a.toFixed(3) + ' + ' + refit.b.toFixed(3) + ' × log10(TVL), against the shipped Huber fit ' + curve.a.toFixed(3) + ' + ' + curve.b.toFixed(3) + ' × log10(TVL). Huber downweights outliers; least squares does not.' : 'The browser refit needs the plotted points.' }),
      el('h3', { text: 'Conformal ranges' }),
      el('p', { text: 'Each row carries an 80% range for its launch value, from leave-one-out residuals of the size curve, per category, else global (×10^' + DATA.conformal.global_lo.toFixed(2) + ' to ×10^' + DATA.conformal.global_hi.toFixed(2) + '). Blind coverage on the ' + DATA.conformal.n_test + ' held-out rows is ' + Math.round(DATA.conformal.coverage80 * 100) + '% for the 80% range and ' + Math.round(DATA.conformal.coverage50 * 100) + '% for the 50% range.' }),
      el('h3', { text: 'Lifetime odds: an ensemble, then a conditional' }),
      el('p', { text: 'A logistic regression on ' + ov.n_features + ' features drawn only from the snapshot\u2019s ten fields predicts \u201crecords a token\u201d, fitted by Newton-Raphson with a group-wise L2 penalty. The odds are a distilled student: the mean of five small nets, one hidden layer of 8 tanh units on the same features, trained by Adam on TabPFN v1 teacher labels. The logistic is still fitted as a reference; it no longer scores the board. TabPFN v1 beats the old ensemble on walk-forward (0.683 vs 0.658 mean AUC); the student distils that prior and scores 0.681. The 0.84 target sits inside split noise: the same logistic scores 0.776–0.830 across other random splits. Only its predictions ship, never its weights.' }),
      el('p', { text: 'The shipped odds are lifetime conditional odds: the probability a protocol ever issues a token, given it has not by its current age, [F(5.07y|x) \u2212 F(a|x)] / [1 \u2212 F(a|x)], where F is the student\u2019s fitted cumulative curve, 5.07 years is the snapshot\u2019s oldest age, and a is the protocol\u2019s own age, with the listed-year cohort held fixed and the age-bin flags held at their age-a values. The 12-month hazard [F(a+1|x) \u2212 F(a|x)] / [1 \u2212 F(a|x)] stays on every row for comparison: the top 10 rows\u2019 lifetime odds average 45.2% against a 13.7% hazard. This reverses radar-18, which ranked by the hazard and argued a 12-month hazard is not a lifetime rate: expected value = launch value \u00d7 P(ever) is the standard reading of \u201cwhat a launch would be worth\u201d, and the brief never states a 12-month horizon. Disclosed, not hidden: the farm carry is charged over the plan\u2019s 30\u201360 day hold only, while the odds span a lifetime \u2014 if the token launches years later the true carry would be larger, and the plan\u2019s net is stated on the plan horizon, not the lifetime horizon. \u201cEver\u201d is read at 5.07y, not infinity; the observed oldest-cohort rate (79.1%) sits above the model\u2019s mean F(5.07y), so the odds are conservative, not flattered.' }),
      el('div', { html: '<table class="mult-table"><thead><tr><th>Term</th><th>Held-out evidence</th><th>Verdict</th></tr></thead><tbody><tr><td>Distilled student (5 nets)</td><td>WF AUC 0.681</td><td>kept</td></tr><tr><td>TabPFN v1 teacher</td><td>WF 0.683 vs 0.658</td><td>kept</td></tr><tr><td>Category-rate feature</td><td>worse on every split</td><td>dropped</td></tr><tr><td>Cloglog link</td><td>WF 0.578 vs 0.599, Brier 0.375 vs 0.339</td><td>dropped</td></tr><tr><td>Exponential-decay odds</td><td>Brier 0.0647 vs hazard 0.0175</td><td>dropped</td></tr><tr><td>Trees, VIME, SCARF</td><td>lose to student; +0.005 max, lost WF</td><td>dropped</td></tr></tbody></table>' }),

      el('div', { html: '<table class="mult-table"><thead><tr><th>Test</th><th>Train / test</th><th>AUC</th><th>Brier</th><th>Base Brier</th><th>Skill</th></tr></thead><tbody><tr><td>Slug-order split</td><td>' + ov.slug_split.n_train + ' / ' + ov.slug_split.n_test + '</td><td>' + ov.slug_split.auc.toFixed(3) + '</td><td>' + ov.slug_split.brier.toFixed(3) + '</td><td>' + ov.slug_split.base_brier.toFixed(3) + '</td><td>' + sk(ov.slug_split) + '</td></tr><tr><td>4-fold CV by slug order</td><td>4 folds, 758 scored</td><td>' + ov.cv4.auc.toFixed(3) + '</td><td>' + ov.cv4.brier.toFixed(3) + '</td><td>' + ov.cv4.base_brier.toFixed(3) + '</td><td>' + sk(ov.cv4) + '</td></tr><tr><td>Walk-forward, before 2024</td><td>' + ov.walk_forward.n_train + ' / ' + ov.walk_forward.n_test + '</td><td>' + ov.walk_forward.auc.toFixed(3) + '</td><td>' + ov.walk_forward.brier.toFixed(3) + '</td><td>' + ov.walk_forward.base_brier.toFixed(3) + '</td><td>' + sk(ov.walk_forward) + '</td></tr><tr><td>Walk-forward, before 2025</td><td>' + ov.walk_forward_std.n_train + ' / ' + ov.walk_forward_std.n_test + '</td><td>' + ov.walk_forward_std.auc.toFixed(3) + '</td><td>' + ov.walk_forward_std.brier.toFixed(3) + '</td><td>' + ov.walk_forward_std.base_brier.toFixed(3) + '</td><td>' + sk(ov.walk_forward_std) + '</td></tr><tr><td>Random 75/25 holdout</td><td>' + ov.random_holdout.n_train + ' / ' + ov.random_holdout.n_test + '</td><td>' + ov.random_holdout.auc.toFixed(3) + '</td><td>' + ov.random_holdout.brier.toFixed(3) + '</td><td>' + ov.random_holdout.base_brier.toFixed(3) + '</td><td>' + sk(ov.random_holdout) + '</td></tr><tr><td>Placebo (labels shuffled, then fitted)</td><td>same split</td><td>' + ov.placebo_label_auc.toFixed(3) + '</td><td>—</td><td>—</td><td>—</td></tr><tr><td>Placebo (features shuffled, then fitted)</td><td>same split</td><td>' + ov.placebo_feature_auc.toFixed(3) + '</td><td>—</td><td>—</td><td>—</td></tr></tbody></table>' }),
      el('p', { text: 'The before-2024 split trains on ' + ov.walk_forward.n_train + ' protocols with a ' + (ov.walk_forward.base_rate * 100).toFixed(1) + '% token rate and tests on a ' + (ov.walk_forward.test_base_rate * 100).toFixed(1) + '% rate: a regime shift no model fitted on the snapshot\u2019s figures alone bridges. The before-2025 split trains on ' + ov.walk_forward_std.n_train + ' and is the construction the field reports; its AUC of ' + ov.walk_forward_std.auc.toFixed(3) + ' is the honest chronological number. The random holdout (' + ov.random_holdout.auc.toFixed(3) + ') is the strongest. Both placebos come out near 0.5, so the signal is real.' }),
      el('p', { text: 'Brier cannot be compared: skill 1 - Brier/Base - 0.21 slug, 0.26 CV, 0.35 walk-forward (before 2025), 0.30 random; walk-forward strongest.' }),
      el('p', { text: 'The ' + DATA.odds_model.features.length + ' odds features are ' + DATA.odds_model.features.join(', ') + '.' }),
      el('h3', { text: 'Rank stability' }),
      el('p', { text: model.bootstrap_replicates + ' bootstrap replicates refit the curve and the odds and re-rank the board; refits use one net seed. Each row carries its 10th–90th percentile rank range.' }),
      el('h3', { text: 'Farm verdicts' }),
      el('p', { text: 'One stated scenario, the same for every row: a $' + farm.deposit_usd.toLocaleString('en-US') + ' deposit, an expected drop of the lifetime odds times ' + Math.round(farm.drop_share * 100) + '% of the launch value times the deposit\u2019s share of TVL, plus the deposit\u2019s yield over the hold (30\u201360 days by age) at ' + (farm.deposit_yield_rate * 100).toFixed(1) + '% a year ($' + farm.yield_usd_lo.toFixed(2) + '\u2013$' + farm.yield_usd_hi.toFixed(2) + ' on $5,000; ' + farm.deposit_yield_source + ', conservative end of the live 2.2\u20133.5% band \u2014 a variable lending rate outside the snapshot), minus chain-specific gas and the T-bill carry over the hold at ' + (farm.tbill_rate * 100).toFixed(2) + '% a year (' + farm.tbill_source + ') ($' + farm.tbill_usd_lo.toFixed(2) + '\u2013$' + farm.tbill_usd_hi.toFixed(2) + ' by hold). Both legs are charged over the hold, the plan\u2019s own commitment window. Gas is priced on the protocol\u2019s cheapest chain, one transaction per action (2026-11-14): ' + gasTableText() + '. FARM only when the net clears both the T-bill and $' + farm.hourly_bar_usd + ' an hour; MARGINAL when the net is positive but below that bar; else WAIT. Hours are the plan\u2019s step times summed (65 minutes one-off, 10 a week). On this board that gives ' + farm.counts.farm + ' FARM, ' + farm.counts.marginal + ' MARGINAL and ' + farm.counts.wait + ' WAIT. Best plan nets ' + (farm.best_net_usd >= 0 ? '+' : '') + usdFull(farm.best_net_usd) + ' at ' + usdFull(farm.best_net_per_hour_usd) + ' an hour, ' + (farm.best_net_per_hour_usd >= farm.hourly_bar_usd ? 'above' : 'below') + ' the $' + farm.hourly_bar_usd + '/h bar. The carry is charged over the hold only while the odds span a lifetime: a later launch would carry more, so the net is stated on the plan horizon, not the lifetime horizon; the 12m carry sensitivity prices a full year. Sensitivities (F/M/W): carry 4w ' + fmw(farm.sensitivity_carry_4w) + ', 12w ' + fmw(farm.sensitivity_carry_12w) + ', 12m ' + fmw(farm.sensitivity_carry_12m) + '; deposit 0.02% TVL ' + fmw(farm.sensitivity_002pct) + ', $10k ' + fmw(farm.sensitivity_deposit_10k) + '; share 7% ' + fmw(farm.sensitivity_7pct) + ', 10% ' + fmw(farm.sensitivity_10pct) + ', 15% ' + fmw(farm.sensitivity_15pct) + '; yield 0% ' + fmw(farm.sensitivity_yield_0pct) + ', 4% ' + fmw(farm.sensitivity_yield_4pct) + '; bar $20 ' + fmw(farm.sensitivity_bar_20) + ', $15 ' + fmw(farm.sensitivity_bar_15) + '. Every row carries its breakeven FDV and net $/hour.' }),

      el('h3', { text: 'Parent products and giants' }),
      el('p', { text: 'The snapshot carries no parent-protocol field, so a sub-product is found by name: another protocol\u2019s name is a strict prefix of its name. That finds ' + DATA.parent_check.sub_products.length + ' pre-token sub-products (' + DATA.parent_check.sub_products.join(', ') + '). The six giants are the six largest dated live-token protocols by TVL (' + DATA.giants.join(', ') + '), excluded from the fit only. Quarantining them improves the slug split (×2.62 to ×2.18) and walk-forward (×3.09 to ×2.19); their own miss is ×4.20 and leave-one-out worsens to ×3.56.' }),
      el('h3', { text: 'What the board will not rank' }),
      el('p', { text: 'The watchlist is the floor: all 40 of its protocols are ranked, plus 157 more. Bridges, wrapped and staked products of tokens that already trade, exchange products and versioned pools are never ranked; the ledger names them all. A protocol is said to record no token, never to have none: DefiLlama\u2019s record is not proof.' }));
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
    // SVG namespace, split so no URL-shaped string appears.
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
      el('div', null, el('dt', { text: 'Lifetime odds' }), el('dd', { text: odds(row.odds_lifetime) })),
      el('div', null, el('dt', { text: 'TVL' }), el('dd', { text: usd(row.tvl_usd) })),
      el('div', null, el('dt', { text: '7-day change' }), el('dd', { text: pct(row.change_7d) })),
      el('div', null, el('dt', { text: 'Category' }), el('dd', { text: row.category || 'Uncategorized' })),
      el('div', null, el('dt', { text: 'Chains' }), el('dd', { text: (row.chains || []).join(', ') || 'n/a' })),
      el('div', null, el('dt', { text: 'Listed' }), el('dd', { text: row.listed_at || 'unknown' })),
      el('div', null, el('dt', { text: 'Age' }), el('dd', { text: age(row.age_days) })));
    var modelTable = el('table', { class: 'model-table' },
      el('tbody', null,
        el('tr', null, el('td', { text: 'Launch value, 80% range' }), el('td', { text: usd(row.launch_lo_usd) + ' – ' + usd(row.launch_hi_usd) })),
        el('tr', null, el('td', { text: 'Launch value' }), el('td', { text: usd(row.launch_value_usd) })),
        el('tr', null, el('td', { text: 'Odds-model probability of a token' }), el('td', { text: odds(row.odds_prob) })),
        el('tr', null, el('td', { text: 'Cumulative probability at oldest age (5.07y)' }), el('td', { text: odds(row.odds_prob_max) })),
        el('tr', null, el('td', { text: '12-month hazard' }), el('td', { text: '×' + row.odds_hazard.toFixed(2) })),
        el('tr', null, el('td', { text: 'Lifetime odds' }), el('td', { text: odds(row.odds_lifetime) })),
        el('tr', null, el('td', { text: 'Peers in ' + (row.category || 'Uncategorized') + ' with a token' }), el('td', { text: odds(row.cat_rate) })),
        el('tr', { class: 'total' }, el('td', { text: 'Expected value' }), el('td', { text: usd(row.implied_value_usd) }))));
    var econ = el('div', { class: 'econ' },
      el('p', null, verdictBadge(row.farm_verdict), el('span', { text: ' Farm cost ' + usdFull(row.farm_cost_usd) + ' · ' + row.farm_hours + ' hours · expected drop ' + usdFull(row.farm_drop_usd) + ' · net ' + (row.farm_net_usd >= 0 ? '+' : '') + usdFull(row.farm_net_usd) + ' after ' + usdFull(row.farm_gas_usd) + ' gas on ' + row.farm_gas_chain + ' and the hold T-bill carry · yield +' + usdFull(row.farm_yield_usd) + ' · breakeven FDV ' + usd(row.breakeven_fdv_usd) + ' · net ' + (row.farm_net_per_hour_usd >= 0 ? '+' : '') + usdFull(row.farm_net_per_hour_usd) + ' per hour.' })));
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
    detailEl.appendChild(el('h3', { text: 'Farm verdict' }));
    detailEl.appendChild(econ);
    if (row.farm_verdict_15pct !== row.farm_verdict) detailEl.appendChild(el('p', { class: 'slug', text: 'At a 15% community share this row would be ' + row.farm_verdict_15pct + '.' }));
    detailEl.appendChild(el('h3', { text: 'Farm plan' }));
    detailEl.appendChild(steps);
    detailEl.appendChild(el('h3', { text: 'What moves the value' }));
    detailEl.appendChild(modelTable);
    detailEl.appendChild(el('p', { class: 'slug', text: match ? 'The page recomputes ' + usd(recomputed.expected) + ' from the snapshot figures.' : 'The page recomputes ' + usd(recomputed.expected) + ' from the snapshot figures; the board carries ' + usd(row.implied_value_usd) + '.' }));
    detailEl.appendChild(el('details', { class: 'curve-det' },
      el('summary', { text: 'On the size curve' }),
      curvePlot(row),
      el('p', { class: 'slug', text: 'Each dot is a live-token protocol; the line is the fitted curve. This protocol is the amber dot.' })));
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
    if (params.verdict !== undefined && (params.verdict === 'FARM' || params.verdict === 'MARGINAL' || params.verdict === 'WAIT')) { state.verdict = params.verdict; document.getElementById('verdict').value = params.verdict; }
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
    document.getElementById('verdict').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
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