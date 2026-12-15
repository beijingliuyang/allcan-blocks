# When to give a bomb: the Allcan Blocks bomb model

In Allcan Blocks the player is sometimes handed a bomb (it clears a 3×3 area). This folder holds the pipeline that
decides **when**: a simulator, data generation, a logistic model, threshold/cooldown tuning and evaluation. The
result is a few numbers in `BOMB_MODEL` in `src/lib/blocks/engine.js`; the page calls `shouldGiveBomb()` after every
move.

## 1. Objective

Product goal: keep players playing (engagement). Real engagement can't be measured in a simulation, so it is replaced
by measurable proxies:

- **fewer games that end almost at once** (over within 20 steps): the most frustrating case;
- **games that last, but don't become endless**: games reaching the 1,000-step cap must not rise, and the median game
  must stay within 3.5 × its no-bomb length;
- **levels stay in order** for every kind of player: easy ≥ normal ≥ hard (median score).

Product constraints set by hand: at most 5 bombs in hand; bombs go to a bank in the score bar (not dealt as a
candidate); after a bomb, a cooldown before the next one, longer on harder levels (easy 10, normal 15, hard 20 steps).

## 2. Label: what is a bomb worth here?

For a game state, play 10 more steps twice, once with an extra bomb and once without, using the **same random seeds**
for both (common random numbers, so the difference is the bomb, not luck). Reward of a branch:

- **−1000 if the game ends** within the 10 steps (or is stuck with the pieces in hand at the end);
- otherwise **the points scored** in those 10 steps.

Value = mean over 6 seed pairs of (reward with bomb − reward without). **Label = 1 if value > 30** (about one line
clear). In practice the value is almost always either 0 (the bomb isn't needed) or large (it saves the game): about
8% of states are labelled 1.

## 3. Simulator (`sim.mjs`)

Uses the real game engine (deals, levels, hammer, scoring), so rule changes flow into training automatically.

- **Player**: for each legal placement, score `40 × lines cleared + board quality`, where quality =
  `−6 × enclosed holes − roughness (filled/empty edges) − 0.5 × filled cells`; play the best. A skill parameter `eps`
  is the chance of a random move instead; games use `eps` ∈ {0, 0.1, 0.25, 0.5} (greedy to careless).
- **Tools**: when no piece fits, use the hammer, then a bomb, each aimed where it leaves the most room for the pieces
  in hand. (Real players may use bombs earlier.)
- After every action the hand is refilled exactly as on the page, so the state the model sees matches the page.

## 4. Data (`gen.mjs`)

`node tools/blocks-bomb/gen.mjs data.json 1000` — 1,000 games per level (3,000), each on a random board size
5–12 × 5–12, every 3rd step sampled, games capped at 400 steps, 8 worker threads (≈2 min). While collecting, bombs
are handed out at random (8% per step, respecting cooldown and cap) so states with bombs in hand are covered.
≈234,000 samples. The data is not stored in the repo: it is fully determined by the seeds, and rows are sorted by
game seed and step, so the command produces a byte-identical file on any machine (checked with 2 and 8 threads;
`WORKERS=n` sets the thread count). `sample.json` holds every 233rd row (1,004 rows, with the label) to show what
the data looks like; it is written by `gen.mjs data.json 1000 tools/blocks-bomb/sample.json`.

The shipped weights were trained on the same rows before the sort was added (only the order, and so the random
80/20 split, differed); retraining on the sorted data gives the same AUC (0.976) and weights within ±0.05.

## 5. Features and model (`train.mjs`)

Features (`bombFeatures()` in the engine, shared by training and the page): steps/100, score/1000, share of empty
cells, bombs in hand/5, log(1 + legal placements for the pieces in hand)/5, pieces left/3, hammer in hand, easy,
normal, board area/64.

Logistic regression fitted with Newton's method (IRLS, 25 iterations max) on standardised features with a small L2
penalty (1e-3 × n), then converted back to raw-feature weights so the engine computes `bias + w·x` directly.
`node tools/blocks-bomb/train.mjs data.json model.json`. Random 80/20 split: test AUC 0.976, log loss 0.106 vs 0.281
for a constant guess. (States from the same game can land on both sides of the split, so AUC is somewhat optimistic;
the real test is section 7.) Most important: bombs already in hand (strongly negative), few legal placements, few
empty cells, board area (bigger boards need bombs less).

## 6. Decision rule and tuning (`tune.mjs`)

`shouldGiveBomb()`: no bomb if 5 in hand, during the cooldown, or on an empty board; otherwise give one if the
model's log-odds **without its level terms** reach the cut-off for the board-size group (small ≤ 36 cells, medium,
large ≥ 100 cells). Dropping the level terms makes "how much trouble the player is in" identical on every level, so
a harder level never gets a bomb in a state where an easier one wouldn't; levels differ only in the cooldown.

`node tools/blocks-bomb/tune.mjs model.json 400`:
1. per size group, on easy with a 10-step cooldown, try cut-offs (expressed as easy-level probabilities 0.80–0.99)
   and keep the most generous one meeting the limits in section 1;
2. for normal, then hard, try cooldowns 10–50 and keep the shortest one meeting the limits and the level order.
400 seeded games per setting (mixed skills), the same seeds for every setting, 1,000-step cap. It found a 10-step
cooldown enough for the level order; 10/15/20 was then set by hand so harder levels get fewer bombs by design.
Current cut-offs (log-odds): small 3.75, medium 3.75, large 3.44.

## 7. Results (`eval.mjs`, fresh seeds, 600 games per level, mixed skills; no bombs → with bombs)

| Board | Level | Over within 20 steps | Median steps | Median score | Bombs per game |
|---|---|---|---|---|---|
| 8×8 | easy | 16% → 8% | 50 → 101 | 456 → 922 | 1.2 |
| 8×8 | normal | 21% → 9% | 38 → 54 | 323 → 481 | 1.0 |
| 8×8 | hard | 39% → 23% | 26 → 35 | 232 → 315 | 0.7 |
| 5×5 | easy / normal / hard | 64 / 78 / 88% → 30 / 48 / 64% | 17 / 11 / 8 → 37 / 21 / 17 | | 1.5 / 1.0 / 0.8 |
| 12×12 | all | 0% → 0% | unchanged | unchanged | ≈ 0 |

No setting raises the share of games reaching the step cap. Large boards rarely get stuck, so they rarely get bombs.

## 8. What the simulations caught before launch

- **Trained on 8×8 only**, the first model made 12×12 games endless (easy: 54% reached the cap, vs 25% without
  bombs) → train on all sizes, add board area as a feature, tune per size group.
- **Per-level thresholds** let the best player score more on normal than on easy (median 4,557 vs 4,302, 16% of
  normal games endless), because the model's level terms made harder levels look more "in trouble" → one trouble
  score for all levels, levels differ by cooldown only.
- **Timing mismatch**: the simulator asked "give a bomb?" before the next hand was dealt, the page after → the
  simulator now refills the hand first, matching the page; data regenerated and model retrained.
- **Too generous** thresholds turn rescue into life support (cut-off p ≥ 0.3: 73% of easy games endless) → the
  "no more endless games" limits in section 1.

## 9. Retrain after changing the rules

```
node tools/blocks-bomb/gen.mjs /tmp/data.json 1000 tools/blocks-bomb/sample.json
node tools/blocks-bomb/train.mjs /tmp/data.json tools/blocks-bomb/model.json
node tools/blocks-bomb/tune.mjs tools/blocks-bomb/model.json 400     # writes cut and cooldown
SIZE=8x8 node tools/blocks-bomb/eval.mjs tools/blocks-bomb/model.json 600
```
Then copy `bias`, `weights`, `cut` and `cooldown` from `model.json` into `BOMB_MODEL` in the engine (by hand for now)
and run `node tests/blocks.test.mjs`.

## Limits

The players are bots, not people: they don't get bored, quit or "play one more". The proxies stand in for
engagement; checking real engagement needs real play data (game length, replays), which the site doesn't collect.
