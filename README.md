# MERIDIAN — deterministic nonogram solver

Single-file solver (`main.ts`, Node 22, no dependencies) for make.fun's
nonogram-solver-01 bounty. One run answers every instance of a set:
reads `puzzle.txt` under `/input/<id>/` (or `$MAKEFUN_INPUT_DIR`) and
writes `solution.txt` under `/output/<id>/` (or `$MAKEFUN_OUTPUT_DIR`).

Method: exact bidirectional line DP with propagation; a work-budgeted
DFS with probing for the classic sizes; deterministic min-conflicts;
and, for the 60–70 "sea" puzzles, a divide-and-concur phase — exact
best-line projections, Gauss-Seidel sweeps with a chaotically modulated
step, and a seeded (salt, noise) chain portfolio spending one set-wide
budget of 43,500 sweeps. All budgets are counted in work units, never
the clock, and all randomness comes from seeded streams, so two runs
on the same set write identical bytes.

Practice set (kit): 10/10 solved — score 1,000,000.

MIT — see LICENSE.
