# MERIDIAN — a nonogram solver in four movements

Rows and columns are the meridians of the grid; MERIDIAN walks them until
the picture resolves. It is a single-file TypeScript solver (`main.ts`,
Node 22, no dependencies) built for make.fun's "Build the best nonogram
solver" bounty (2 December 2026).

## Practice results (kit practice set, this machine)

| puzzle | size | result |
| ------ | ---- | ------ |
| i001 | 22×17 | solved |
| i002 | 23×20 | solved |
| i003 | 30×24 | solved |
| i004 | 26×21 | solved |
| i005 | 44×43 | solved (9,671 search nodes) |
| i006 | 49×40 | solved |
| i007 | 61×66 | solved (divide-and-concur, chain 1) |
| i008 | 60×67 | budget-exhausted, best deduced grid emitted |
| i009 | 65×69 | solved (divide-and-concur, chain 0) |
| i010 | 65×68 | solved (divide-and-concur, chain 0) |

**Practice score: 900,000 / 1,000,000** (9 of 10 fully solved), whole set
in ~51 s of CPU per run on this machine (≈111–119 s wall while the
machine is heavily shared), byte-identical output across repeated runs.
`node test.mjs` reproduces the table and verifies every emitted grid
against its clues independently.

**Note on i007–i010 (3 Dec 2026):** these four first resisted every
discrete method tried — row-preserving simulated annealing (min-flip
column cost, guided moves, reheating), full-grid single-flip annealing,
profile beam search, strip-DP beam search (exact per-strip DP weighted
by column future-counts), belief propagation, and min-conflicts (which
plateaus at a min-flip cost of ~1,500, far from 0). Measured reasons:
the generator's random puzzles have ~2 solutions (counted exactly on
generated 12×12, 20×20 and 25×25 puzzles), so there is no near-solution
to climb toward; line solving leaves ~4,024 of 4,026 cells unknown and
probing forces 0 on i007. What finally moves them is divide-and-concur
over a real-valued grid with exact best-line projections (phase 4
below): i009 and i010 solve on the first seeded chain, i007 on the
second, and i008 still resists — it burned five full chains offline
(56,000 sweeps) without solving, so the shipped budget caps each sea
instance at two chains and the whole set at 44,000 sweeps.

**Note on the 3 Dec 2026 five-round QC pass:** five independent review
rounds (full Carbon review, Opus bug hunt, edge-case review, Carbon
performance review, final gate) found no correctness bug in the line
engine, search or output path. The patches that landed are robustness
and efficiency only, each verified against the practice set before and
after (score unchanged at 600,000, outputs byte-identical): the line
being deduced no longer re-enqueues itself (the line budget now buys
only real deductions instead of ~half no-op re-solves; set CPU is
roughly unchanged because the freed budget is spent on real work), a
write-only prefix-sum array was removed, a deep search plunge fails its
own branch instead of aborting the whole search, local search no longer
flips deduction-fixed cells and samples violated columns evenly,
instances are processed smallest-first under a set budget equal to the
sum of the per-puzzle caps, and a parseable-but-throwing instance now
still emits a blank grid so it counts as answered. One suggested change
was measured and rejected: stopping probing after 120 consecutive
unforced probes loses i005 (500,000), so probing keeps its original
yield stops.

## How it works

1. **Exact line deduction.** Each row/column is solved by a bidirectional
   dynamic program over block placements: a forward pass computes, for
   every cell, the latest block-end reachable; a mirrored backward pass
   the earliest block-start. A cell is forced filled when every valid
   placement covers it, forced empty when none does. Deduction runs to a
   queue-driven fixpoint across both axes. The line engine was validated
   against brute force on 3,000 random lines (0 mismatches).
2. **Search with adaptive probing.** Depth-first search over an unknown
   cell of the most constrained row or column (fewest unknowns left,
   tie-broken by the crossing line), trying first the value that row
   still needs more of, with probing near the root: tentatively set a
   cell, propagate, and a contradiction proves the opposite value.
   Probing carries an adaptive yield stop — when a long run of probes
   forces nothing (a loose "sea" puzzle), it stops paying propagations
   and hands the budget on. A search plunge past the depth cap fails
   only its own branch, never the whole search.
3. **Deterministic local search.** For mid-size puzzles the classic
   pipeline leaves open, a seeded min-conflicts walk over complete
   assignments: cells deduction fixed are never flipped (the walk
   moves only cells deduction left open, sampling violated rows and
   columns evenly), the cost is each line's run-structure distance to
   its clue, and the PRNG is a mulberry32 seeded from the puzzle itself.
4. **Divide-and-concur for the sea instances (side > 50).** A
   real-valued grid is relaxed by Gauss-Seidel sweeps: each row, then
   each column, is replaced by its exact best line — the valid binary
   pattern minimizing the weighted Hamming distance to the current
   values, found by the same block-placement DP family as phase 1 —
   with the step size modulated by a logistic-map chaos sequence and
   the line order shuffled per sweep. When a sweep's row and column
   projections agree, the grid satisfies every clue. Iterated local
   search wraps the sweeps (rounds of 700, restarts from the best
   projection plus noise, kicks on disagreeing cells after 120
   stagnant sweeps), and the driver runs it in passes over all sea
   instances — every instance's first chain before any second — under
   one set-wide budget of 44,000 sweeps.

## Determinism and budgets

No wall clock, no `Math.random()`, no dates anywhere in the solver. All
budgets are counted in work — line deductions, search nodes, local-search
steps, DnC sweeps — with per-puzzle caps by size plus one set-wide line
budget (580,000 deductions, exactly the sum of the per-puzzle caps for
the stated set composition) and one set-wide sweep budget (44,000)
shared across all ten puzzles in `main()`, which processes instances
smallest-side-first so a stubborn large puzzle can never starve a
solvable smaller one. The same input set therefore always
produces byte-identical output, and the total work is bounded no matter
which instances turn out stubborn. Any grid the solver claims as a
solution is verified against every clue before it is accepted; puzzles
that exhaust their budgets emit the honest post-deduction grid
(unknowns as `.`), so the output is always format-valid for all ten
instances. If an instance's file cannot even be read, the others still
run; if it parses but solving throws, a blank grid of the right shape is
emitted so the instance still counts as answered.

## Layout

- `main.ts` — the whole solver and runtime driver.
- `test.mjs` — practice-set runner: solves the kit practice set twice,
  verifies each grid against its clues, and checks byte-determinism.
