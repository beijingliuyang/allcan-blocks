// Tune dealing (DEAL_TUNING: easy opening, helpful deals, big-piece mix) so each level's score distribution hits
// target quantiles on 8×8 with the usual mix of simulated players (greedy to careless), scoring unchanged.
//   node tools/blocks-bomb/tune-difficulty.mjs eval [games=400]      quantiles for the current DEAL_TUNING
//   node tools/blocks-bomb/tune-difficulty.mjs search [games=300]    grid search per level: helpful / bigScale / opening
// Guardrails reported: games over within 50 steps, games reaching the step cap, level order per kind of player.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { newGame, step, rng } from "./sim.mjs";
import { shouldGiveBomb, DEAL_TUNING, setDealTuning } from "../../src/lib/blocks/engine.js";

export const TARGETS = {
  easy:   { p25: 1000, p50: 2000, p75: 5000, p95: 10000 },
  normal: { p25: 500,  p50: 1000, p75: 2500, p95: 5000 },
  hard:   { p25: 250,  p50: 500,  p75: 1000, p95: 2500 },
};
const LEVELS = ["easy", "normal", "hard"], EPS = [0, 0.1, 0.25, 0.5], MAX = 3000;

function play(level, seed, tuning) {
  setDealTuning(tuning);
  const r = rng(seed), g = newGame(level, 8, 8, r, EPS[seed % EPS.length]);
  while (!g.dead && g.steps < MAX) {
    if (shouldGiveBomb(g.board, g.hand, g)) { g.bombs++; g.sinceBomb = 0; }
    step(g, r);
  }
  return { score: g.score, steps: g.steps, capped: g.steps >= MAX, eps: g.eps };
}

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
export function summarize(games) {
  const sc = games.map((g) => g.score);
  return {
    p25: q(sc, 0.25), p50: q(sc, 0.5), p75: q(sc, 0.75), p95: q(sc, 0.95),
    steps50: q(games.map((g) => g.steps), 0.5),
    early: games.filter((g) => g.steps <= 50).length / games.length,
    capped: games.filter((g) => g.capped).length / games.length,
    bySkill: EPS.map((e) => q(games.filter((g) => g.eps === e).map((g) => g.score), 0.5)),
  };
}
/** Squared error of log quantiles against the targets. */
export const loss = (s, t) => ["p25", "p50", "p75", "p95"].reduce((a, k) => a + Math.log(s[k] / t[k]) ** 2, 0);

// run cells = [{ key, level, tuning }] × `per` seeded games on all cores
export async function run(cells, per) {
  const base = process.env.SEED_BASE ? Number(process.env.SEED_BASE) : 300000;   // eval on fresh seeds: SEED_BASE=700000
  const jobs = cells.flatMap((c) => Array.from({ length: per }, (_, i) => ({ ...c, seed: base + i })));
  const n = cpus().length;
  const parts = await Promise.all(Array.from({ length: n }, (_, w) => new Promise((res, rej) => {
    const wk = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, i) => i % n === w) });
    wk.on("message", res); wk.on("error", rej);
  })));
  const by = {};
  for (const x of parts.flat()) (by[x.key] ||= []).push(x);
  return by;
}

const fmt = (s, t) => ["p25", "p50", "p75", "p95"].map((k) => `${k} ${String(s[k]).padStart(5)} (${t[k]})`).join("  ");

if (isMainThread) {
  const mode = process.argv[2] || "eval", per = Number(process.argv[3] || (mode === "search" ? 300 : 400));
  const t0 = Date.now();
  if (mode === "eval") {
    const by = await run(LEVELS.map((level) => ({ key: level, level, tuning: DEAL_TUNING })), per);
    for (const level of LEVELS) {
      const s = summarize(by[level]);
      console.log(`${level.padEnd(6)} ${fmt(s, TARGETS[level])} | median steps ${s.steps50} | ≤50 steps ${(100 * s.early).toFixed(0)}% | cap ${(100 * s.capped).toFixed(0)}% | by skill ${s.bySkill.join("/")} | loss ${loss(s, TARGETS[level]).toFixed(2)}`);
    }
  } else {
    const H = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9], B = [0.3, 0.6, 1, 2, 3], E = [0, 30, 60, 100, 140];   // E: opening end
    const cells = [];
    for (const level of LEVELS) for (const h of H) for (const b of B) for (const e of E) {
      const tuning = structuredClone(DEAL_TUNING);
      tuning.level[level] = { helpful: h, bigScale: b, openingFull: Math.round(e / 2), openingEnd: e };
      cells.push({ key: `${level}|${h}|${b}|${e}`, level, tuning });
    }
    const by = await run(cells, per);
    const best = {};
    for (const level of LEVELS) {
      const rows = H.flatMap((h) => B.flatMap((b) => E.map((e) => { const s = summarize(by[`${level}|${h}|${b}|${e}`]); return { h, b, e, s, l: loss(s, TARGETS[level]) }; })))
        .filter((r) => r.s.capped <= 0.05).sort((a, b) => a.l - b.l);
      best[level] = rows[0];
      console.log(`\\n${level}: best 5 (helpful, bigScale)`);
      for (const r of rows.slice(0, 5)) console.log(`  ${r.h} / ${r.b}  loss ${r.l.toFixed(3)}  ${fmt(r.s, TARGETS[level])}  steps ${r.s.steps50}  ≤50 ${(100 * r.s.early).toFixed(0)}%  cap ${(100 * r.s.capped).toFixed(0)}%`);
    }
    console.log("\\nbest:", JSON.stringify(Object.fromEntries(LEVELS.map((l) => [l, { helpful: best[l].h, bigScale: best[l].b, openingFull: Math.round(best[l].e / 2), openingEnd: best[l].e }]))));
  }
  console.log(`(${per} games per setting, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
} else {
  parentPort.postMessage(workerData.map((j) => ({ key: j.key, ...play(j.level, j.seed, j.tuning) })));
}
