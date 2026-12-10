// Token Radar's entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, writes the dashboard's data beside it as data.js, copies this
// repository's dashboard/ and screenshots/ to /output, and writes /output/dossier.json
// with buildDossier from vendor/makefun-board.ts.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));

/**
 * Fail fast when a dashboard file names a network address. The gate refuses any
 * http:// or https:// address in an HTML attribute, a style body, an inline script
 * import, a CSS file or a JavaScript import, so the entry checks its own page
 * before it writes the dossier. This entry carries no URL in its dashboard at all.
 */
function dashboardNetworkIssue(dir: string): string | null {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isFile()) continue;
    const text = readFileSync(path, 'utf8');
    if (text.includes('http://') || text.includes('https://')) return `dashboard/${name} names a network address`;
  }
  return null;
}
const networkIssue = dashboardNetworkIssue(join(out, 'dashboard'));
if (networkIssue !== null) {
  process.stderr.write(`token radar: ${networkIssue}: the dashboard must render with no network\n`);
  process.exit(1);
}

const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.ledger.with_token} with a token, ${radar.ledger.set_aside} set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n` +
    `token radar: top 5: ${board
      .slice(0, 5)
      .map((r) => `#${r.rank} ${r.slug} $${r.implied_value_usd.toLocaleString('en-US')} (launch $${r.launch_value_usd.toLocaleString('en-US')} x lifetime odds ${r.odds_lifetime})`)
      .join(', ')}\n` +
    `token radar: size curve log10(mcap) = ${radar.curve.a} + ${radar.curve.b} * log10(TVL), dated n=${radar.curve.n}; slug split miss x${radar.curve_validation.slug_split.curve_miss.toFixed(2)} vs starter x${radar.curve_validation.slug_split.starter_miss.toFixed(2)}, walk-forward x${radar.curve_validation.walk_forward.curve_miss.toFixed(2)} vs starter x${radar.curve_validation.walk_forward.starter_miss.toFixed(2)}, walk-forward 3-cutoff mean x${radar.curve_validation.walk_forward_multi.mean.toFixed(2)}, LOO x${radar.curve_validation.loo.curve_miss.toFixed(2)} vs starter x${radar.curve_validation.loo.starter_miss.toFixed(2)}, placebos TVL x${radar.curve_validation.placebo_miss.toFixed(2)} category x${radar.curve_validation.placebo_category_miss.toFixed(2)}\n` +
    `token radar: ensemble odds (TabPFN-distilled student, 5 nets, ${radar.odds_validation.n_features} features, reference logistic lam=[${radar.odds_validation.lam.join(',')}]): slug AUC ${radar.odds_validation.slug_split.auc.toFixed(3)} Brier ${radar.odds_validation.slug_split.brier.toFixed(3)} (base ${radar.odds_validation.slug_split.base_brier.toFixed(3)}), 4-fold CV AUC ${radar.odds_validation.cv4.auc.toFixed(3)} Brier ${radar.odds_validation.cv4.brier.toFixed(3)}, walk-forward AUC ${radar.odds_validation.walk_forward.auc.toFixed(3)} Brier ${radar.odds_validation.walk_forward.brier.toFixed(3)}, walk-forward std AUC ${radar.odds_validation.walk_forward_std.auc.toFixed(3)} Brier ${radar.odds_validation.walk_forward_std.brier.toFixed(3)}, random holdout AUC ${radar.odds_validation.random_holdout.auc.toFixed(3)} Brier ${radar.odds_validation.random_holdout.brier.toFixed(3)}, placebos AUC ${radar.odds_validation.placebo_label_auc.toFixed(3)}/${radar.odds_validation.placebo_feature_auc.toFixed(3)}; conformal 80% coverage ${(radar.conformal.coverage80 * 100).toFixed(0)}% (n=${radar.conformal.n_test}); verdicts FARM ${board.filter((r) => r.farm_verdict === 'FARM').length}, MARGINAL ${board.filter((r) => r.farm_verdict === 'MARGINAL').length}, WAIT ${board.filter((r) => r.farm_verdict === 'WAIT').length}\n`,
);
