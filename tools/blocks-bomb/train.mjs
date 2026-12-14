// Train the bomb model: node tools/blocks-bomb/train.mjs <data.json> <model.json>
// Label = 1 when an extra bomb is worth more than MARGIN over the next 10 steps (dying costs 1000, otherwise the
// points scored count). Logistic regression fitted with Newton's method (IRLS) and a small L2 penalty on
// standardised features, then mapped back to raw-feature weights so the engine computes bias + w·x directly.
import { readFileSync, writeFileSync } from "node:fs";
import { BOMB_FEATURES } from "../../src/lib/blocks/engine.js";

export const MARGIN = 30;
const [dataPath, outPath] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(dataPath, "utf8"));
const n = rows.length, d = BOMB_FEATURES.length;
const y = rows.map((r) => (r.v > MARGIN ? 1 : 0));

// shuffle (seeded) and split 80/20
let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const idx = [...Array(n).keys()]; for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
const cut = Math.floor(n * 0.8), tr = idx.slice(0, cut), te = idx.slice(cut);

const mean = Array(d).fill(0), sd = Array(d).fill(0);
for (const i of tr) rows[i].x.forEach((v, k) => (mean[k] += v / tr.length));
for (const i of tr) rows[i].x.forEach((v, k) => (sd[k] += (v - mean[k]) ** 2 / tr.length));
for (let k = 0; k < d; k++) sd[k] = Math.sqrt(sd[k]) || 1;
const z = (x) => [1, ...x.map((v, k) => (v - mean[k]) / sd[k])];

function solve(A, b) {   // Gaussian elimination
  const m = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < m; c++) {
    let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < m; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[m] / r[i]);
}
const sig = (t) => 1 / (1 + Math.exp(-t));
let w = Array(d + 1).fill(0);
const L2 = 1e-3 * tr.length;
for (let it = 0; it < 25; it++) {
  const H = Array.from({ length: d + 1 }, () => Array(d + 1).fill(0)), g = Array(d + 1).fill(0);
  for (const i of tr) {
    const x = z(rows[i].x), p = sig(x.reduce((a, v, k) => a + v * w[k], 0)), s = p * (1 - p);
    for (let a = 0; a <= d; a++) { g[a] += (p - y[i]) * x[a]; for (let b = 0; b <= d; b++) H[a][b] += s * x[a] * x[b]; }
  }
  for (let a = 1; a <= d; a++) { g[a] += L2 * w[a]; H[a][a] += L2; }
  const delta = solve(H, g);
  w = w.map((v, k) => v - delta[k]);
  if (Math.max(...delta.map(Math.abs)) < 1e-6) break;
}
const prob = (x) => sig(z(x).reduce((a, v, k) => a + v * w[k], 0));

function auc(ids) {
  const s = ids.map((i) => [prob(rows[i].x), y[i]]).sort((a, b) => a[0] - b[0]);
  let pos = 0, rank = 0, sum = 0; s.forEach(([, l], r) => { if (l) { pos++; sum += r + 1; } });
  const neg = s.length - pos; return (sum - pos * (pos + 1) / 2) / (pos * neg);
}
const logloss = (ids) => -ids.reduce((a, i) => { const p = Math.min(1 - 1e-9, Math.max(1e-9, prob(rows[i].x))); return a + (y[i] ? Math.log(p) : Math.log(1 - p)); }, 0) / ids.length;
const base = tr.reduce((a, i) => a + y[i], 0) / tr.length;
const baseLL = (ids) => -ids.reduce((a, i) => a + (y[i] ? Math.log(base) : Math.log(1 - base)), 0) / ids.length;

// back to raw features: z = b0 + Σ wk (x - m)/s  ->  bias = b0 - Σ wk m/s, weight = wk / s
const weights = BOMB_FEATURES.map((_, k) => w[k + 1] / sd[k]);
const bias = w[0] - BOMB_FEATURES.reduce((a, _, k) => a + w[k + 1] * mean[k] / sd[k], 0);
console.log(`samples ${n} (train ${tr.length}, test ${te.length}); label rate ${(100 * base).toFixed(1)}% (value > ${MARGIN})`);
console.log(`test AUC ${auc(te).toFixed(3)} · log loss ${logloss(te).toFixed(3)} vs ${baseLL(te).toFixed(3)} for a constant guess`);
console.log("standardised weights (bigger = more important):");
BOMB_FEATURES.forEach((f, k) => console.log(`  ${f.padEnd(11)} ${w[k + 1] >= 0 ? "+" : ""}${w[k + 1].toFixed(3)}`));
writeFileSync(outPath, JSON.stringify({ bias, weights, features: BOMB_FEATURES, margin: MARGIN, trainedOn: n, testAUC: +auc(te).toFixed(3) }, null, 2));
console.log("model ->", outPath);
