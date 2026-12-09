# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/UntaDotMy/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/UntaDotMy/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks every pre-token protocol in a sealed DefiLlama snapshot by expected launch value: the launch value its own numbers imply, times its 12-month odds of a token. The launch value comes from a Huber size curve fitted on the snapshot's live-token protocols (log market cap against log TVL, with a per-category offset), multiplied by the protocol's seven-day TVL growth and its chain breadth. The odds come from a logistic regression on all 758 protocols, decayed with age because a protocol that has waited years without launching is less likely to launch next year. Both halves are tested held-out before the board is written: the curve misses by ×3.07 on a slug-order split and ×3.38 walk-forward (the starter's median-multiple baseline misses ×4.31 and ×5.16), and the odds score AUC 0.670 with Brier 0.225 against a base rate of 0.245. No protocol name is ever special-cased. The board ranks the whole rankable universe of 198 protocols: the 40-protocol watchlist is the floor, and 158 more are added by expected value. A ledger accounts for all 758 protocols: 198 ranked, 416 already recording a token, 144 set aside with reasons. Each ranked row carries a 10-step farm plan with costs and times, a FARM / MARGINAL / WAIT verdict from its expected value per farm dollar, and a bootstrap rank range from 24 refits.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
```

Node 22 or later, standard library only. The program reads the snapshot, writes the ranked board to `board.json`, the dashboard's data to `data.js`, copies `dashboard/` and `screenshots/` to the output directory, and writes `dossier.json` with the vendored make.fun library.

---

<sub>Entered on [make.fun](https://make.fun/?ref=token-radar&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
