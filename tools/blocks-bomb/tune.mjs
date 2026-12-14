// Pick the bomb cut-offs (per board-size group) and cooldowns (per level):
//   node tools/blocks-bomb/tune.mjs <model.json> [games=400]
// The "trouble" score is the model's log-odds without its level terms, so the same states count as trouble on
// every level; levels differ only in the cooldown.
// 1. Cut-off per size group, tuned on easy with a 10-step cooldown: the most generous cut-off that keeps bombs a
//    rescue, not a way to make games endless:
//      - games reaching the step cap rise by at most 3 percentage points over no bombs (all players), and for the
//        greedy (best) player stay at most max(5%, its no-bomb rate + 3 points);
//      - the median game stays within 3.5 × its no-bomb length.
// 2. Cooldown for normal, then hard: the shortest one (not shorter than the level before) that meets the same limits
//    in every size group and keeps the levels in order: for every kind of player, the median score on normal is at
//    most easy's, and on hard at most normal's.
// Same seeded games for every policy. Writes cut and cooldown into the model file.
import { readFileSync, writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { cpus } from "node:os";
import { newGame, step, rng } from "./sim.mjs";
import { shouldGiveBomb } from "../../src/lib/blocks/engine.js";

const EPS = [0, 0.1, 0.25, 0.5], MAX = 1000, CAP_SLACK = 0.03, STEP_RATIO = 3.5;
const PROBS = [0.8, 0.85, 0.88, 0.9, 0.92, 0.94, 0.95, 0.96, 0.97, 0.98, 0.99];   // candidate cut-offs, as easy-level probabilities
const COOLDOWNS = [10, 12, 15, 20, 25, 30, 40, 50];
const LEVELS = ["easy", "normal", "hard"];
const SIZES = [];
for (let r = 5; r <= 12; r++) for (let c = 5; c <= 12; c++) SIZES.push([r, c]);
const groupOf = ([r, c]) => (r * c <= 36 ? "small" : r * c >= 100 ? "large" : "medium");
const GROUPS = ["small", "medium", "large"];

function play(level, size, seed, policy) {
  const r = rng(seed), g = newGame(level, size[0], size[1], r, EPS[seed % EPS.length]);
  let given = 0;
  while (!g.dead && g.steps < MAX) {
    if (policy && shouldGiveBomb(g.board, g.hand, g, policy)) { g.bombs++; g.sinceBomb = 0; given++; }
    step(g, r);
  }
  return { steps: g.steps, capped: g.steps >= MAX, given, score: g.score, eps: g.eps };
}

if (isMainThread) {
  const path = process.argv[2], per = Number(process.argv[3] || 400);
  const model = JSON.parse(readFileSync(path, "utf8"));
  const n = cpus().length, t0 = Date.now();
  const sizesOf = (gname) => SIZES.filter((s) => groupOf(s) === gname);
  // run many (key, level, group, policy) cells, `per` seeded games each, on all cores
  async function run(cells) {
    const jobs = [];
    for (const c of cells) { const sizes = sizesOf(c.group); for (let i = 0; i < per; i++) { const seed = 900000 + i; jobs.push({ ...c, seed, size: sizes[seed % sizes.length] }); } }
    jobs.sort((a, b) => b.size[0] * b.size[1] - a.size[0] * a.size[1]);
    const parts = await Promise.all(Array.from({ length: n }, (_, w) => new Promise((res, rej) => {
      const wk = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, i) => i % n === w) });
      wk.on("message", res); wk.on("error", rej);
    })));
    const by = {};
    for (const x of parts.flat()) (by[x.key] ||= []).push(x);
    return by;
  }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const stats = (gs) => {
    const g0 = gs.filter((x) => x.eps === 0);
    return {
      early: gs.filter((x) => x.steps <= 20).length / gs.length, med: med(gs.map((x) => x.steps)),
      cap: gs.filter((x) => x.capped).length / gs.length, capGreedy: g0.filter((x) => x.capped).length / g0.length,
      bombs: gs.reduce((a, x) => a + x.given, 0) / gs.length,
      scoreBySkill: EPS.map((e) => med(gs.filter((x) => x.eps === e).map((x) => x.score))),
    };
  };
  const limitsOk = (s, base) => s.cap <= base.cap + CAP_SLACK && s.capGreedy <= Math.max(0.05, base.capGreedy + CAP_SLACK) && s.med <= STEP_RATIO * base.med;
  const policy = (cut, cooldown) => ({ ...model, cut, cooldown });

  // no-bomb baselines
  const baseCells = GROUPS.flatMap((group) => LEVELS.map((level) => ({ key: `base:${group}:${level}`, level, group, policy: null })));
  const base = await run(baseCells);
  const B = (group, level) => stats(base[`base:${group}:${level}`]);

  // 1. cut-offs on easy (cooldown 10)
  const wEasy = model.weights[7];
  const cutOf = (p) => Math.log(p / (1 - p)) - wEasy;
  const c1 = GROUPS.flatMap((group) => PROBS.map((p) => ({ key: `cut:${group}:${p}`, level: "easy", group, policy: policy({ [group]: cutOf(p) }, { easy: 10 }) })));
  const r1 = await run(c1);
  const cut = {}, easyStats = {};
  for (const group of GROUPS) {
    let pick = PROBS[PROBS.length - 1];
    for (const p of PROBS) if (limitsOk(stats(r1[`cut:${group}:${p}`]), B(group, "easy"))) { pick = p; break; }
    cut[group] = +cutOf(pick).toFixed(4);
    easyStats[group] = stats(r1[`cut:${group}:${pick}`]);
    easyStats[group].p = pick;
  }

  // 2. cooldowns for normal, then hard
  const cooldown = { easy: 10 }, levelStats = { easy: easyStats };
  for (const [i, level] of [[1, "normal"], [2, "hard"]]) {
    const prev = LEVELS[i - 1];
    const cds = COOLDOWNS.filter((c) => c >= cooldown[prev]);
    const r2 = await run(GROUPS.flatMap((group) => cds.map((cd) => ({ key: `cd:${level}:${group}:${cd}`, level, group, policy: policy(cut, { [level]: cd }) }))));
    let pick = cds[cds.length - 1];
    for (const cd of cds) {
      const ok = GROUPS.every((group) => {
        const s = stats(r2[`cd:${level}:${group}:${cd}`]);
        return limitsOk(s, B(group, level)) && s.scoreBySkill.every((v, k) => v <= levelStats[prev][group].scoreBySkill[k]);
      });
      if (ok) { pick = cd; break; }
    }
    cooldown[level] = pick;
    levelStats[level] = Object.fromEntries(GROUPS.map((group) => [group, stats(r2[`cd:${level}:${group}:${pick}`])]));
  }

  const p = (v) => (100 * v).toFixed(0) + "%";
  console.log(`(${per} games per cell, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  console.log(`cut-offs (as easy-level probability): ${GROUPS.map((g) => `${g} ${easyStats[g].p}`).join(", ")} · cooldowns: ${JSON.stringify(cooldown)}`);
  console.log("group   level   ≤20 steps     median steps   reach cap    greedy cap   bombs/game  median score by skill (eps 0 / .1 / .25 / .5)");
  for (const group of GROUPS) for (const level of LEVELS) {
    const b = B(group, level), s = levelStats[level][group];
    console.log(`${group.padEnd(7)} ${level.padEnd(7)} ${(p(b.early) + " → " + p(s.early)).padEnd(12)}  ${(b.med + " → " + s.med).padEnd(13)}  ${(p(b.cap) + " → " + p(s.cap)).padEnd(11)}  ${(p(b.capGreedy) + " → " + p(s.capGreedy)).padEnd(11)}  ${s.bombs.toFixed(1).padStart(10)}  ${s.scoreBySkill.join(" / ")}`);
  }
  delete model.threshold;
  model.cut = cut; model.cooldown = cooldown;
  writeFileSync(path, JSON.stringify(model, null, 2));
  console.log("cut + cooldown ->", path);
} else {
  parentPort.postMessage(workerData.map((j) => ({ key: j.key, ...play(j.level, j.size, j.seed, j.policy) })));
}
