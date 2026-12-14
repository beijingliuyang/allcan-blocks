// Evaluate the chosen bomb policy on full games: SIZE=8x8 node tools/blocks-bomb/eval.mjs <model.json> [games per level=300]
// For each level, no bombs vs the model (cut-offs + cooldowns from the model file): share of games over within 20 steps, median steps / score, games that reach the
// step cap (MAX), bombs given and used per game. Players: the same skill mix as training. Same seeds for every policy.
import { readFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { newGame, step, rng } from "./sim.mjs";
import { shouldGiveBomb } from "../../src/lib/blocks/engine.js";

const EPS = [0, 0.1, 0.25, 0.5], MAX = 1000;
const [ROWS, COLS] = (process.env.SIZE || "8x8").split("x").map(Number);   // SIZE=12x12 node eval.mjs ...
function play(level, seed, model) {
  const r = rng(seed), g = newGame(level, ROWS, COLS, r, EPS[seed % EPS.length]);
  let given = 0, startBombs = 0, usedBefore = 0;
  while (!g.dead && g.steps < MAX) {
    if (model && shouldGiveBomb(g.board, g.hand, g, model)) { g.bombs++; g.sinceBomb = 0; given++; }
    step(g, r);
  }
  return { steps: g.steps, score: g.score, given, capped: g.steps >= MAX, eps: g.eps };
}
if (isMainThread) {
  const model = JSON.parse(readFileSync(process.argv[2], "utf8")), per = Number(process.argv[3] || 300);
  const policies = [["no bombs", null], ["chosen", model]];
  const jobs = [];
  for (const level of ["easy", "normal", "hard"]) for (const [name, m] of policies) for (let i = 0; i < per; i++) jobs.push({ level, name, m, seed: 500000 + i });
  const n = cpus().length;
  const parts = await Promise.all(Array.from({ length: n }, (_, w) => new Promise((res, rej) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, i) => i % n === w) });
    wk.on("message", res); wk.on("error", rej);
  })));
  const res = parts.flat();
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  console.log("level   policy     ≤20 steps  median steps  median score  p90 score  reach cap  bombs/game");
  for (const level of ["easy", "normal", "hard"]) for (const [name] of policies) {
    const g = res.filter((x) => x.level === level && x.name === name);
    const pct = (f) => (100 * g.filter(f).length / g.length).toFixed(0).padStart(3) + "%";
    const sc = g.map((x) => x.score).sort((a, b) => a - b);
    console.log(`${level.padEnd(7)} ${name.padEnd(10)} ${pct((x) => x.steps <= 20).padStart(9)}  ${String(med(g.map((x) => x.steps))).padStart(12)}  ${String(med(sc)).padStart(12)}  ${String(sc[Math.floor(sc.length * 0.9)]).padStart(9)}  ${pct((x) => x.capped).padStart(9)}  ${(g.reduce((a, x) => a + x.given, 0) / g.length).toFixed(1).padStart(10)}`);
  }
} else {
  parentPort.postMessage(workerData.map((j) => ({ level: j.level, name: j.name, ...play(j.level, j.seed, j.m) })));
}
