// "Allcan Blocks" (全能方块): place pieces on a rows×cols grid; full rows and columns are cleared.
// Plain ES module (browser + Node tests). The board is a Uint8Array rows*cols: 0 = empty, k > 0 = colour index.

/** Piece shapes as lists of [row, col] cells, normalised to start at (0,0). Pieces don't rotate. */
const RAW = {
  dot: ["#"],
  i2h: ["##"], i3h: ["###"], i4h: ["####"], i5h: ["#####"],
  i2v: ["#", "#"], i3v: ["#", "#", "#"], i4v: ["#", "#", "#", "#"], i5v: ["#", "#", "#", "#", "#"],
  sq2: ["##", "##"], sq3: ["###", "###", "###"],
  rect23: ["###", "###"], rect32: ["##", "##", "##"],
  cor1: ["##", "#."], cor2: ["##", ".#"], cor3: ["#.", "##"], cor4: [".#", "##"],
  l1: ["#.", "#.", "##"], l2: [".#", ".#", "##"], l3: ["##", "#.", "#."], l4: ["##", ".#", ".#"],
  l5: ["###", "#.."], l6: ["###", "..#"], l7: ["#..", "###"], l8: ["..#", "###"],
  t1: ["###", ".#."], t2: [".#.", "###"], t3: ["#.", "##", "#."], t4: [".#", "##", ".#"],
  s1: [".##", "##."], s2: ["##.", ".##"], s3: ["#.", "##", ".#"], s4: [".#", "##", "#."],
  big1: ["###", "#..", "#.."], big2: ["###", "..#", "..#"], big3: ["#..", "#..", "###"], big4: ["..#", "..#", "###"],
};
export const SHAPES = Object.fromEntries(Object.entries(RAW).map(([k, rows]) => {
  const cells = [];
  rows.forEach((r, y) => [...r].forEach((c, x) => { if (c === "#") cells.push([y, x]); }));
  return [k, { id: k, cells, h: rows.length, w: rows[0].length }];
}));
// How often each shape is dealt (small and medium pieces more often than the 3×3 and 5-long ones).
const WEIGHT = { dot: 3, sq3: 1, i5h: 1, i5v: 1, big1: 1, big2: 1, big3: 1, big4: 1 };
export const COLORS = 7;   // colour indices 1..7

export function newBoard(rows, cols) { return { rows, cols, cells: new Uint8Array(rows * cols) }; }

/** Shapes that fit on this board at all (a 5-long bar can't go on a 4-wide board). */
export function shapesFor(board) {
  return Object.values(SHAPES).filter((s) => s.h <= board.rows && s.w <= board.cols);
}

export function canPlace(board, shape, r, c) {
  for (const [dy, dx] of shape.cells) {
    const y = r + dy, x = c + dx;
    if (y < 0 || x < 0 || y >= board.rows || x >= board.cols) return false;
    if (board.cells[y * board.cols + x]) return false;
  }
  return true;
}

export function anyPlacement(board, shape) {
  for (let r = 0; r + shape.h <= board.rows; r++)
    for (let c = 0; c + shape.w <= board.cols; c++)
      if (canPlace(board, shape, r, c)) return [r, c];
  return null;
}

/** Place and clear. Returns { cleared: {rows: [...], cols: [...]}, cells: number placed }. Mutates board. */
export function place(board, shape, r, c, color) {
  for (const [dy, dx] of shape.cells) board.cells[(r + dy) * board.cols + c + dx] = color;
  const rows = [], cols = [];
  for (let y = 0; y < board.rows; y++) {
    let full = true;
    for (let x = 0; x < board.cols && full; x++) if (!board.cells[y * board.cols + x]) full = false;
    if (full) rows.push(y);
  }
  for (let x = 0; x < board.cols; x++) {
    let full = true;
    for (let y = 0; y < board.rows && full; y++) if (!board.cells[y * board.cols + x]) full = false;
    if (full) cols.push(x);
  }
  // clear rows and columns at the same time (a cell in both counts once)
  for (const y of rows) for (let x = 0; x < board.cols; x++) board.cells[y * board.cols + x] = 0;
  for (const x of cols) for (let y = 0; y < board.rows; y++) board.cells[y * board.cols + x] = 0;
  return { cleared: { rows, cols }, cells: shape.cells.length };
}

/** Deal n random pieces that fit this board. `rand` is injectable for tests. */
export function deal(board, n = 3, rand = Math.random) {
  const pool = shapesFor(board);
  const total = pool.reduce((a, s) => a + (WEIGHT[s.id] ?? 2), 0);
  const out = [];
  for (let k = 0; k < n; k++) {
    let t = rand() * total, pick = pool[pool.length - 1];
    for (const s of pool) { t -= WEIGHT[s.id] ?? 2; if (t < 0) { pick = s; break; } }
    out.push({ shape: pick, color: 1 + Math.floor(rand() * COLORS) });
  }
  return out;
}

export const filledCount = (board) => board.cells.reduce((a, v) => a + (v ? 1 : 0), 0);

/** Game over when none of the remaining pieces fits anywhere (a tool, or a saved bomb, counts as usable while any
 *  cell is filled). */
export function isGameOver(board, pieces, bombs = 0) {
  if (bombs > 0 && filledCount(board) > 0) return false;
  const left = pieces.filter(Boolean);
  return left.length > 0 && left.every((p) => (p.tool ? filledCount(board) === 0 : !anyPlacement(board, p.shape)));
}

// ---------- tools: the hammer and the bomb ----------
// hammer: sometimes one of the three candidates is a hammer instead of a piece; it knocks out any one filled cell.
//         Never dealt on a nearly empty board, never two hammer rounds in a row.
// bomb:   not dealt. Given to the player's bank when the bomb model (below) says it is likely to matter, kept (at
//         most BOMB_CAP) until used; it clears the 3×3 area around the chosen cell (less at the edges).
// Tools score nothing and don't touch the combo streak. They have a 1×1 "shape" so the page can drag them like a piece.
export const HAMMER_CHANCE = { easy: 0.15, normal: 0.1, hard: 0.05 };
export const BOMB_CAP = 5;
export const HAMMER_MIN_FILLED = 8;
const toolShape = (id) => ({ id, cells: [[0, 0]], h: 1, w: 1 });
export const makeHammer = () => ({ tool: "hammer", hammer: true, shape: toolShape("hammer"), color: 0 });
export const makeBomb = () => ({ tool: "bomb", bomb: true, shape: toolShape("bomb"), color: 0 });

/** The cells a bomb at (r, c) would clear: the 3×3 around it, clipped to the board. */
export function bombArea(board, r, c) {
  const out = [];
  for (let y = r - 1; y <= r + 1; y++) for (let x = c - 1; x <= c + 1; x++)
    if (y >= 0 && x >= 0 && y < board.rows && x < board.cols) out.push([y, x]);
  return out;
}

/** Bomb: clear the 3×3 around (r, c). Returns the number of blocks removed; 0 (no change) if the area is empty. */
export function blast(board, r, c) {
  if (r < 0 || c < 0 || r >= board.rows || c >= board.cols) return 0;
  const area = bombArea(board, r, c).filter(([y, x]) => board.cells[y * board.cols + x]);
  for (const [y, x] of area) board.cells[y * board.cols + x] = 0;
  return area.length;
}

/** Knock out one filled cell. Returns false (and changes nothing) if the cell is empty or off the board. */
export function smash(board, r, c) {
  if (r < 0 || c < 0 || r >= board.rows || c >= board.cols || !board.cells[r * board.cols + c]) return false;
  board.cells[r * board.cols + c] = 0;
  return true;
}

// ---------- scoring ----------
// placing:     +1 per cell placed
// clearing:    k lines at once score 10 × (1 + 2 + … + k) — 10, 30, 60, 100, … — scaled by the cleared lines'
//              average length relative to 8 (a 12-long line is worth 12/8 as much), so sizes are comparable
// combo:       a clear right after a clear adds 10 × (streak − 1): +10, +20, +30, …; a placement without a clear ends it
// clean board: emptying the whole board: +100
export const SCORING = { perCell: 1, lineBase: 10, comboStep: 10, cleanBoard: 100, refLength: 8 };

/** Points for one placement. `result` is what place() returned; `streak` is the number of consecutive clearing
 *  placements before this one. Returns { points, place, lines, combo, clean, streak (after this move) }. */
export function scoreMove(board, result, streak) {
  const { rows, cols } = result.cleared;
  const k = rows.length + cols.length;
  const placePts = result.cells * SCORING.perCell;
  if (!k) return { points: placePts, place: placePts, lines: 0, combo: 0, clean: 0, k: 0, streak: 0 };
  const avgLen = (rows.length * board.cols + cols.length * board.rows) / k;
  const linePts = Math.round(SCORING.lineBase * (k * (k + 1)) / 2 * (avgLen / SCORING.refLength));
  const newStreak = streak + 1;
  const comboPts = (newStreak - 1) * SCORING.comboStep;
  const cleanPts = board.cells.every((v) => !v) ? SCORING.cleanBoard : 0;
  return { points: placePts + linePts + comboPts + cleanPts, place: placePts, lines: linePts, combo: comboPts, clean: cleanPts, k, streak: newStreak };
}

// ---------- difficulty ----------
// easy:   all three pieces can be placed, in some order (clears in between count). Re-deal up to 20 times; if
//         that fails, re-deal with smaller and smaller pieces (at most 4, 3, 2, 1 cells each) until it works.
// normal: at least one of the three fits somewhere (same re-deal, then shrink).
// hard:   like normal (at least one fits, so a deal is never dead on arrival), but the 3×3, 2×3 and 5-long pieces
//         are dealt more often.
export const DIFFICULTIES = ["easy", "normal", "hard"];
const RETRIES = 20;

// ---------- deal tuning: an easy opening, "helpful" deals, and per-level piece mix ----------
// opening:   per level, for the first `openingFull` steps every deal gets full help (the easy guarantee, few big
//            pieces, mostly helpful deals); the help fades out linearly by step `openingEnd`.
// helpful:   with this probability a round is the best of `candidates` random deals, judged by how well the pieces
//            fit the board (lines they can clear, holes they leave), instead of a plain random deal.
// bigScale:  weight multiplier for big pieces (5+ cells: 5-long bars, 3×3, 2×3, the big L's).
// Values are set by tools/blocks-bomb/tune-difficulty.mjs to target score quantiles per level.
export let DEAL_TUNING = {
  opening: { bigScale: 0.25, helpful: 0.9 },
  level: {
    easy: { helpful: 0.3, bigScale: 0.6, openingFull: 70, openingEnd: 140 },
    normal: { helpful: 0, bigScale: 0.3, openingFull: 30, openingEnd: 60 },
    hard: { helpful: 0.45, bigScale: 3, openingFull: 0, openingEnd: 0 },
  },
  candidates: 4,
};
export const setDealTuning = (t) => { DEAL_TUNING = t; };

/** How much opening help a deal gets at this step on this level: 1 up to `openingFull`, fading to 0 at
 *  `openingEnd` (0 if steps is unknown). */
export function openingHelp(steps, difficulty = "normal", t = DEAL_TUNING) {
  if (steps == null) return 0;
  const lv = t.level[difficulty] || t.level.normal, full = lv.openingFull, end = lv.openingEnd;
  if (end <= 0) return 0;
  return steps <= full ? 1 : steps >= end ? 0 : (end - steps) / Math.max(1, end - full);
}
const isBig = (s) => s.cells.length >= 5;
const lerp = (a, b, h) => a + (b - a) * h;

/** Board quality: fewer enclosed holes, a smoother board, fewer filled cells (higher is better). */
export function boardQuality(b) {
  let holes = 0, rough = 0, filled = 0;
  const C = b.cols, R = b.rows, v = b.cells;
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const f = v[r * C + c];
    if (f) filled++;
    else if ((r === 0 || v[(r - 1) * C + c]) && (r === R - 1 || v[(r + 1) * C + c]) && (c === 0 || v[r * C + c - 1]) && (c === C - 1 || v[r * C + c + 1])) holes++;
    if (c + 1 < C && !!f !== !!v[r * C + c + 1]) rough++;
    if (r + 1 < R && !!f !== !!v[(r + 1) * C + c]) rough++;
  }
  return -6 * holes - rough - 0.5 * filled;
}

/** How well a set of pieces fits the board: place them one by one, each where it clears most / leaves the board
 *  tidiest; +40 per line cleared, −200 per piece that doesn't fit, plus the final board quality. */
export function dealFit(board, pieces) {
  let b = { rows: board.rows, cols: board.cols, cells: new Uint8Array(board.cells) }, total = 0;
  for (const p of pieces) {
    if (!p || p.tool) continue;
    let best = null, bestVal = -Infinity;
    for (let r = 0; r + p.shape.h <= b.rows; r++) for (let c = 0; c + p.shape.w <= b.cols; c++) {
      if (!canPlace(b, p.shape, r, c)) continue;
      const nb = { rows: b.rows, cols: b.cols, cells: new Uint8Array(b.cells) };
      const res = place(nb, p.shape, r, c, 1);
      const val = 40 * (res.cleared.rows.length + res.cleared.cols.length) + boardQuality(nb);
      if (val > bestVal) { bestVal = val; best = nb; }
    }
    if (!best) { total -= 200; continue; }
    total += bestVal - boardQuality(best);   // the line bonus; quality is counted once, at the end
    b = best;
  }
  return total + boardQuality(b);
}

/** n random pieces from `pool`; `weight` is a function of the shape, or a { shapeId: weight } table (default 2). */
function dealFrom(pool, weight, n, rand) {
  const w = typeof weight === "function" ? weight : (s) => weight[s.id] ?? 2;
  const total = pool.reduce((a, s) => a + w(s), 0);
  const out = [];
  for (let k = 0; k < n; k++) {
    let t = rand() * total, pick = pool[pool.length - 1];
    for (const s of pool) { t -= w(s); if (t < 0) { pick = s; break; } }
    out.push({ shape: pick, color: 1 + Math.floor(rand() * COLORS) });
  }
  return out;
}

const cloneBoard = (b) => ({ rows: b.rows, cols: b.cols, cells: new Uint8Array(b.cells) });

/** Can all these pieces be placed, one after another, in some order? Clears between placements count.
 *  Gives up (returns false) after `budget` trial placements, so huge boards stay fast. */
export function allPlaceable(board, pieces, budget = 40000) {
  let spent = 0;
  const go = (b, left) => {
    if (left.length === 0) return true;
    if (left.length === 1) return anyPlacement(b, left[0].shape) !== null;
    for (let i = 0; i < left.length; i++) {
      const s = left[i].shape, rest = left.filter((_, j) => j !== i);
      for (let r = 0; r + s.h <= b.rows; r++)
        for (let c = 0; c + s.w <= b.cols; c++) {
          if (!canPlace(b, s, r, c)) continue;
          if (++spent > budget) return false;
          const nb = cloneBoard(b);
          place(nb, s, r, c, 1);
          if (go(nb, rest)) return true;
        }
    }
    return false;
  };
  return go(board, pieces.filter((p) => p && !p.tool));
}

/** Deal three candidates for a difficulty: three pieces, or sometimes two pieces and a hammer (never two hammer
 *  rounds in a row: pass whether the previous round had one). The guarantees apply to the pieces alone, so a hammer
 *  is always extra help. */
export function dealFor(board, difficulty = "normal", rand = Math.random, prevHadTool = false, steps = undefined, t = DEAL_TUNING) {
  let tool = null;
  if (!prevHadTool && filledCount(board) >= HAMMER_MIN_FILLED) {
    if (rand() < (HAMMER_CHANCE[difficulty] ?? 0)) tool = makeHammer();
  }
  const h = openingHelp(steps, difficulty, t), lv = t.level[difficulty] || t.level.normal;
  const opts = {
    easyGuarantee: difficulty === "easy" || rand() < h,
    bigScale: lerp(lv.bigScale, t.opening.bigScale, h),
  };
  const n = tool ? 2 : 3;
  let out = dealPieces(board, n, rand, opts);
  if (rand() < lerp(lv.helpful, t.opening.helpful, h)) {
    let bestFit = dealFit(board, out);
    for (let k = 1; k < t.candidates; k++) {
      const alt = dealPieces(board, n, rand, opts), fit = dealFit(board, alt);
      if (fit > bestFit) { bestFit = fit; out = alt; }
    }
  }
  if (tool) out.splice(Math.floor(rand() * 3), 0, tool);
  return out;
}

function dealPieces(board, n, rand, opts) {
  const pool = shapesFor(board);
  const good = opts.easyGuarantee
    ? (ps) => allPlaceable(board, ps)
    : (ps) => ps.some((p) => anyPlacement(board, p.shape));
  const weight = (s) => (WEIGHT[s.id] ?? 2) * (isBig(s) ? opts.bigScale : 1);
  let last = null;
  for (let k = 0; k < RETRIES; k++) { last = dealFrom(pool, weight, n, rand); if (good(last)) return last; }
  for (const maxCells of [4, 3, 2, 1]) {
    const small = pool.filter((s) => s.cells.length <= maxCells);
    for (let k = 0; k < RETRIES; k++) { last = dealFrom(small, weight, n, rand); if (good(last)) return last; }
  }
  return last;   // nothing fits: the game is really over
}

// ---------- when to give a bomb ----------
// A bomb goes to the player's bank when a logistic model says the player is in trouble: P(bomb is useful) =
// sigmoid(BOMB_MODEL.bias + Σ w·feature). Trained by tools/blocks-bomb (simulated games: at a state, play 10 steps
// on with and without an extra bomb; dying costs most, otherwise the score difference counts).
// The decision is the same on every level: the model's score without its level terms must reach the cut-off for the
// board-size group. Levels differ only in the cooldown (steps after a bomb before the next one can be given): the
// harder the level, the longer. At most BOMB_CAP bombs in hand.
export const BOMB_FEATURES = ["steps", "score", "empty", "bombs", "moves", "piecesLeft", "hammer", "easy", "normal", "area"];
/** Board size group for the per-size cut-offs: small (≤ 36 cells), medium, large (≥ 100 cells). */
export const sizeGroup = (board) => { const a = board.rows * board.cols; return a <= 36 ? "small" : a >= 100 ? "large" : "medium"; };
// From tools/blocks-bomb/model.json: weights by train.mjs (boards 5–12 × 5–12), cut-offs and cooldowns by tune.mjs.
export let BOMB_MODEL = { bias: 6.4664, weights: [0.2613, -0.3015, -3.9912, -10.1609, -3.7411, 0.4385, -1.0176, -0.9947, -0.4514, -1.0206],
  cut: { small: 3.7463, medium: 3.7463, large: 3.4371 },
  cooldown: { easy: 10, normal: 15, hard: 20 } };
export const setBombModel = (m) => { BOMB_MODEL = m; };

/** Number of legal placements for the pieces still in hand (tools excluded). */
export function movesAvailable(board, pieces) {
  let n = 0;
  for (const p of pieces) {
    if (!p || p.tool) continue;
    for (let r = 0; r + p.shape.h <= board.rows; r++)
      for (let c = 0; c + p.shape.w <= board.cols; c++) if (canPlace(board, p.shape, r, c)) n++;
  }
  return n;
}

/** Feature vector for the bomb model. state: { steps, score, bombs, level }. */
export function bombFeatures(board, pieces, state) {
  const size = board.rows * board.cols;
  return [
    state.steps / 100,
    state.score / 1000,
    (size - filledCount(board)) / size,
    state.bombs / BOMB_CAP,
    Math.log1p(movesAvailable(board, pieces)) / 5,
    pieces.filter((p) => p && !p.tool).length / 3,
    pieces.some((p) => p && p.tool === "hammer") ? 1 : 0,
    state.level === "easy" ? 1 : 0,
    state.level === "normal" ? 1 : 0,
    size / 64,
  ];
}

const LEVEL_TERMS = [7, 8];   // indexes of the "easy" and "normal" features

/** The model's log-odds without its level terms: how much trouble the player is in, the same on every level. */
export function bombScore(board, pieces, state, model = BOMB_MODEL) {
  const x = bombFeatures(board, pieces, state);
  let z = model.bias;
  for (let i = 0; i < x.length; i++) if (!LEVEL_TERMS.includes(i)) z += model.weights[i] * x[i];
  return z;
}

export function bombProbability(board, pieces, state, model = BOMB_MODEL) {
  const x = bombFeatures(board, pieces, state);
  let z = model.bias;
  for (let i = 0; i < x.length; i++) z += model.weights[i] * x[i];
  return 1 / (1 + Math.exp(-z));
}

/** Give a bomb now? state: { steps, score, bombs, level, sinceBomb (steps since the last bomb given) }. */
export function shouldGiveBomb(board, pieces, state, model = BOMB_MODEL) {
  if (state.bombs >= BOMB_CAP || filledCount(board) === 0) return false;
  if (state.sinceBomb < (model.cooldown[state.level] ?? 10)) return false;
  return bombScore(board, pieces, state, model) >= model.cut[sizeGroup(board)];
}
