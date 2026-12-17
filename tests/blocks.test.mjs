// node tests/blocks.test.mjs — checks placing, clearing rows/columns, dealing and game over.
import { SHAPES, newBoard, canPlace, place, deal, isGameOver, shapesFor, scoreMove, dealFor, allPlaceable, anyPlacement, smash, makeHammer, filledCount, makeBomb, blast, shouldGiveBomb, bombProbability, BOMB_MODEL, openingHelp, dealFit, DEAL_TUNING } from "../src/lib/blocks/engine.js";
let fail = 0;
const check = (ok, msg) => { console.log((ok ? "ok   " : "FAIL ") + msg); if (!ok) fail++; };
const filled = (b) => b.cells.reduce((a, v) => a + (v ? 1 : 0), 0);

// a full row clears
let b = newBoard(8, 8);
for (let c = 0; c < 8; c += 4) place(b, SHAPES.i4h, 0, c, 1);
check(filled(b) === 0, "8 cells across row 0 -> row cleared, board empty");

// a full column clears
b = newBoard(8, 8);
place(b, SHAPES.i4v, 0, 3, 2); const r = place(b, SHAPES.i4v, 4, 3, 2);
check(filled(b) === 0 && r.cleared.cols[0] === 3, "column 3 filled -> cleared");

// row and column at once (cross): both clear, the shared cell counted once
b = newBoard(5, 5);
place(b, SHAPES.i4h, 2, 0, 1);            // row 2, cols 0-3
place(b, SHAPES.i2v, 0, 4, 1); place(b, SHAPES.i2v, 3, 4, 1);  // col 4 except row 2
const r2 = place(b, SHAPES.dot, 2, 4, 1);  // completes row 2 and col 4
check(r2.cleared.rows.length === 1 && r2.cleared.cols.length === 1 && filled(b) === 0, "row + column cleared together");

// placement rules
b = newBoard(8, 8);
check(!canPlace(b, SHAPES.sq2, 7, 7), "piece off the board can't be placed");
place(b, SHAPES.dot, 0, 0, 1);
check(!canPlace(b, SHAPES.sq2, 0, 0), "overlapping piece can't be placed");
check(canPlace(b, SHAPES.sq2, 0, 1), "free spot accepted");

// dealing respects board size
const small = newBoard(4, 4);
check(shapesFor(small).every((s) => s.w <= 4 && s.h <= 4), "4x4 board never gets 5-long pieces");
const d = deal(newBoard(8, 8), 3);
check(d.length === 3 && d.every((p) => p.shape && p.color >= 1), "deal gives 3 pieces");

// game over
b = newBoard(3, 3);
for (let i = 0; i < 9; i++) b.cells[i] = 1;
b.cells[4] = 0;                                  // a single hole in the middle
check(isGameOver(b, [{ shape: SHAPES.i2h }, { shape: SHAPES.sq2 }]), "no piece fits -> game over");
check(!isGameOver(b, [{ shape: SHAPES.i2h }, { shape: SHAPES.dot }]), "a single cell still fits -> not over");
// scoring
let sb = newBoard(8, 8);
let sc = scoreMove(sb, place(sb, SHAPES.sq2, 0, 0, 1), 0);
check(sc.points === 4 && sc.streak === 0, "placing a 2x2 with no clear: +4, no streak");
sb = newBoard(8, 8);
place(sb, SHAPES.i4h, 0, 0, 1); place(sb, SHAPES.dot, 5, 5, 1);
sc = scoreMove(sb, place(sb, SHAPES.i4h, 0, 4, 1), 0);
check(sc.lines === 10 && sc.points === 14 && sc.clean === 0 && sc.streak === 1, "one line on 8x8: 4 + 10 = 14");
sb = newBoard(8, 8);
for (let c = 0; c < 6; c += 2) place(sb, SHAPES.sq2, 0, c, 1);       // rows 0-1, columns 0-5
sc = scoreMove(sb, place(sb, SHAPES.sq2, 0, 6, 1), 2);                 // completes both rows at once
check(sc.k === 2 && sc.lines === 30 && sc.combo === 20 && sc.clean === 100 && sc.points === 4 + 30 + 20 + 100, "two lines at once, 3rd clear in a row, board emptied: 4 + 30 + 20 + 100");
sb = newBoard(12, 12);
for (let c = 0; c < 8; c += 4) place(sb, SHAPES.i4h, 0, c, 1);
place(sb, SHAPES.dot, 6, 6, 1);
sc = scoreMove(sb, place(sb, SHAPES.i4h, 0, 8, 1), 0);
check(sc.lines === 15, "one 12-long line scores 10 x 12/8 = 15");
// difficulty
let db = newBoard(8, 8);
for (let i = 0; i < 64; i++) db.cells[i] = 1;
// a crowded board with no full line: a free 2x2 hole top-left plus single free cells on the diagonal
for (const [r, c] of [[0, 0], [0, 1], [1, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]]) db.cells[r * 8 + c] = 0;
check(!allPlaceable(db, [{ shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.i5h }]), "crowded board: 3x3 + 3x3 + 5-bar can't be placed");
check(allPlaceable(db, [{ shape: SHAPES.sq2 }, { shape: SHAPES.i5h }, { shape: SHAPES.i5h }]), "2x2 fills the hole and clears rows/cols 0-1, then the bars fit");
let easyOk = true, normalOk = true, hardOk = true;
for (let t = 0; t < 200; t++) {
  if (!allPlaceable(db, dealFor(db, "easy"))) easyOk = false;
  if (!dealFor(db, "hard").filter((p) => !p.hammer).some((p) => anyPlacement(db, p.shape))) hardOk = false;
  if (!dealFor(db, "normal").filter((p) => !p.hammer).some((p) => canPlace(db, p.shape, 0, 0) || canPlace(db, p.shape, 0, 1) || canPlace(db, p.shape, 1, 0) || canPlace(db, p.shape, 1, 1))) normalOk = false;
}
check(easyOk, "easy deals on a tight board always fit together (200 deals)");
check(normalOk, "normal deals always have at least one piece that fits (200 deals)");
check(hardOk, "hard deals always have at least one piece that fits too (200 deals)");
// clears count: a row missing 4 cells plus a 2x2 hole elsewhere
db = newBoard(8, 8);
for (let i = 0; i < 64; i++) db.cells[i] = 1;
for (let c = 4; c < 8; c++) db.cells[7 * 8 + c] = 0;           // row 7 has a 4-gap
check(allPlaceable(db, [{ shape: SHAPES.i4h }, { shape: SHAPES.i4h }, { shape: SHAPES.i4h }]), "a clear opens room for later pieces");
let t0 = performance.now();
const big = newBoard(12, 12);
for (let i = 0; i < 144; i++) big.cells[i] = (i * 7) % 3 ? 1 : 0;
for (let k = 0; k < 20; k++) dealFor(big, "easy");
check(performance.now() - t0 < 2000, `easy deals on a fragmented 12x12 stay fast (${Math.round(performance.now() - t0)} ms for 20)`);
// hammer
let hb = newBoard(8, 8);
check(Array.from({ length: 300 }, () => dealFor(hb, "easy")).every((d) => d.length === 3 && !d.some((p) => p.tool)), "no tools on an empty board");
for (let i = 0; i < 20; i++) hb.cells[i * 3] = 1;
const deals = Array.from({ length: 2000 }, () => dealFor(hb, "easy"));
const withHammer = deals.filter((d) => d.some((p) => p.hammer));
check(withHammer.length > 150 && withHammer.length < 450, `easy deals a hammer about 15% of the time (${(withHammer.length / 20).toFixed(1)}%)`);
check(withHammer.every((d) => d.length === 3 && d.filter((p) => p.hammer).length === 1), "a hammer round = 2 pieces + 1 hammer");
check(Array.from({ length: 300 }, () => dealFor(hb, "easy", Math.random, true)).every((d) => !d.some((p) => p.tool)), "never two tool rounds in a row");
check(smash(hb, 0, 0) && hb.cells[0] === 0 && !smash(hb, 0, 1), "smash removes a filled cell, refuses an empty one");
check(!isGameOver(db, [makeHammer(), { shape: SHAPES.sq3 }]) && filledCount(db) > 0, "a hammer in the tray keeps the game going");
// bomb
check(!deals.some((d) => d.some((p) => p.bomb)), "bombs are never dealt (they are earned)");
check(deals.every((d) => d.filter((p) => p.tool).length <= 1), "at most one tool per round");
let bb = newBoard(8, 8); bb.cells.fill(1); for (let c = 0; c < 8; c++) bb.cells[3 * 8 + c] = 0;   // a gap row so nothing is "full"
check(blast(bb, 1, 1) === 9 && [0, 1, 2].every((r) => [0, 1, 2].every((c) => bb.cells[r * 8 + c] === 0)) && bb.cells[3] === 1, "bomb in the middle clears the 3x3 around it");
check(blast(bb, 7, 7) === 4, "bomb in a corner clears just the 2x2 that is on the board");
bb = newBoard(8, 8); bb.cells[0] = 1;
check(blast(bb, 5, 5) === 0 && bb.cells[0] === 1, "bomb on an empty area does nothing");
check(blast(bb, 1, 1) === 1 && filledCount(bb) === 0, "bomb counts only filled cells");
// bomb model: crowded board with no bomb in hand -> give; same board holding bombs, cooling down, or empty -> don't
{
  const crowded = newBoard(8, 8); crowded.cells.fill(1);
  for (const [r, c] of [[0, 0], [0, 1], [1, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]]) crowded.cells[r * 8 + c] = 0;
  const hand = [{ shape: SHAPES.sq3 }, { shape: SHAPES.i4h }, { shape: SHAPES.l1 }];
  const st = { steps: 40, score: 300, bombs: 0, level: "normal", sinceBomb: 99 };
  check(shouldGiveBomb(crowded, hand, st), `crowded board, no bomb in hand: give one (p = ${bombProbability(crowded, hand, st).toFixed(2)})`);
  check(!shouldGiveBomb(crowded, hand, { ...st, bombs: 2 }), "already holding bombs: don't");
  check(!shouldGiveBomb(crowded, hand, { ...st, sinceBomb: 4 }), "within the 10-step cooldown: don't");
  check(!shouldGiveBomb(newBoard(8, 8), hand, { ...st, steps: 1, score: 0 }), "empty board at the start: don't");
  check(BOMB_MODEL.weights.length === 10, "model has 10 weights (one per feature)");
}
check(isGameOver(db, [{ shape: SHAPES.sq3 }]) && !isGameOver(db, [{ shape: SHAPES.sq3 }], 1), "a saved bomb keeps the game going");
// opening curve and helpful deals
{
  const T = { opening: DEAL_TUNING.opening, level: { normal: { helpful: 0, bigScale: 1, openingFull: 60, openingEnd: 120 } }, candidates: 4 };
  check(openingHelp(0, "normal", T) === 1 && openingHelp(60, "normal", T) === 1 && openingHelp(120, "normal", T) === 0 && openingHelp(undefined, "normal", T) === 0,
    "opening help: full at the start, gone by the end, none when steps are unknown");
  check(Math.abs(openingHelp(90, "normal", T) - 0.5) < 1e-9, "opening help fades linearly");
  T.level.normal.openingEnd = 0;
  check(openingHelp(0, "normal", T) === 0, "a level can have no opening help");
}
{
  // a row missing 3 cells: a 3-long bar there clears it; the fit judge must prefer it to a piece that can't clear
  const fb = newBoard(8, 8); for (let c = 0; c < 5; c++) fb.cells[7 * 8 + c] = 1;
  check(dealFit(fb, [{ shape: SHAPES.i3h }]) > dealFit(fb, [{ shape: SHAPES.i3v }]), "fit judge prefers the piece that clears a line");
  check(dealFit(fb, [{ shape: SHAPES.sq3 }, { shape: SHAPES.dot }]) > dealFit(fb, [{ shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }, { shape: SHAPES.sq3 }]),
    "fit judge penalizes pieces that don't fit");
}
{
  // in the opening, even hard deals come with the easy guarantee on a crowded board
  let ok = true;
  const T2 = structuredClone(DEAL_TUNING); T2.level.hard.openingFull = 60; T2.level.hard.openingEnd = 120;
  for (let k = 0; k < 150; k++) if (!allPlaceable(db, dealFor(db, "hard", Math.random, true, 0, T2))) ok = false;
  check(ok, "opening (step 0): hard deals are all placeable, like easy");
  // few big pieces in the opening, the level's mix later
  const big = (d) => d.filter((p) => p.shape && p.shape.cells.length >= 5).length;
  const eb = newBoard(8, 8); let early = 0, late = 0;
  for (let k = 0; k < 600; k++) { early += big(dealFor(eb, "hard", Math.random, true, 0, T2)); late += big(dealFor(eb, "hard", Math.random, true, 500, T2)); }
  check(early * 2 < late, `opening deals fewer big pieces on hard (${early} vs ${late} in 600 deals)`);
}
process.exit(fail ? 1 : 0);
