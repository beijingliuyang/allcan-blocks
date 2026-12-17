# Allcan Blocks

A block-placement puzzle for the browser, with a **simulation-trained policy for dynamic difficulty**: when the
player is about to lose, the game may hand them a bomb, and a small model trained on simulated games decides when.

**Play:** [allcan.dev/en/blocks/](https://allcan.dev/en/blocks/) · [中文 (全能方块)](https://allcan.dev/zh/blocks/) —
installable as an app (PWA), works offline.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/1-overall-desktop.png" alt="The game: score, board and three pieces" width="100%"><br><sub>The game: three pieces at a time</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/3a-hammer-in-tray.png" alt="A hammer as one of the three candidates" width="100%"><br><sub>Sometimes a hammer is one of the three</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/4a-bomb-received.png" alt="A bomb in the bank, next to the score" width="100%"><br><sub>A bomb is given when things get tight</sub></td>
  </tr>
  <tr>
    <td align="center" colspan="3">
      <img src="docs/screenshots/3d-hammer-shatter.png" alt="Hammer: the block shatters" width="45%">&nbsp;&nbsp;
      <img src="docs/screenshots/4d-bomb-fire.png" alt="Bomb: the 3×3 area burns" width="45%"><br>
      <sub>Hammer: the block shatters · Bomb: the 3×3 area burns</sub>
    </td>
  </tr>
</table>

## The game

Three pieces at a time (no rotation); drag them onto the grid. Full rows and columns clear; the game ends when no
piece fits. Grid size 5–12 × 5–12.

- **Levels.** Easy deals three pieces that can all be placed in some order (a bounded depth-first search that counts
  clears in between); normal and hard guarantee at least one fits. No deal is ever dead on arrival. Each level is
  tuned to a target score distribution (see below): easy and normal start with a generous opening that fades out,
  and hard deals more big pieces.
- **Hammer.** Sometimes one candidate is a hammer that knocks out one block.
- **Bomb.** Kept in a bank in the score bar (max 5); clears a 3×3 area. Given by the model below.
- **Scoring.** Cells placed, multi-line clears (10 / 30 / 60 / 100, scaled by line length), combos, clean board.
- **Feel.** The lines a placement would clear light up while you drag; hammer shatter and bomb fire effects;
  synthesised sound (Web Audio, no files).

## When to give a bomb

The objective (keep players playing) can't be measured in a simulation, so it is turned into proxies: fewer games
that end within 20 moves, games that last but never become endless, and difficulty levels that stay in order for
every kind of player.

1. **Label.** At a game state, play 10 more moves with and without an extra bomb, on the same random seeds. Dying
   costs 1000; otherwise the points scored count. Label = the bomb is worth more than 30 points.
2. **Data.** A simulator built on the real game engine, with players from greedy to careless, plays 3,000 games on
   every board size: ≈234,000 labelled states in ≈2 minutes on 8 cores.
3. **Model.** Logistic regression on 10 features (empty cells, legal placements, bombs in hand, board area, …),
   test AUC 0.976. It ships as 11 numbers in `engine.js`.
4. **Tuning.** One "trouble" cut-off per board-size group, chosen by simulation under guardrails (no more endless
   games, bounded game length, level order); harder levels get longer cooldowns (10 / 15 / 20 moves).

8×8, fresh simulated games, without → with bombs (measured before the difficulty targets below):

| Level | Over within 20 moves | Median moves | Median score |
|---|---|---|---|
| Easy | 16% → 8% | 50 → 101 | 456 → 922 |
| Normal | 21% → 9% | 38 → 54 | 323 → 481 |
| Hard | 39% → 23% | 26 → 35 | 232 → 315 |

Simulation caught several problems before launch (a model trained on one board size made big boards endless; a
per-level threshold made normal easier than easy for strong players; the simulator and the page asked at different
moments). Full write-up: [`tools/blocks-bomb/README.md`](tools/blocks-bomb/README.md).

## Difficulty targets

Each level is aimed at a score distribution on 8×8, with the scoring unchanged: only the dealing is tuned. The knobs
in `DEAL_TUNING` (engine) are, per level: how often a deal is the best of 4 candidate hands, how heavily big pieces
are weighted, and an opening that starts generous (every piece fits, few big pieces) and fades to the level's own
dealing. A grid search over the knobs (`tools/blocks-bomb/tune-difficulty.mjs`, bomb model in the loop, mixed-skill
players) minimises the squared log error of the quantiles. Fresh seeds, 1,000 games per level (target in brackets):

| Level | p25 | p50 | p75 | p95 | Median moves |
|---|---|---|---|---|---|
| Easy | 1,091 (1,000) | 2,149 (2,000) | 4,714 (5,000) | 11,794 (10,000) | 233 |
| Normal | 599 (500) | 1,088 (1,000) | 2,304 (2,500) | 6,138 (5,000) | 123 |
| Hard | 242 (250) | 493 (500) | 1,077 (1,000) | 3,083 (2,500) | 50 |

Hard has no opening: its targets imply about half of hard games end within 50 moves. Retraining the bomb model on
the new dealing moved the result away from the targets, so the model kept in the loop during tuning is the one that
ships.

## Code

| Path | What |
|---|---|
| `src/lib/blocks/engine.js` | Rules: shapes, deals and levels, placing and clearing, scoring, hammer and bomb, the bomb model (`shouldGiveBomb()`) |
| `src/components/BlockGame.astro` | The game page (drag / tap, effects, sound, best scores) |
| `src/lib/blocks/sound.js` | Synthesised sound effects |
| `tools/blocks-bomb/` | Simulator, data generation, training, tuning, evaluation; `sample.json` = 1,000 rows of the training data |
| `tests/blocks.test.mjs` | Engine tests |
| `public/app-sw.js`, `src/components/AppHead.astro`, `src/components/InstallHint.astro` | Installable app (PWA) and offline support |

The live site also keeps a best score per network on its server (`/api/blocks-best`); that server code isn't part of
this repository, so locally the game keeps best scores in the browser only.

## Run

```
npm install
npm run dev          # http://localhost:4321/en/blocks/
npm test
npm run build
```

Retrain the bomb model (see `tools/blocks-bomb/README.md`):

```
npm run bomb:gen -- data.json 1000 tools/blocks-bomb/sample.json   # deterministic; ≈2 min on 8 cores
npm run bomb:train -- data.json tools/blocks-bomb/model.json
npm run bomb:tune -- tools/blocks-bomb/model.json 400
SIZE=8x8 npm run bomb:eval -- tools/blocks-bomb/model.json 600
npm run difficulty -- eval 1000      # score quantiles per level vs targets; `search 300` re-tunes DEAL_TUNING
```

Pages built with [Astro](https://astro.build); the game engine, the simulator and the training pipeline are
dependency-free JavaScript (the logistic regression is implemented from scratch). Developed with an AI coding agent
(Claude Code): product design (e.g. difficulty levels, the hammer, the bomb bank, the line-clear hint, effects and
sound), objectives, losses, constraints and product decisions by the author; implementation and experiments with
the agent.

MIT License.
