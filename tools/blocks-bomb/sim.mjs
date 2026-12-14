// Shared simulation pieces for the bomb model: seeded RNG, a simulated player, game state and 10-step rollouts.
import {
  newBoard, canPlace, place, dealFor, isGameOver, scoreMove, smash, blast, filledCount, BOMB_CAP,
} from "../../src/lib/blocks/engine.js";

export function rng(seed) {             // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const cloneBoard = (b) => ({ rows: b.rows, cols: b.cols, cells: new Uint8Array(b.cells) });
const spots = (b, s) => { const o = []; for (let r = 0; r + s.h <= b.rows; r++) for (let c = 0; c + s.w <= b.cols; c++) if (canPlace(b, s, r, c)) o.push([r, c]); return o; };

// Board quality for the player: fewer enclosed holes, a smoother board, fewer filled cells.
function quality(b) {
  let holes = 0, rough = 0;
  const C = b.cols, R = b.rows, v = b.cells;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const f = v[r * C + c];
    if (!f && (r === 0 || v[(r - 1) * C + c]) && (r === R - 1 || v[(r + 1) * C + c]) && (c === 0 || v[r * C + c - 1]) && (c === C - 1 || v[r * C + c + 1])) holes++;
    if (c + 1 < C && !!f !== !!v[r * C + c + 1]) rough++;
    if (r + 1 < R && !!f !== !!v[(r + 1) * C + c]) rough++;
  }
  return -6 * holes - rough - 0.5 * filledCount(b);
}

/** Game state. `eps` is the player's chance of a random (careless) move instead of the best-looking one. */
export function newGame(level, rows, cols, rand, eps) {
  const g = { level, board: newBoard(rows, cols), hand: null, hadTool: false, score: 0, streak: 0, bombs: 0, steps: 0, sinceBomb: 99, dead: false, eps };
  g.hand = dealFor(g.board, level, rand);
  g.hadTool = g.hand.some((p) => p && p.tool);
  return g;
}
export function cloneGame(g) { return { ...g, board: cloneBoard(g.board), hand: g.hand.slice() }; }

/** One player action (place a piece, or use the hammer / a bomb when stuck). Sets g.dead when the game ends. */
// After every action the hand is topped up as on the page (tools vanish on an empty board; a new round is dealt when
// the hand is empty), so the state seen by the bomb model matches what the page sees.
function settle(g, rand) {
  if (filledCount(g.board) === 0) g.hand = g.hand.map((p) => (p && p.tool ? null : p));
  if (g.hand.every((p) => !p)) { g.hand = dealFor(g.board, g.level, rand, g.hadTool); g.hadTool = g.hand.some((p) => p && p.tool); }
}
export function step(g, rand) {
  act(g, rand);
  if (!g.dead) settle(g, rand);
}
function act(g, rand) {
  const b = g.board;
  if (isGameOver(b, g.hand, g.bombs)) { g.dead = true; return; }
  const moves = [];
  g.hand.forEach((p, i) => { if (p && !p.tool) for (const [r, c] of spots(b, p.shape)) moves.push([i, r, c]); });
  g.steps++; g.sinceBomb++;
  if (moves.length) {
    let pick;
    if (rand() < g.eps) pick = moves[Math.floor(rand() * moves.length)];
    else {
      let best = -1e9;
      for (const m of moves) {
        const nb = cloneBoard(b); const res = place(nb, g.hand[m[0]].shape, m[1], m[2], 1);
        const val = 40 * (res.cleared.rows.length + res.cleared.cols.length) + quality(nb);
        if (val > best) { best = val; pick = m; }
      }
    }
    const [i, r, c] = pick;
    const res = place(b, g.hand[i].shape, r, c, g.hand[i].color || 1);
    const s = scoreMove(b, res, g.streak);
    g.streak = s.streak; g.score += s.points; g.hand[i] = null;
    return;
  }
  // stuck: hammer first, then a bomb, each aimed where it leaves the most room for the pieces in hand
  const filled = [];
  for (let k = 0; k < b.cells.length; k++) if (b.cells[k]) filled.push([Math.floor(k / b.cols), k % b.cols]);
  const rest = g.hand.filter((p) => p && !p.tool);
  const room = (nb) => rest.reduce((a, p) => a + spots(nb, p.shape).length, 0) * 10 + quality(nb);
  const hi = g.hand.findIndex((p) => p && p.tool === "hammer");
  if (hi >= 0) {
    let t = filled[0], bv = -1e9;
    for (const f of filled) { const nb = cloneBoard(b); smash(nb, f[0], f[1]); const v = room(nb); if (v > bv) { bv = v; t = f; } }
    smash(b, t[0], t[1]); g.hand[hi] = null; return;
  }
  // bombs > 0 here (otherwise isGameOver was true)
  let t = null, bv = -1e9;
  for (let r = 0; r < b.rows; r++) for (let c = 0; c < b.cols; c++) {
    const nb = cloneBoard(b); if (!blast(nb, r, c)) continue; const v = room(nb); if (v > bv) { bv = v; t = [r, c]; }
  }
  blast(b, t[0], t[1]); g.bombs--;
}

export const HORIZON = 10, DEATH = 1000;
/** Reward of playing HORIZON more steps from g: -DEATH if the game ends, else the points scored. */
export function rollout(g, seed) {
  const r = rng(seed), x = cloneGame(g), s0 = x.score;
  for (let k = 0; k < HORIZON && !x.dead; k++) step(x, r);
  // still alive after HORIZON steps, but already stuck with the pieces in hand: that counts as dying too
  if (!x.dead && x.hand.some(Boolean) && isGameOver(x.board, x.hand, x.bombs)) x.dead = true;
  return x.dead ? -DEATH : x.score - s0;
}
/** Mean reward difference (with an extra bomb − without), using the same random seeds for both. */
export function bombValue(g, K, seed) {
  if (g.bombs >= BOMB_CAP) return 0;
  const withB = cloneGame(g); withB.bombs++;
  let d = 0;
  for (let k = 0; k < K; k++) d += rollout(withB, seed + k * 7919) - rollout(g, seed + k * 7919);
  return d / K;
}
