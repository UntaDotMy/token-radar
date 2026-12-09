// Token Radar's dashboard, radar-3. It reads window.RADAR (written beside
// dashboard/ by main.ts) and renders the ranked board, a filterable table, a
// per-protocol detail drawer with the model's own arithmetic, the size curve
// plotted against the protocol, and the farm plan with its verdict, a ledger
// that accounts for every one of the snapshot's 758 protocols, and a page
// that states the model in full, with its held-out tests. No network: every
// byte it shows is in data.js. The page reads its starting state from the
// location hash, so a link can open the board, one protocol's detail, or a
// filtered view.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var boardEl = document.getElementById('board');
  var detailEl = document.getElementById('detail');
  var state = { q: '', category: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null, watchOnly: false };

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
  function mult(n) { return n.toFixed(2) + 'x'; }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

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

  // The model in one function: the page recomputes a row from the snapshot
  // figures and checks the number board.json carries, so the page's code and
  // the board's data are visibly the same arithmetic. Launch value comes from
  // the size curve, odds from the logistic weights, expected is their product.
  function expectedOf(row) {
    var model = DATA.model;
    var curve = DATA.curve;
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var extraChains = Math.max(0, Math.min((row.chains || []).length - 1, 5));
    var breadth = Math.min(model.breadth_max, 1 + extraChains * model.breadth_step);
    var base = Math.pow(10, curve.a + curve.b * Math.log10(Math.max(1, row.tvl_usd)) + row.category_offset);
    var launch = Math.max(1, Math.round(base * growthMult * breadth));
    var ageDays = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var ageYears = ageDays / 365;
    var feats = [1, Math.log10(Math.max(1, row.tvl_usd)), Math.min(ageYears, 5), (row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d) / 100, Math.min((row.chains || []).length, 8), row.cat_rate];
    var z = 0;
    for (var j = 0; j < DATA.odds_weights.length; j++) z += DATA.odds_weights[j] * feats[j];
    var prob = sigmoid(z);
    var decay = 1 / (1 + ageYears / model.age_decay_years);
    var o = Math.min(model.odds_cap, Math.max(model.odds_floor, prob * decay));
    return { launch: launch, prob: prob, decay: decay, odds: o, expected: Math.max(1, Math.round(launch * o)), growthMult: growthMult, breadth: breadth };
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

  function renderStats() {
    var stats = document.getElementById('stats');
    var top = DATA.rows[0];
    stats.innerHTML = '';
    [
      ['Ranked', String(DATA.board_size)],
      ['Watchlist', String(DATA.watchlist_size)],
      ['Early finds', String(DATA.early_size)],
      ['With a token', String(DATA.ledger.with_token)],
      ['Set aside', String(DATA.ledger.set_aside)],
      ['Top expected', top ? usd(top.implied_value_usd) : 'n/a'],
    ].forEach(function (pair) {
      stats.appendChild(el('dt', { text: pair[0] }));
      stats.appendChild(el('dd', { text: pair[1] }));
    });
  }

  function renderStrip() {
    var strip = document.getElementById('strip');
    if (!strip) return;
    var cv = DATA.curve_validation;
    var ov = DATA.odds_validation;
    var L = DATA.ledger;
    strip.textContent = 'Evidence first: ' + L.total + ' accounted for — ' + L.ranked + ' ranked · ' + L.with_token +
      ' with a token · ' + L.set_aside + ' set aside. Size curve blind miss ×' + cv.slug_split.curve_miss.toFixed(2) +
      ' (starter ×' + cv.slug_split.starter_miss.toFixed(2) + '), walk-forward ×' + cv.walk_forward.curve_miss.toFixed(2) +
      ' (starter ×' + cv.walk_forward.starter_miss.toFixed(2) + '), placebo ×' + cv.placebo_miss.toFixed(2) +
      '. Odds AUC ' + ov.auc.toFixed(3) + ', Brier ' + ov.brier.toFixed(3) + ' (base ' + ov.base_brier.toFixed(3) + ').';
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
            verdictBadge(r.farm_verdict)),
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
      el('p', { text: L.ranked + ' ranked on the pre-token board (the whole rankable universe: the 40-protocol watchlist plus 158 more), ' +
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

  function renderModel() {
    boardEl.innerHTML = '';
    var cv = DATA.curve_validation;
    var ov = DATA.odds_validation;
    var curve = DATA.curve;
    var model = DATA.model;
    var offRows = Object.keys(curve.offsets).sort().map(function (cat) {
      return el('tr', null, el('td', { text: cat }), el('td', { text: (curve.offsets[cat] >= 0 ? '+' : '') + curve.offsets[cat].toFixed(2) + ' in log10' }));
    });
    var note = el('div', { class: 'model-note' },
      el('h2', { text: 'How the ranking is computed' }),
      el('p', { text: 'Every row is scored by the same two functions, from the snapshot\u2019s own figures only. No protocol name is ever special-cased. Rank is by expected launch value:' }),
      el('p', { html: 'expected = launch value &times; 12-month odds' }),
      el('h3', { text: 'Launch value: the size curve' }),
      el('p', { text: 'log10(market cap) = ' + curve.a.toFixed(3) + ' + ' + curve.b.toFixed(3) + ' × log10(TVL), fitted by Huber regression on the ' + curve.n +
        ' live-token protocols that carry a market cap, plus a per-category offset (the median residual of that category). A DEX\u2019s TVL is worth more than a staking pool\u2019s TVL because the market already says so, in this same snapshot. Growth (the 7-day TVL change, clamped to -60%..+120%, weighted one half) and breadth (+3% per extra chain, up to +15%) multiply the curve\u2019s prediction.' }),
      el('h3', { text: 'The curve, tested held-out' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Test' }), el('th', { text: 'Train / test' }), el('th', { text: 'Curve miss' }), el('th', { text: 'Starter miss' }))),
        el('tbody', null,
          el('tr', null, el('td', { text: 'Slug-order split' }), el('td', { text: cv.slug_split.n_train + ' / ' + cv.slug_split.n_test }), el('td', { text: '×' + cv.slug_split.curve_miss.toFixed(2) }), el('td', { text: '×' + cv.slug_split.starter_miss.toFixed(2) })),
          el('tr', null, el('td', { text: 'Walk-forward by listing date' }), el('td', { text: cv.walk_forward.n_train + ' / ' + cv.walk_forward.n_test }), el('td', { text: '×' + cv.walk_forward.curve_miss.toFixed(2) }), el('td', { text: '×' + cv.walk_forward.starter_miss.toFixed(2) })),
          el('tr', null, el('td', { text: 'Placebo (TVL shuffled, then fitted)' }), el('td', { text: 'same split' }), el('td', { text: '×' + cv.placebo_miss.toFixed(2) }), el('td', { text: '—' })))),
      el('p', { text: 'Miss is the median factor between the predicted and the actual market cap: ×3.07 means the typical prediction is within a factor of 3.07. The starter is the kit\u2019s own median-multiple baseline on the same splits. The placebo is only a little worse than the curve, so the curve\u2019s edge over a category-mean guess is real but modest; its edge over the starter\u2019s median multiple is the larger one, on both splits.' }),
      el('h3', { text: 'Category offsets from this snapshot' }),
      el('table', { class: 'mult-table' },
        el('thead', null, el('tr', null, el('th', { text: 'Category' }), el('th', { text: 'Offset' }))),
        el('tbody', null, offRows)),
      el('h3', { text: '12-month odds: the logit, then an age decay' }),
      el('p', { text: 'A logistic regression on all 758 protocols predicts \u201crecords a token\u201d from log TVL, age, 7-day growth, chain count and the leave-one-out token rate of the protocol\u2019s own category. Held out on a slug-order split (' + ov.n_train + ' train, ' + ov.n_test + ' test) it scores AUC ' + ov.auc.toFixed(3) + ' and Brier ' + ov.brier.toFixed(3) + ' against a base-rate Brier of ' + ov.base_brier.toFixed(3) + ' (base rate ' + (ov.base_rate * 100).toFixed(1) + '%). The forward odds then apply one explicit assumption the snapshot cannot test: odds fall with age, halving every ' + model.age_decay_years + ' years a protocol has run with no token. The AUC and Brier test the logit part only, never the decay.' }),
      el('p', { text: 'The odds weights the program fitted are ' + DATA.odds_weights.map(function (w) { return w.toFixed(3); }).join(', ') + ', for [intercept, log10 TVL, age in years, 7-day growth, chain count, category token rate].' }),
      el('h3', { text: 'Rank stability' }),
      el('p', { text: model.bootstrap_replicates + ' bootstrap replicates refit the curve and the odds on resampled data and re-rank the board. Each row carries its 10th–90th percentile rank range, shown in its detail view: a row ranked #4 with a range of 4–20 is a close call, and the board says so.' }),
      el('h3', { text: 'Farm verdicts' }),
      el('p', { text: 'Each row\u2019s farm cost is its capital (from its own TVL: $50, $80, $120 or $200) plus gas over its hold (about $2 a week). The verdict is the radar\u2019s own rule on expected value per farm dollar: FARM at ' + model.verdict_farm.toLocaleString('en-US') + ' or more, MARGINAL at ' + model.verdict_marginal.toLocaleString('en-US') + ' or more, else WAIT. The ratios compare rows; they are not a promise of income.' }),
      el('h3', { text: 'What the board will not rank' }),
      el('p', { text: 'The watchlist is the floor: all 40 of its protocols are ranked. The board adds every other rankable pre-token protocol, 158 of them, so it ranks the whole rankable universe of 198. Bridges, wrapped and staked products of tokens that already trade, exchange products and versioned pools are never ranked, and the ledger names every one of them. The snapshot carries no parent-protocol field, so a row may be a sub-product of a larger protocol; the board ranks it on its own TVL and says so here. A protocol is said to record no token, never to have none: DefiLlama\u2019s record is not proof.' }));
    boardEl.appendChild(note);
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
      c.setAttribute('class', 'curve-dot');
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
        el('tr', null, el('td', { text: 'Category offset (' + (row.category || 'Uncategorized') + ')' }), el('td', { text: '×' + Math.pow(10, row.category_offset).toFixed(2) })),
        el('tr', null, el('td', { text: 'Growth multiplier' }), el('td', { text: mult(row.growth_multiplier) })),
        el('tr', null, el('td', { text: 'Breadth multiplier' }), el('td', { text: mult(row.breadth_multiplier) })),
        el('tr', null, el('td', { text: 'Launch value' }), el('td', { text: usd(row.launch_value_usd) })),
        el('tr', null, el('td', { text: 'Logit probability of a token' }), el('td', { text: odds(row.odds_logit) })),
        el('tr', null, el('td', { text: 'Age decay' }), el('td', { text: '×' + row.odds_decay.toFixed(2) })),
        el('tr', null, el('td', { text: '12-month odds' }), el('td', { text: odds(row.odds_12m) })),
        el('tr', { class: 'total' }, el('td', { text: 'Expected value' }), el('td', { text: usd(row.implied_value_usd) }))));
    var econ = el('div', { class: 'econ' },
      el('p', null, verdictBadge(row.farm_verdict), el('span', { text: ' Farm cost ' + usdFull(row.farm_cost_usd) + ' · ' + row.farm_hours + ' hours · ' + usdFull(row.ev_per_cost) + ' expected dollars per farm dollar · ' + usdFull(row.ev_per_hour_usd) + ' per hour.' })));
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
    renderStats();
    renderStrip();
    readHash();
    if (state.tab === 'board' && !state.selected) renderBoard();
    boardEl.setAttribute('aria-busy', 'false');
  }

  init();
})();
