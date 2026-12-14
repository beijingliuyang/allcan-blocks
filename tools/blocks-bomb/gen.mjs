// Generate training data for the bomb model:
//   node tools/blocks-bomb/gen.mjs <out.json> [gamesPerLevel=1000] [sample.json]
// The output is deterministic: rows are sorted by game seed and step, so the same command gives the same file on any
// machine, whatever the number of cores (set WORKERS to override the thread count). With a third argument it also
// writes a small readable sample (about 1,000 rows, every n-th row) for people browsing the repository.
// Plays simulated games (each level, board sizes 5–12 × 5–12 picked at random, players of mixed skill), and at every 3rd step measures how much an extra
// bomb is worth over the next 10 steps (sim.mjs: bombValue). While collecting, bombs are handed out at random
// (8% a step, respecting the cooldown and cap) so states with bombs in hand are covered too.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { newGame, step, rng, bombValue } from "./sim.mjs";
import { bombFeatures, BOMB_CAP, BOMB_FEATURES } from "../../src/lib/blocks/engine.js";

const LEVELS = ["easy", "normal", "hard"], EPS = [0, 0.1, 0.25, 0.5];
const K = 6, EVERY = 3, MAX_STEPS = 400;

function playAndSample(level, gameSeed) {
  const r = rng(gameSeed), eps = EPS[gameSeed % EPS.length];
  const R = 5 + Math.floor(r() * 8), C = 5 + Math.floor(r() * 8);
  const g = newGame(level, R, C, r, eps), rows = [];
  while (!g.dead && g.steps < MAX_STEPS) {
    if (g.steps % EVERY === 0) {
      rows.push({ seed: gameSeed, step: g.steps, level, eps, size: R + "x" + C, x: bombFeatures(g.board, g.hand, g), v: bombValue(g, K, gameSeed * 1000 + g.steps) });
    }
    if (g.bombs < BOMB_CAP && g.sinceBomb >= 10 && r() < 0.08) { g.bombs++; g.sinceBomb = 0; }
    step(g, r);
  }
  return rows;
}

if (isMainThread) {
  const out = process.argv[2], per = Number(process.argv[3] || 1000), samplePath = process.argv[4];
  const jobs = LEVELS.flatMap((level, li) => Array.from({ length: per }, (_, i) => ({ level, seed: 1 + li * 100000 + i })));
  const n = Number(process.env.WORKERS) || cpus().length, chunks = Array.from({ length: n }, (_, w) => jobs.filter((_, i) => i % n === w));
  const t0 = Date.now();
  const parts = await Promise.all(chunks.map((c) => new Promise((res, rej) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: c });
    wk.on("message", res); wk.on("error", rej);
  })));
  const rows = parts.flat().sort((a, b) => a.seed - b.seed || a.step - b.step);
  writeFileSync(out, JSON.stringify(rows));
  if (samplePath) {
    const stride = Math.max(1, Math.floor(rows.length / 1000));
    const r4 = (v) => Math.round(v * 1e4) / 1e4;
    const pick = rows.filter((_, i) => i % stride === 0).map((r) => ({ ...r, x: r.x.map(r4), v: r4(r.v), label: r.v > 30 ? 1 : 0 }));
    writeFileSync(samplePath, JSON.stringify({
      about: "Every " + stride + "th row of the bomb-model training data (" + rows.length + " rows from " + jobs.length + " games). " +
        "x = features (names below), v = how much an extra bomb is worth over the next 10 steps (dying costs 1000, otherwise points), " +
        "label = v > 30. Regenerate the full set with: node tools/blocks-bomb/gen.mjs data.json " + per,
      features: BOMB_FEATURES,
      rows: pick,
    }, null, 0).replace(/},{/g, "},\n{"));
    console.log(`sample: ${pick.length} rows -> ${samplePath}`);
  }
  console.log(`${rows.length} samples from ${jobs.length} games in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`);
} else {
  parentPort.postMessage(workerData.flatMap((j) => playAndSample(j.level, j.seed)));
}
