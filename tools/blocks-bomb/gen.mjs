// Generate training data for the bomb model: node tools/blocks-bomb/gen.mjs <out.json> [gamesPerLevel=1000]
// Plays simulated games (each level, board sizes 5–12 × 5–12 picked at random, players of mixed skill), and at every 3rd step measures how much an extra
// bomb is worth over the next 10 steps (sim.mjs: bombValue). While collecting, bombs are handed out at random
// (8% a step, respecting the cooldown and cap) so states with bombs in hand are covered too.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { newGame, step, rng, bombValue } from "./sim.mjs";
import { bombFeatures, BOMB_CAP } from "../../src/lib/blocks/engine.js";

const LEVELS = ["easy", "normal", "hard"], EPS = [0, 0.1, 0.25, 0.5];
const K = 6, EVERY = 3, MAX_STEPS = 400;

function playAndSample(level, gameSeed) {
  const r = rng(gameSeed), eps = EPS[gameSeed % EPS.length];
  const R = 5 + Math.floor(r() * 8), C = 5 + Math.floor(r() * 8);
  const g = newGame(level, R, C, r, eps), rows = [];
  while (!g.dead && g.steps < MAX_STEPS) {
    if (g.steps % EVERY === 0) {
      rows.push({ x: bombFeatures(g.board, g.hand, g), v: bombValue(g, K, gameSeed * 1000 + g.steps), level, eps, size: R + "x" + C });
    }
    if (g.bombs < BOMB_CAP && g.sinceBomb >= 10 && r() < 0.08) { g.bombs++; g.sinceBomb = 0; }
    step(g, r);
  }
  return rows;
}

if (isMainThread) {
  const out = process.argv[2], per = Number(process.argv[3] || 1000);
  const jobs = LEVELS.flatMap((level, li) => Array.from({ length: per }, (_, i) => ({ level, seed: 1 + li * 100000 + i })));
  const n = cpus().length, chunks = Array.from({ length: n }, (_, w) => jobs.filter((_, i) => i % n === w));
  const t0 = Date.now();
  const parts = await Promise.all(chunks.map((c) => new Promise((res, rej) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: c });
    wk.on("message", res); wk.on("error", rej);
  })));
  const rows = parts.flat();
  writeFileSync(out, JSON.stringify(rows));
  console.log(`${rows.length} samples from ${jobs.length} games in ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`);
} else {
  parentPort.postMessage(workerData.flatMap((j) => playAndSample(j.level, j.seed)));
}
