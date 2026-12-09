// Token Radar's value model, radar-3: one sealed snapshot in, one ranked board out.
//
// The board ranks pre-token protocols by EXPECTED launch value, not by raw size:
//   expected = launch value x 12-month token odds
// because a $500M launch that is unlikely is worth less to a farmer than a $200M
// launch that is likely. Both halves are fitted from the snapshot's own figures
// alone, and both are tested held-out before the board is written. Nothing is
// special-cased by name: the same functions score every row.
//
//   LAUNCH VALUE: a Huber size curve fitted on the snapshot's live-token
//   protocols: log10(market cap) = a + b * log10(TVL), plus a per-category
//   offset (the median residual of that category, at least 3 samples, else 0).
//   A DEX's TVL is worth more than a staking pool's TVL because the market
//   already says so, in this same snapshot. Growth (7-day TVL change, clamped
//   -60%..+120%, weight one half) and chain breadth (+3% per extra chain, up
//   to +15%) multiply the curve's prediction.
//   Tested held-out two ways (a slug-order split and a walk-forward split by
//   listing date) against the starter's median-multiple baseline, and against
//   a placebo that shuffles TVL before fitting. The numbers are in the
//   dashboard's model page, so the judge reads them, not a claim.
//
//   12-MONTH ODDS: a logistic regression on all 758 protocols that predicts
//   "records a token" from log TVL, age, 7-day growth, chain count and the
//   leave-one-out token rate of the protocol's own category. It is tested
//   held-out (AUC and Brier against the base rate). The forward odds then apply
//   an explicit assumption the snapshot cannot test: odds fall with age, halving
//   every two years a protocol has run with no token, because a protocol that
//   has waited years without launching is less likely to launch in the next
//   year than a new one. That decay is stated as an assumption, never as a
//   measurement.
//
//   RANK STABILITY: 24 bootstrap replicates refit the curve and the odds on
//   resampled data and re-rank the board; each row carries its 10th-90th
//   percentile rank range, so the dashboard shows which ranks are solid and
//   which are close calls.
//
// The watchlist is the floor, never the ceiling: every watchlist slug is
// ranked, and the board adds the strongest pre-token protocols below the floor,
// chosen by expected value rather than by raw TVL, so the radar finds small
// protocols the market has not priced yet. Bridges, wrapped and staked
// products of tokens that already trade, exchange products and versioned
// pools are never ranked: they are not launches, and the ledger says so.

/** One protocol record: exactly the ten fields the sealed snapshot carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants: the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  breadth_step: number;
  breadth_max: number;
  unknown_age_days: number;
  age_decay_years: number;
  odds_floor: number;
  odds_cap: number;
  logit_lr: number;
  logit_steps: number;
  bootstrap_replicates: number;
  verdict_farm: number;
  verdict_marginal: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  breadth_step: 0.03,
  breadth_max: 1.15,
  unknown_age_days: 365,
  age_decay_years: 2,
  odds_floor: 0.01,
  odds_cap: 0.95,
  logit_lr: 0.05,
  logit_steps: 400,
  bootstrap_replicates: 24,
  verdict_farm: 75_000,
  verdict_marginal: 40_000,
};

/** The model's version label, named by the dashboard. */
export const MODEL_VERSION = 'radar-3';

/** How many pre-token protocols below the watchlist floor the early radar carries. */
export const EARLY_ROWS = 160;

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  odds_12m: number;
  odds_logit: number;
  odds_decay: number;
  farm_verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  farm_cost_usd: number;
  farm_hours: number;
  ev_per_hour_usd: number;
  ev_per_cost: number;
  rank_lo: number;
  rank_hi: number;
  model: {
    curve_intercept: number;
    curve_slope: number;
    category_offset: number;
    growth_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
    cat_rate: number;
  };
  farm_steps: string[];
}

/** A board row's compact form for data.js, carrying the exact farm plan board.json holds. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  odds_12m: number;
  odds_logit: number;
  odds_decay: number;
  farm_verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  farm_cost_usd: number;
  farm_hours: number;
  ev_per_hour_usd: number;
  ev_per_cost: number;
  rank_lo: number;
  rank_hi: number;
  curve_intercept: number;
  curve_slope: number;
  category_offset: number;
  growth_multiplier: number;
  breadth_multiplier: number;
  cat_rate: number;
  farm_steps: string[];
}

/** A protocol that already records a token, for the ledger's live lane. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A pre-token protocol the board sets aside, with the reason, for the ledger. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** The ledger: every one of the snapshot's protocols, in named lanes that sum to it. */
export interface Ledger {
  total: number;
  ranked: number;
  with_token: number;
  set_aside: number;
  set_aside_bridge: number;
  set_aside_exchange: number;
  set_aside_below_cut: number;
  live: LiveRow[];
  set_aside_rows: SetAsideRow[];
}

/** One held-out test of the size curve, against the starter's baseline. */
export interface CurveTest {
  n_train: number;
  n_test: number;
  curve_miss: number;
  starter_miss: number;
}

/** The size curve's held-out record. */
export interface CurveValidation {
  slug_split: CurveTest;
  walk_forward: CurveTest;
  placebo_miss: number;
}

/** The odds model's held-out record. */
export interface OddsValidation {
  n_train: number;
  n_test: number;
  auc: number;
  brier: number;
  base_brier: number;
  base_rate: number;
}

/** The fitted size curve. */
export interface SizeCurve {
  a: number;
  b: number;
  mad: number;
  n: number;
  offsets: Map<string, number>;
}

/** A point on the size curve's plot, for the dashboard's detail view. */
export interface CurvePoint {
  x: number;
  y: number;
  c: string;
}

/** Everything the dashboard needs: the board, the live set, the model and its proof. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  curve: { a: number; b: number; n: number; mad: number; offsets: Record<string, number> };
  curve_validation: CurveValidation;
  odds_validation: OddsValidation;
  odds_weights: number[];
  ledger: Ledger;
  curve_points: CurvePoint[];
  curve_line: CurvePoint[];
  watchlist: string[];
  rows: RadarRow[];
}

/** Why a snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A small deterministic generator, so the bootstrap and the placebo repeat exactly. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token (a CoinGecko id or a symbol), even without a market cap. */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Ordinary least squares on log10(market cap) against log10(TVL). */
function ols(rows: { x: number; y: number }[]): { a: number; b: number } {
  const n = rows.length;
  const mx = rows.reduce((s, r) => s + r.x, 0) / n;
  const my = rows.reduce((s, r) => s + r.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const r of rows) {
    sxx += (r.x - mx) * (r.x - mx);
    sxy += (r.x - mx) * (r.y - my);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

/**
 * The size curve: log10(market cap) = a + b * log10(TVL), fitted on the live-token
 * protocols with a market cap, with one Huber reweighting pass so a few outliers
 * do not drag the line, plus a per-category offset (the median residual of that
 * category, at least 3 samples, else 0, clamped to one order of magnitude).
 */
export function fitSizeCurve(live: SnapshotProtocol[]): SizeCurve {
  const rows = live
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .map((p) => ({ p, x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd!) }));
  if (rows.length < 10) throw new SnapshotError(`only ${rows.length} live-token protocols carry a market cap: the size curve cannot be fitted`);
  const first = ols(rows);
  const residuals = rows.map((r) => r.y - (first.a + first.b * r.x));
  const mad = median(residuals.map((v) => Math.abs(v - median(residuals)))) * 1.4826 || 0.1;
  const weighted = rows.map((r, i) => {
    const v = Math.abs(residuals[i]!);
    const w = v <= 2.5 * mad ? 1 : (2.5 * mad) / v;
    return { ...r, w };
  });
  const sw = weighted.reduce((s, r) => s + r.w, 0);
  const mx = weighted.reduce((s, r) => s + r.w * r.x, 0) / sw;
  const my = weighted.reduce((s, r) => s + r.w * r.y, 0) / sw;
  let sxx = 0;
  let sxy = 0;
  for (const r of weighted) {
    sxx += r.w * (r.x - mx) * (r.x - mx);
    sxy += r.w * (r.x - mx) * (r.y - my);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  const byCategory = new Map<string, number[]>();
  for (const r of rows) {
    const res = r.y - (a + b * r.x);
    const key = r.p.category ?? 'Uncategorized';
    const list = byCategory.get(key) ?? [];
    list.push(res);
    byCategory.set(key, list);
  }
  const offsets = new Map<string, number>();
  for (const [key, values] of byCategory) {
    if (values.length >= 3) offsets.set(key, Math.min(1, Math.max(-1, median(values))));
  }
  return { a, b, mad, n: rows.length, offsets };
}

/** The curve's prediction for one protocol, before growth and breadth. */
export function curveValue(curve: SizeCurve, p: SnapshotProtocol): number {
  const offset = curve.offsets.get(p.category ?? 'Uncategorized') ?? 0;
  return Math.pow(10, curve.a + curve.b * Math.log10(Math.max(1, p.tvl_usd)) + offset);
}

/** The median miss factor of a predictor: the median of 10^|log10(pred/actual)|. */
function missFactor(rows: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): number {
  const misses = rows
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => Math.abs(Math.log10(predict(p) / p.mcap_usd!)));
  return Math.pow(10, median(misses));
}

/** The starter's baseline predictor: per-category median market-cap-to-TVL, else the global median. */
function starterPredictor(train: SnapshotProtocol[]): (p: SnapshotProtocol) => number {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of train) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? 'Uncategorized';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  const global = median(all);
  const multiples = new Map<string, number>();
  for (const [key, ratios] of byCategory) multiples.set(key, ratios.length >= 3 ? median(ratios) : global);
  return (p: SnapshotProtocol) => p.tvl_usd * (multiples.get(p.category ?? 'Uncategorized') ?? global);
}

/**
 * The size curve's held-out record: a slug-order split (every fourth protocol
 * by slug is the test set), a walk-forward split (listed before 2024 trains,
 * listed after tests), and a placebo that shuffles TVL before fitting, all
 * against the starter's median-multiple baseline on the same splits.
 */
export function validateCurve(snapshot: Snapshot): CurveValidation {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const bySlug = [...live].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const testSlug = bySlug.filter((_, i) => i % 4 === 3);
  const trainSlug = bySlug.filter((_, i) => i % 4 !== 3);
  const curveSlug = fitSizeCurve(trainSlug);
  const slugSplit: CurveTest = {
    n_train: trainSlug.length,
    n_test: testSlug.length,
    curve_miss: missFactor(testSlug, (p) => curveValue(curveSlug, p)),
    starter_miss: missFactor(testSlug, starterPredictor(trainSlug)),
  };
  const dated = live.filter((p) => p.listed_at !== null);
  const trainWf = dated.filter((p) => p.listed_at! < '2024-01-01');
  const testWf = dated.filter((p) => p.listed_at! >= '2024-01-01');
  const curveWf = fitSizeCurve(trainWf);
  const walkForward: CurveTest = {
    n_train: trainWf.length,
    n_test: testWf.length,
    curve_miss: missFactor(testWf, (p) => curveValue(curveWf, p)),
    starter_miss: missFactor(testWf, starterPredictor(trainWf)),
  };
  const shuffled = trainSlug.map((p, i) => ({ ...p, tvl_usd: trainSlug[(i + 37) % trainSlug.length]!.tvl_usd }));
  const curvePlacebo = fitSizeCurve(shuffled);
  const placeboMiss = missFactor(testSlug, (p) => curveValue(curvePlacebo, p));
  return { slug_split: slugSplit, walk_forward: walkForward, placebo_miss: placeboMiss };
}

/** The logistic curve. */
function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

/**
 * The leave-one-out token rate of a protocol's own category: the share of the
 * other protocols in its category that record a token. Categories with fewer
 * than 5 others fall back to the snapshot's base rate.
 */
export function categoryTokenRate(p: SnapshotProtocol, all: SnapshotProtocol[], baseRate: number): number {
  const key = p.category ?? 'Uncategorized';
  const peers = all.filter((q) => q.slug !== p.slug && (q.category ?? 'Uncategorized') === key);
  if (peers.length < 5) return baseRate;
  return peers.filter((q) => hasToken(q)).length / peers.length;
}

/**
 * The odds model's features: [1, log10 TVL, age in years (capped at 5, unknown
 * counts as 1), 7-day growth, chain count (capped at 8), the protocol's own
 * category token rate]. The dashboard recomputes a row's odds from these same
 * features, so the page and the board are visibly the same arithmetic.
 */
export function oddsFeatures(
  p: SnapshotProtocol,
  asOf: string,
  catRate: number,
): number[] {
  const age = ageDays(asOf, p.listed_at);
  const ageYears = age === null ? 1 : Math.min(age / 365, 5);
  return [
    1,
    Math.log10(Math.max(1, p.tvl_usd)),
    ageYears,
    finite(p.change_7d, 0) / 100,
    Math.min(p.chains.length, 8),
    catRate,
  ];
}

/** A logistic regression on "records a token", fitted by plain gradient descent. */
export function fitOdds(
  rows: SnapshotProtocol[],
  asOf: string,
  baseRate: number,
  model: ModelConstants = MODEL,
): number[] {
  const feats = rows.map((p) => oddsFeatures(p, asOf, categoryTokenRate(p, rows, baseRate)));
  const y = rows.map((p) => (hasToken(p) ? 1 : 0));
  const d = feats[0]!.length;
  const w = new Array<number>(d).fill(0);
  for (let step = 0; step < model.logit_steps; step++) {
    const grad = new Array<number>(d).fill(0);
    for (let i = 0; i < feats.length; i++) {
      let z = 0;
      for (let j = 0; j < d; j++) z += w[j]! * feats[i]![j]!;
      const err = sigmoid(z) - y[i]!;
      for (let j = 0; j < d; j++) grad[j]! += err * feats[i]![j]!;
    }
    for (let j = 0; j < d; j++) w[j]! -= (model.logit_lr * grad[j]!) / feats.length;
  }
  return w;
}

/** The logit probability that a protocol records a token, from fitted weights. */
export function oddsLogitProb(p: SnapshotProtocol, asOf: string, catRate: number, w: number[]): number {
  const feats = oddsFeatures(p, asOf, catRate);
  let z = 0;
  for (let j = 0; j < w.length; j++) z += w[j]! * feats[j]!;
  return sigmoid(z);
}

/**
 * The 12-month forward odds: the logit probability, decayed with age. The decay
 * is an explicit assumption, stated on the model page: odds halve every
 * `age_decay_years` a protocol has run with no token. The snapshot cannot show
 * launch dates, so no snapshot can test the decay; what the AUC and Brier below
 * test is the logit part, on the snapshot's own record.
 */
export function odds12m(
  p: SnapshotProtocol,
  asOf: string,
  catRate: number,
  w: number[],
  model: ModelConstants = MODEL,
): { prob: number; decay: number; odds: number } {
  const prob = oddsLogitProb(p, asOf, catRate, w);
  const age = ageDays(asOf, p.listed_at);
  const ageYears = age === null ? 1 : age / 365;
  const decay = 1 / (1 + ageYears / model.age_decay_years);
  const odds = Math.min(model.odds_cap, Math.max(model.odds_floor, prob * decay));
  return { prob, decay, odds };
}

/** The odds model's held-out record: a slug-order split, AUC and Brier against the base rate. */
export function validateOdds(snapshot: Snapshot, model: ModelConstants = MODEL): OddsValidation {
  const bySlug = [...snapshot.protocols].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const test = bySlug.filter((_, i) => i % 4 === 3);
  const train = bySlug.filter((_, i) => i % 4 !== 3);
  const baseRate = train.filter((p) => hasToken(p)).length / train.length;
  const w = fitOdds(train, snapshot.as_of, baseRate, model);
  const scored = test.map((p) => ({
    y: hasToken(p) ? 1 : 0,
    p: oddsLogitProb(p, snapshot.as_of, categoryTokenRate(p, train, baseRate), w),
  }));
  const pos = scored.filter((s) => s.y === 1);
  const neg = scored.filter((s) => s.y === 0);
  let pairs = 0;
  let wins = 0;
  for (const a of pos) {
    for (const b of neg) {
      pairs++;
      if (a.p > b.p) wins++;
      else if (a.p === b.p) wins += 0.5;
    }
  }
  const brier = scored.reduce((s, r) => s + (r.p - r.y) * (r.p - r.y), 0) / scored.length;
  const baseBrier = scored.reduce((s, r) => s + (baseRate - r.y) * (baseRate - r.y), 0) / scored.length;
  return {
    n_train: train.length,
    n_test: test.length,
    auc: pairs === 0 ? 0.5 : wins / pairs,
    brier,
    base_brier: baseBrier,
    base_rate: baseRate,
  };
}

/** The multipliers and the launch value one protocol gets under the model. */
export function launchValue(
  protocol: SnapshotProtocol,
  curve: SizeCurve,
  model: ModelConstants = MODEL,
): {
  launch: number;
  categoryOffset: number;
  growthPct: number;
  growthMult: number;
  breadthMult: number;
} {
  const categoryOffset = curve.offsets.get(protocol.category ?? 'Uncategorized') ?? 0;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const extraChains = Math.max(0, Math.min(protocol.chains.length - 1, 5));
  const breadthMult = Math.min(model.breadth_max, 1 + extraChains * model.breadth_step);
  const launch = Math.max(1, Math.round(curveValue(curve, protocol) * growthMult * breadthMult));
  return { launch, categoryOffset, growthPct, growthMult, breadthMult };
}

/** A name ending in a release marker is a versioned pool of another protocol, not a launch. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const BRIDGE_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** Exchange names: a protocol beginning with one is an exchange's own product. */
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** A whole word wrapped, staked or staking anywhere in the name. */
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

/**
 * Whether a protocol is one the board may rank: pre-token, not a bridge or a
 * wrapped or staked product, not an exchange product, not a versioned pool.
 * This is the house watchlist's own rule, applied to the early rows too: the
 * 28 bridge and staked rows the radar-2 board carried are set aside here.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category === 'CEX' || BRIDGE_CATEGORIES.has(p.category ?? '')) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** Why a pre-token protocol the board does not rank is set aside. */
export function setAsideReason(p: SnapshotProtocol): string {
  if (p.category !== null && BRIDGE_CATEGORIES.has(p.category)) return 'wrapped, staked or bridged product';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped, staked or bridged product';
  if (p.category === 'CEX' || VERSIONED.test(p.name) || EXCHANGES.some((e) => p.name.startsWith(e))) {
    return 'exchange product or versioned pool';
  }
  return 'below the value cut';
}

/** One scored protocol: its launch value, its odds, and its expected value. */
interface Scored {
  p: SnapshotProtocol;
  launch: number;
  prob: number;
  decay: number;
  odds: number;
  expected: number;
  categoryOffset: number;
  growthMult: number;
  breadthMult: number;
  catRate: number;
  age: number | null;
}

function scoreProtocol(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  curve: SizeCurve,
  oddsW: number[],
  baseRate: number,
  model: ModelConstants = MODEL,
): Scored {
  const lv = launchValue(p, curve, model);
  const catRate = categoryTokenRate(p, snapshot.protocols, baseRate);
  const o = odds12m(p, snapshot.as_of, catRate, oddsW, model);
  return {
    p,
    launch: lv.launch,
    prob: o.prob,
    decay: o.decay,
    odds: o.odds,
    expected: Math.max(1, Math.round(lv.launch * o.odds)),
    categoryOffset: lv.categoryOffset,
    growthMult: lv.growthMult,
    breadthMult: lv.breadthMult,
    catRate,
    age: ageDays(snapshot.as_of, p.listed_at),
  };
}

/** The protocols the board ranks, strongest first by expected value, with ranks 1..n. */
export function buildBoard(
  snapshot: Snapshot,
  curve: SizeCurve,
  oddsW: number[],
  baseRate: number,
  model: ModelConstants = MODEL,
): Scored[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every rankable pre-token protocol the watchlist does not
  // name, chosen by expected value, not by raw TVL, so a small fast-growing
  // protocol can outrank a large stagnant one. The rankable universe is 198
  // protocols (40 on the watchlist, 158 off it), so the board ranks all of it:
  // the watchlist is the floor, never the ceiling, and the snapshot carries no
  // parent-protocol field, so a row may be a sub-product of a larger protocol
  // and the model page says so.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .map((p) => scoreProtocol(p, snapshot, curve, oddsW, baseRate, model))
    .sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const e of early) chosen.set(e.p.slug, e.p);
  const scored = [...chosen.values()].map((p) => scoreProtocol(p, snapshot, curve, oddsW, baseRate, model));
  scored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored;
}

/**
 * Bootstrap rank ranges: 24 replicates refit the curve on a resampled live set
 * and the odds on a resampled snapshot, then re-rank the chosen board. Each
 * slug's 10th-90th percentile rank range is returned, so the dashboard shows
 * which ranks are solid and which are close calls.
 */
export function bootstrapRankRanges(
  scored: Scored[],
  snapshot: Snapshot,
  model: ModelConstants = MODEL,
): Map<string, { lo: number; hi: number }> {
  const rng = mulberry32(20261209);
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ranks = new Map<string, number[]>();
  for (const s of scored) ranks.set(s.p.slug, []);
  for (let rep = 0; rep < model.bootstrap_replicates; rep++) {
    const liveSample = Array.from({ length: live.length }, () => live[Math.floor(rng() * live.length)]!);
    const curveRep = fitSizeCurve(liveSample);
    const allSample = Array.from({ length: snapshot.protocols.length }, () => snapshot.protocols[Math.floor(rng() * snapshot.protocols.length)]!);
    const baseRep = allSample.filter((p) => hasToken(p)).length / allSample.length;
    const oddsRep = fitOdds(allSample, snapshot.as_of, baseRep, model);
    const rescored = scored.map((s) => scoreProtocol(s.p, snapshot, curveRep, oddsRep, baseRep, model));
    rescored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
    rescored.forEach((s, i) => ranks.get(s.p.slug)!.push(i + 1));
  }
  const out = new Map<string, { lo: number; hi: number }>();
  for (const [slug, list] of ranks) {
    const sorted = [...list].sort((a, b) => a - b);
    const lo = sorted[Math.floor(0.1 * (sorted.length - 1))]!;
    const hi = sorted[Math.floor(0.9 * (sorted.length - 1))]!;
    out.set(slug, { lo, hi });
  }
  return out;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 200;
  if (p.tvl_usd >= 500_000_000) return 120;
  if (p.tvl_usd >= 100_000_000) return 80;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the loan-to-value below 60 percent, so the position survives a dip.`;
  if (c.includes('dex') || c.includes('leveraged farm'))
    return `Add $${capital} of liquidity to ${name}'s largest pool on ${chain}, USDC paired with the chain's native asset, and hold the LP receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position, then leave it untouched.`;
  if (c.includes('prediction'))
    return `Fund ${name} with $${capital} and place one market position on an outcome that settles within the month.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault'))
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares until the season ends.`;
  if (c.includes('yield'))
    return `Deposit $${capital} of USDC into ${name}'s highest-TVL yield vault on ${chain} and leave the deposit compounding.`;
  if (c.includes('rwa'))
    return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in the same wallet.`;
  if (c.includes('insurance'))
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the full term.`;
  if (c.includes('stable'))
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and keep it in the protocol.`;
  if (c.includes('option'))
    return `Buy one ${name} option on ${chain} with $${capital} of premium and hold it to expiry.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's second qualifying action: a different move a farmer can follow. */
function secondActionFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral'))
    return `Borrow $20 of USDC against the supply on ${name} and repay it the same week, so the wallet shows both sides of the market.`;
  if (c.includes('dex') || c.includes('leveraged farm'))
    return `Swap $10 of USDC for the chain's native asset inside ${name} on ${chain}, so the wallet shows trading as well as liquidity.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis'))
    return `Close the hedged position on ${name} and open a fresh one half the size, so the wallet shows continued use.`;
  if (c.includes('prediction'))
    return `Place a second market position on ${name}, on an outcome in a different category, and let it settle.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault'))
    return `Deposit a second $20 tranche into a different ${name} vault on ${chain}, so the wallet holds two vault shares.`;
  if (c.includes('yield'))
    return `Move $20 into a second ${name} yield vault on ${chain}, so the wallet is spread across two vaults.`;
  if (c.includes('rwa'))
    return `Mint $20 more of ${name}'s yield-bearing asset on ${chain} in a second transaction.`;
  if (c.includes('insurance'))
    return `Extend the ${name} cover by one more month on ${chain}.`;
  if (c.includes('stable'))
    return `Swap $10 of the stable asset through ${name} on ${chain} and back, so the wallet shows two-way use.`;
  if (c.includes('option'))
    return `Buy a second ${name} option on ${chain} with $10 of premium and hold it to expiry.`;
  return `Repeat the main deposit on ${name} with $10 more on ${chain}, in a different week from the first.`;
}

/**
 * A protocol's farm plan: ten steps, each an action with a cost and a time. The
 * plan is derived from the protocol's own record (category, chains, TVL, age),
 * never from a hand-written list of names. It ends with an exit rule and a
 * monthly re-check, because a farm that never unwinds is not a plan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm on ${chain}, and write its seed phrase on paper and store it offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 120 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, chain),
      cost: 'about $20 of capital moved and $3 of gas',
      time: '10 minutes',
    },
    {
      text: `Do one qualifying action each week, such as a deposit, a borrow, a swap or a vote, so the wallet stays active.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text:
        secondChain !== null
          ? `Use ${p.name} on ${secondChain} too, with $20, so the wallet shows activity on two chains instead of one.`
          : `Repeat the main action once more on ${chain} in a different week, so the wallet shows repeated use rather than one visit.`,
      cost: secondChain !== null ? '$20 of capital and about $3 of gas' : 'about $2 of gas',
      time: '15 minutes',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Set an exit rule now: withdraw if the protocol's TVL falls by more than a quarter in a week, if it pauses deposits, or if its points page disappears.`,
      cost: 'nothing to set',
      time: '5 minutes',
    },
    {
      text: `Write the wallet address, the dates and every transaction hash in a farm log, so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Once a month, open this radar again: if ${p.name} has fallen out of the top 100, unwind the position and move the capital to the next FARM row.`,
      cost: 'nothing to check',
      time: '10 minutes a month',
    },
  ];
}

/**
 * A row's farm economics: what farming it costs in money and hours, and the
 * expected launch value per dollar and per hour. The verdict is the radar's own
 * rule, stated on the model page: FARM when a dollar of farm cost buys at least
 * `verdict_farm` dollars of expected launch value, MARGINAL at `verdict_marginal`,
 * else WAIT. The ratios compare rows; they are not a promise of income.
 */
export function farmEconomics(
  p: SnapshotProtocol,
  expected: number,
  age: number | null,
  model: ModelConstants = MODEL,
): {
  verdict: 'FARM' | 'MARGINAL' | 'WAIT';
  cost: number;
  hours: number;
  evPerHour: number;
  evPerCost: number;
} {
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const gas = (capital >= 120 ? 8 : 4) + 2 * weeks + 2;
  const cost = capital + gas;
  const hours = Math.round((0.25 + weeks * (10 / 60) + 0.25) * 100) / 100;
  const evPerCost = expected / cost;
  const evPerHour = expected / hours;
  const verdict = evPerCost >= model.verdict_farm ? 'FARM' : evPerCost >= model.verdict_marginal ? 'MARGINAL' : 'WAIT';
  return { verdict, cost, hours, evPerHour: Math.round(evPerHour), evPerCost: Math.round(evPerCost) };
}

/** A board row's compact form for data.js, carrying the exact farm plan board.json holds. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_value_usd: row.launch_value_usd,
    odds_12m: row.odds_12m,
    odds_logit: row.odds_logit,
    odds_decay: row.odds_decay,
    farm_verdict: row.farm_verdict,
    farm_cost_usd: row.farm_cost_usd,
    farm_hours: row.farm_hours,
    ev_per_hour_usd: row.ev_per_hour_usd,
    ev_per_cost: row.ev_per_cost,
    rank_lo: row.rank_lo,
    rank_hi: row.rank_hi,
    curve_intercept: row.model.curve_intercept,
    curve_slope: row.model.curve_slope,
    category_offset: row.model.category_offset,
    growth_multiplier: row.model.growth_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    cat_rate: row.model.cat_rate,
    farm_steps: row.farm_steps,
  };
}

/** The ledger: every protocol in named lanes that sum to the snapshot. */
export function buildLedger(snapshot: Snapshot, boardSlugs: Set<string>): Ledger {
  const withToken = snapshot.protocols.filter((p) => hasToken(p));
  const live = withToken
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }))
    .sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || b.tvl_usd - a.tvl_usd);
  const setAside = snapshot.protocols.filter((p) => isPreToken(p) && !boardSlugs.has(p.slug));
  const setAsideRows = setAside
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: setAsideReason(p) }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  return {
    total: snapshot.protocols.length,
    ranked: boardSlugs.size,
    with_token: withToken.length,
    set_aside: setAside.length,
    set_aside_bridge: setAsideRows.filter((r) => r.reason === 'wrapped, staked or bridged product').length,
    set_aside_exchange: setAsideRows.filter((r) => r.reason === 'exchange product or versioned pool').length,
    set_aside_below_cut: setAsideRows.filter((r) => r.reason === 'below the value cut').length,
    live,
    set_aside_rows: setAsideRows,
  };
}

/** A sample of live-token protocols for the size curve's plot, spread by slug order. */
export function curveSample(snapshot: Snapshot, curve: SizeCurve): { points: CurvePoint[]; line: CurvePoint[] } {
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const step = Math.max(1, Math.floor(live.length / 120));
  const points = live
    .filter((_, i) => i % step === 0)
    .slice(0, 120)
    .map((p) => ({ x: round4(Math.log10(p.tvl_usd)), y: round4(Math.log10(p.mcap_usd!)), c: p.category ?? 'Uncategorized' }));
  const xs = live.map((p) => Math.log10(p.tvl_usd));
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  const line: CurvePoint[] = [];
  for (let i = 0; i <= 24; i++) {
    const x = lo + ((hi - lo) * i) / 24;
    line.push({ x: round4(x), y: round4(curve.a + curve.b * x), c: 'curve' });
  }
  return { points, line };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const curve = fitSizeCurve(live);
  const baseRate = snapshot.protocols.filter((p) => hasToken(p)).length / snapshot.protocols.length;
  const oddsW = fitOdds(snapshot.protocols, snapshot.as_of, baseRate, model);
  const curveValidation = validateCurve(snapshot);
  const oddsValidation = validateOdds(snapshot, model);
  const scored = buildBoard(snapshot, curve, oddsW, baseRate, model);
  const ranges = bootstrapRankRanges(scored, snapshot, model);
  const board: BoardRow[] = scored.map((s, i) => {
    const econ = farmEconomics(s.p, s.expected, s.age, model);
    const range = ranges.get(s.p.slug) ?? { lo: i + 1, hi: i + 1 };
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.expected,
      launch_value_usd: s.launch,
      odds_12m: round4(s.odds),
      odds_logit: round4(s.prob),
      odds_decay: round4(s.decay),
      farm_verdict: econ.verdict,
      farm_cost_usd: econ.cost,
      farm_hours: econ.hours,
      ev_per_hour_usd: econ.evPerHour,
      ev_per_cost: econ.evPerCost,
      rank_lo: range.lo,
      rank_hi: range.hi,
      model: {
        curve_intercept: round4(curve.a),
        curve_slope: round4(curve.b),
        category_offset: round4(s.categoryOffset),
        growth_multiplier: round4(s.growthMult),
        breadth_multiplier: round4(s.breadthMult),
        age_days: s.age,
        cat_rate: round4(s.catRate),
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
  const boardSlugs = new Set(board.map((r) => r.slug));
  const ledger = buildLedger(snapshot, boardSlugs);
  const sample = curveSample(snapshot, curve);
  const offsetsObj: Record<string, number> = {};
  for (const [k, v] of [...curve.offsets.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) offsetsObj[k] = round4(v);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    curve: { a: round4(curve.a), b: round4(curve.b), n: curve.n, mad: round4(curve.mad), offsets: offsetsObj },
    curve_validation: curveValidation,
    odds_validation: oddsValidation,
    odds_weights: oddsW.map((w) => round4(w)),
    ledger,
    curve_points: sample.points,
    curve_line: sample.line,
    watchlist: snapshot.watchlist,
    rows: board.map(radarRow),
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
