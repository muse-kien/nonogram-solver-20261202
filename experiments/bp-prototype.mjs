// BP experiment (3 Dec 2026): line-factor belief propagation + BP-seeded
// min-conflicts for the 60-70 'sea' puzzles. Standalone prototype, NOT
// wired into main.ts — measured result: improves the best-known grid
// cost (~1500 -> ~310-400) but does not fully solve any sea puzzle, and
// the score counts only full solves, so the submitted tree is unchanged.
// Usage: node experiments/bp-prototype.mjs <puzzle.txt>

import { readFileSync } from 'node:fs';
// BP prototype for sea nonograms: line-factor belief propagation via
// forward/backward DP + batch decimation with exact feasibility checks.

const UNKNOWN = 0, FILLED = 1, EMPTY = 2;

function parsePuzzle(text) {
  const lines = text.split('\n');
  const head = lines[0].trim().split(/\s+/).map(Number);
  const W = head[0], H = head[1];
  const clue = (s) => { const t = (s ?? '').trim(); return t === '' ? [] : t.split(/\s+/).map(Number).filter(n => n > 0); };
  const rows = [], cols = [];
  for (let y = 0; y < H; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < W; x++) cols.push(clue(lines[1 + H + x]));
  return { W, H, rows, cols };
}

// Boolean line DP: returns {feasible, canFill, canEmpty} for one line.
function lineDP(cells, blocks) {
  const L = cells.length, K = blocks.length, st = L + 1;
  const F = new Uint8Array((K + 1) * st), B = new Uint8Array((K + 1) * st);
  const badFill = new Int32Array(L + 1);
  for (let i = 0; i < L; i++) badFill[i + 1] = badFill[i] + (cells[i] === EMPTY ? 1 : 0);
  const fillable = (a, b) => badFill[b] - badFill[a] === 0;
  F[0] = 1;
  for (let i = 1; i <= L; i++) F[i] = F[i - 1] && cells[i - 1] !== FILLED ? 1 : 0;
  for (let j = 1; j <= K; j++) {
    const bl = blocks[j - 1], rj = j * st, rp = (j - 1) * st;
    for (let i = 0; i <= L; i++) {
      let v = 0;
      if (i > 0 && cells[i - 1] !== FILLED && F[rj + i - 1]) v = 1;
      if (!v && i >= bl) { const s = i - bl; if (fillable(s, i) && (s === 0 ? F[rp] : cells[s - 1] !== FILLED && F[rp + s - 1])) v = 1; }
      F[rj + i] = v;
    }
  }
  if (!F[K * st + L]) return { feasible: false };
  B[K * st + L] = 1;
  for (let i = L - 1; i >= 0; i--) B[K * st + i] = cells[i] !== FILLED && B[K * st + i + 1] ? 1 : 0;
  for (let j = K - 1; j >= 0; j--) {
    const bl = blocks[j], rj = j * st, rn = (j + 1) * st;
    for (let i = L; i >= 0; i--) {
      let v = 0;
      if (i < L && cells[i] !== FILLED && B[rj + i + 1]) v = 1;
      if (!v && i + bl <= L && fillable(i, i + bl)) { const e = i + bl; if (e === L ? B[rn + L] : cells[e] !== FILLED && B[rn + e + 1]) v = 1; }
      B[rj + i] = v;
    }
  }
  const canFill = new Uint8Array(L), canEmpty = new Uint8Array(L);
  for (let i = 0; i < L; i++) { if (cells[i] === FILLED) continue; for (let j = 0; j <= K; j++) if (F[j * st + i] && B[j * st + i + 1]) { canEmpty[i] = 1; break; } }
  for (let j = 0; j < K; j++) {
    const bl = blocks[j], rj = j * st, rn = (j + 1) * st;
    for (let s = 0; s + bl <= L; s++) {
      const pre = s === 0 ? F[rj] : cells[s - 1] !== FILLED && F[rj + s - 1];
      if (!pre || !fillable(s, s + bl)) continue;
      const e = s + bl;
      if (!(e === L ? B[rn + L] : cells[e] !== FILLED && B[rn + e + 1])) continue;
      for (let i = s; i < e; i++) canFill[i] = 1;
    }
  }
  return { feasible: true, canFill, canEmpty };
}

// Weighted line DP: incoming per-cell fill-probabilities w[] + fixed[] ->
// outgoing per-cell fill-probability msg[] (this line's opinion).
// Returns null when the line has no completion.
function lineMsg(w, fixed, blocks, scratch) {
  const L = w.length, K = blocks.length, st = L + 1;
  const { F, B, logPW, diff } = scratch;
  const badFill = scratch.badFill || (scratch.badFill = new Int32Array(1024));
  const wf = scratch.wf, we = scratch.we;
  logPW[0] = 1; // PW: prefix products of wf, with EMPTY-fixed cells counted
  // as 1 so ratios stay valid; block placements crossing an EMPTY-fixed
  // cell are excluded separately via badFill.
  badFill[0] = 0;
  for (let i = 0; i < L; i++) {
    if (fixed[i] === FILLED) { wf[i] = 1; we[i] = 0; }
    else if (fixed[i] === EMPTY) { wf[i] = 0; we[i] = 1; }
    else { const c = Math.min(1 - 1e-3, Math.max(1e-3, w[i])); wf[i] = c; we[i] = 1 - c; }
    badFill[i + 1] = badFill[i] + (fixed[i] === EMPTY ? 1 : 0);
    logPW[i + 1] = logPW[i] * (fixed[i] === EMPTY ? 1 : wf[i]);
  }
  const blockW = (s, e) => (badFill[e] - badFill[s] > 0 ? 0 : logPW[e] / logPW[s]);
  F.fill(0); B.fill(0);
  // NOTE: rescale only by a single table-wide factor. Per-row factors
  // would distort the relative weight of terms with different block
  // indices j in the marginal sums below.
  F[0] = 1;
  for (let i = 1; i <= L; i++) F[i] = F[i - 1] * we[i - 1];
  for (let j = 1; j <= K; j++) {
    const bl = blocks[j - 1], rj = j * st, rp = (j - 1) * st;
    let mx = 0;
    for (let i = 0; i <= L; i++) {
      let v = 0;
      if (i > 0) v += F[rj + i - 1] * we[i - 1];
      if (i >= bl) { const s = i - bl; const pre = s === 0 ? F[rp] : F[rp + s - 1] * we[s - 1]; v += pre * blockW(s, i); }
      F[rj + i] = v; if (v > mx) mx = v;
    }
    if (mx > 0 && (mx > 1e80 || mx < 1e-80)) {
      const upto = (j + 1) * st;
      for (let i = 0; i < upto; i++) F[i] /= mx;
    }
  }
  if (F[K * st + L] <= 0) return null;
  B[K * st + L] = 1;
  for (let i = L - 1; i >= 0; i--) B[K * st + i] = B[K * st + i + 1] * we[i];
  for (let j = K - 1; j >= 0; j--) {
    const bl = blocks[j], rj = j * st, rn = (j + 1) * st;
    let mx = 0;
    for (let i = L; i >= 0; i--) {
      let v = 0;
      if (i < L) v += B[rj + i + 1] * we[i];
      if (i + bl <= L) { const e = i + bl; const post = e === L ? B[rn + L] : B[rn + e + 1] * we[e]; v += blockW(i, e) * post; }
      B[rj + i] = v; if (v > mx) mx = v;
    }
    if (mx > 0 && (mx > 1e80 || mx < 1e-80)) {
      const from = j * st;
      for (let i = from; i < F.length; i++) B[i] /= mx;
    }
  }
  diff.fill(0);
  const out = scratch.out;
  for (let j = 0; j < K; j++) {
    const bl = blocks[j], rj = j * st, rn = (j + 1) * st;
    for (let s = 0; s + bl <= L; s++) {
      const pre = s === 0 ? F[rj] : F[rj + s - 1] * we[s - 1];
      if (pre <= 0) continue;
      const e = s + bl;
      const post = e === L ? B[rn + L] : B[rn + e + 1] * we[e];
      if (post <= 0) continue;
      const T = pre * blockW(s, e) * post;
      if (T > 0) { diff[s] += T; diff[e] -= T; }
    }
  }
  let run = 0, any = false;
  for (let i = 0; i < L; i++) {
    run += diff[i];
    // empty weight: sum over j of F[j][i]*we[i]*B[j][i+1]
    let eSum = 0;
    for (let j = 0; j <= K; j++) eSum += F[j * st + i] * we[i] * B[j * st + i + 1];
    const fSum = run;
    const tot = fSum + eSum;
    if (tot > 0) { out[i] = fSum / tot; any = true; } else out[i] = w[i];
  }
  return any ? out : null;
}

function makeScratch(maxL, maxK) {
  const st = maxL + 1;
  return {
    F: new Float64Array((maxK + 1) * st), B: new Float64Array((maxK + 1) * st),
    logPW: new Float64Array(maxL + 1), diff: new Float64Array(maxL + 1),
    wf: new Float64Array(maxL), we: new Float64Array(maxL), out: new Float64Array(maxL),
    cells: new Int8Array(maxL), wline: new Float64Array(maxL), fline: new Int8Array(maxL),
  };
}


// exact propagation over fixed[] (boolean), returns false on contradiction
function propagateExact(puzzle, fixed) {
  const { W, H, rows, cols } = puzzle;
  let changed = true;
  const cells = new Int8Array(Math.max(W, H));
  while (changed) {
    changed = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) cells[x] = fixed[y * W + x];
      const r = lineDP(cells, rows[y]);
      if (!r.feasible) return false;
      for (let x = 0; x < W; x++) if (cells[x] === UNKNOWN) {
        if (r.canFill[x] && !r.canEmpty[x]) { fixed[y * W + x] = FILLED; changed = true; }
        else if (r.canEmpty[x] && !r.canFill[x]) { fixed[y * W + x] = EMPTY; changed = true; }
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) cells[y] = fixed[y * W + x];
      const r = lineDP(cells, cols[x]);
      if (!r.feasible) return false;
      for (let y = 0; y < H; y++) if (cells[y] === UNKNOWN) {
        if (r.canFill[y] && !r.canEmpty[y]) { fixed[y * W + x] = FILLED; changed = true; }
        else if (r.canEmpty[y] && !r.canFill[y]) { fixed[y * W + x] = EMPTY; changed = true; }
      }
    }
  }
  return true;
}

function cluesOk(grid, puzzle) {
  const { W, H, rows, cols } = puzzle;
  const run = (get, len, clue) => {
    let ci = 0, cur = 0;
    for (let i = 0; i < len; i++) { if (get(i) === FILLED) cur++; else if (cur > 0) { if (clue[ci++] !== cur) return false; cur = 0; } }
    if (cur > 0) { if (clue[ci++] !== cur) return false; }
    return ci === clue.length;
  };
  for (let y = 0; y < H; y++) if (!run(i => grid[y * W + i], W, rows[y])) return false;
  for (let x = 0; x < W; x++) if (!run(i => grid[i * W + x], H, cols[x])) return false;
  return true;
}


class BPEngine {
  constructor(puzzle) {
    this.p = puzzle;
    const { W, H, rows, cols } = puzzle;
    let maxK = 0; for (const c of rows) maxK = Math.max(maxK, c.length); for (const c of cols) maxK = Math.max(maxK, c.length);
    this.scratch = makeScratch(Math.max(W, H), maxK);
    this.rowMsg = new Float64Array(W * H).fill(0.5);
    this.colMsg = new Float64Array(W * H).fill(0.5);
    this.belief = new Float64Array(W * H).fill(0.5);
  }
  run(fixed, maxSweeps) {
    const { W, H, rows, cols } = this.p;
    const { rowMsg, colMsg, belief, scratch } = this;
    const { wline, fline } = scratch;
    for (let s = 0; s < maxSweeps; s++) {
      let maxDelta = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) { const i = y * W + x; wline[x] = colMsg[i]; fline[x] = fixed[i]; }
        const m = lineMsg(wline, fline, rows[y], scratch);
        if (!m) return false;
        for (let x = 0; x < W; x++) {
          const i = y * W + x;
          if (fixed[i] !== UNKNOWN) continue;
          const nv = 0.5 * rowMsg[i] + 0.5 * m[x];
          const d = Math.abs(nv - rowMsg[i]); if (d > maxDelta) maxDelta = d;
          rowMsg[i] = nv;
        }
      }
      for (let x = 0; x < W; x++) {
        for (let y = 0; y < H; y++) { const i = y * W + x; wline[y] = rowMsg[i]; fline[y] = fixed[i]; }
        const m = lineMsg(wline, fline, cols[x], scratch);
        if (!m) return false;
        for (let y = 0; y < H; y++) {
          const i = y * W + x;
          if (fixed[i] !== UNKNOWN) continue;
          const nv = 0.5 * colMsg[i] + 0.5 * m[y];
          const d = Math.abs(nv - colMsg[i]); if (d > maxDelta) maxDelta = d;
          colMsg[i] = nv;
        }
      }
      for (let i = 0; i < W * H; i++) {
        if (fixed[i] !== UNKNOWN) { belief[i] = fixed[i] === FILLED ? 1 : 0; continue; }
        const r = rowMsg[i], c = colMsg[i];
        belief[i] = (r * c) / (r * c + (1 - r) * (1 - c) + 1e-300);
      }
      if (maxDelta < 1e-5) break;
    }
    return true;
  }
}



function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lineCostArr(state, W, H, isRow, idx, clue, runsScratch) {
  const len = isRow ? W : H;
  let n = 0, cur = 0;
  for (let i = 0; i < len; i++) {
    const v = isRow ? state[idx * W + i] : state[i * W + idx];
    if (v === FILLED) cur++;
    else if (cur > 0) { runsScratch[n++] = cur; cur = 0; }
  }
  if (cur > 0) runsScratch[n++] = cur;
  let cost = 0;
  const m = Math.min(n, clue.length);
  for (let i = 0; i < m; i++) cost += Math.abs(runsScratch[i] - clue[i]);
  for (let i = m; i < n; i++) cost += runsScratch[i];
  for (let i = m; i < clue.length; i++) cost += clue[i];
  return cost;
}

// min-conflicts starting from an arbitrary full assignment (fixed cells held)
function minConflicts(puzzle, fixed, init, stepBudget, seed) {
  const { W, H, rows, cols } = puzzle;
  const state = Int8Array.from(init);
  const rand = mulberry32(seed);
  const rowCost = new Int32Array(H), colCost = new Int32Array(W);
  const runsScratch = new Int32Array(Math.max(W, H) + 1);
  let total = 0;
  for (let y = 0; y < H; y++) { rowCost[y] = lineCostArr(state, W, H, true, y, rows[y], runsScratch); total += rowCost[y]; }
  for (let x = 0; x < W; x++) { colCost[x] = lineCostArr(state, W, H, false, x, cols[x], runsScratch); total += colCost[x]; }
  let best = total, sinceImprove = 0;
  for (let step = 0; step < stepBudget && total > 0; step++) {
    // pick a random violated line (seeded), then the best flip inside it
    let li = -1, isRow = true;
    for (let tries = 0; tries < 24; tries++) {
      const k = (rand() * (W + H)) | 0;
      if (k < H) { if (rowCost[k] > 0) { li = k; isRow = true; break; } }
      else if (colCost[k - H] > 0) { li = k - H; isRow = false; break; }
    }
    if (li < 0) break;
    const len = isRow ? W : H;
    let bestIdx = -1, bestDelta = Infinity;
    const start = (rand() * len) | 0;
    for (let t = 0; t < len; t++) {
      const i = (start + t) % len;
      const idx = isRow ? li * W + i : i * W + li;
      if (fixed[idx] !== UNKNOWN) continue;
      state[idx] = state[idx] === FILLED ? EMPTY : FILLED;
      const x = idx % W, y = (idx / W) | 0;
      const nr = lineCostArr(state, W, H, true, y, rows[y], runsScratch);
      const nc = lineCostArr(state, W, H, false, x, cols[x], runsScratch);
      state[idx] = state[idx] === FILLED ? EMPTY : FILLED;
      const delta = nr - rowCost[y] + nc - colCost[x];
      if (delta < bestDelta) { bestDelta = delta; bestIdx = idx; }
    }
    if (bestIdx < 0) break;
    const x = bestIdx % W, y = (bestIdx / W) | 0;
    state[bestIdx] = state[bestIdx] === FILLED ? EMPTY : FILLED;
    rowCost[y] = lineCostArr(state, W, H, true, y, rows[y], runsScratch);
    colCost[x] = lineCostArr(state, W, H, false, x, cols[x], runsScratch);
    total += bestDelta;
    if (total < best) { best = total; sinceImprove = 0; } else if (++sinceImprove > 6000) break;
  }
  return { state, total };
}


const puzzle = parsePuzzle(readFileSync(process.argv[2], 'utf8'));
const { W, H } = puzzle;
const fixed = new Int8Array(W * H);
propagateExact(puzzle, fixed);
const bp = new BPEngine(puzzle);
let t0 = Date.now();
bp.run(fixed, 20);
console.log(`BP 20 sweeps: ${Date.now() - t0}ms`);
const init = new Int8Array(W * H);
for (let i = 0; i < W * H; i++) init[i] = fixed[i] !== UNKNOWN ? fixed[i] : (bp.belief[i] >= 0.5 ? FILLED : EMPTY);
for (const [budget, seed] of [[60000, 7], [200000, 8]]) {
  t0 = Date.now();
  const r = minConflicts(puzzle, fixed, init, budget, seed);
  console.log(`min-conflicts from BP seed, budget ${budget}: final cost ${r.total} (${Date.now() - t0}ms) solved=${r.total === 0 && cluesOk(r.state, puzzle)}`);
}
