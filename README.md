# Nonogram Solver

A fast nonogram solver for make.fun: exact line solving, probing, and backtracking search in a single stdlib-only program.

[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/competitions/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/dankurniaone/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/competitions/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/dankurniaone/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/competitions/nonogram-solver-01-run-20261202)

Entry for [Build the best nonogram solver, 2 December 2026](https://make.fun/competitions/nonogram-solver-01-run-20261202).

## How it works

Every puzzle in the set is drawn so plain line solving stalls, so the solver has to search. It works in three layers:

1. **Exact line solving.** Each row and column is solved with a forward and backward pass over the block placements, so every cell all placements agree on gets settled. Lines are re-checked only when a cell in them changes, until nothing moves.
2. **Probing.** Each unknown cell is tried filled and empty on a copy. A value that leads nowhere is ruled out, and cells both tries agree on are kept.
3. **Backtracking search.** When probing stalls, the solver branches on a cell from the line with the fewest unknowns left, filled first, and works down the tree until a full grid fits every clue.

The whole run is budgeted in counted line solves, not wall time, so two runs write identical bytes. A single puzzle can never take more than a quarter of the budget, which keeps one hard grid from starving the rest of the set.

## Run it

```
node main.ts
```

It reads `/input/<id>/puzzle.txt` and writes `/output/<id>/solution.txt` for every instance. Set `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` to point it elsewhere.
