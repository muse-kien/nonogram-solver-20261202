// MERIDIAN practice test: solve the kit's practice set twice, verify every
// emitted grid against its puzzle's clues with an independent checker, and
// require the two runs to be byte-identical (the determinism gate).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const kitInput = new URL('../nonogram-kit/nonogram-solver-01-run-20261202-kit/practice/input', import.meta.url).pathname;

function parse(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (s) => {
    const t = (s ?? '').trim();
    return t === '' || t === '0' ? [] : t.split(/\s+/).map(Number);
  };
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function satisfies(gridLines, p) {
  if (gridLines.length !== p.height) return false;
  const runOk = (cells, clue) => {
    const runs = [];
    let cur = 0;
    for (const ch of cells) {
      if (ch === '#') cur++;
      else if (cur > 0) {
        runs.push(cur);
        cur = 0;
      }
    }
    if (cur > 0) runs.push(cur);
    return runs.length === clue.length && runs.every((v, i) => v === clue[i]);
  };
  for (let y = 0; y < p.height; y++) {
    if (gridLines[y].length !== p.width) return false;
    if (!runOk(gridLines[y], p.rows[y])) return false;
  }
  for (let x = 0; x < p.width; x++) {
    let col = '';
    for (let y = 0; y < p.height; y++) col += gridLines[y][x];
    if (!runOk(col, p.cols[x])) return false;
  }
  return true;
}

function runOnce() {
  const out = mkdtempSync(join(tmpdir(), 'meridian-'));
  const t0 = Date.now();
  execFileSync('node', ['main.ts'], {
    cwd: new URL('.', import.meta.url).pathname,
    env: { ...process.env, MAKEFUN_INPUT_DIR: kitInput, MAKEFUN_OUTPUT_DIR: out },
    stdio: 'pipe',
  });
  return { out, ms: Date.now() - t0 };
}

const ids = readdirSync(kitInput).sort();
const a = runOnce();
const b = runOnce();
let solved = 0;
let identical = true;
for (const id of ids) {
  const p = parse(readFileSync(join(kitInput, id, 'puzzle.txt'), 'utf8'));
  const ga = readFileSync(join(a.out, id, 'solution.txt'), 'utf8');
  const gb = readFileSync(join(b.out, id, 'solution.txt'), 'utf8');
  if (ga !== gb) identical = false;
  const ok = satisfies(ga.replace(/\n$/, '').split('\n'), p);
  if (ok) solved++;
  console.log(`${id}  ${p.width}x${p.height}  ${ok ? 'SOLVED' : 'unsolved'}`);
}
console.log(`practice: ${solved}/${ids.length} solved -> score ${solved * 100000}`);
console.log(`determinism: ${identical ? 'byte-identical across 2 runs' : 'MISMATCH'}`);
console.log(`wall: run1 ${a.ms} ms, run2 ${b.ms} ms (whole set, this machine)`);
if (!identical) process.exit(1);
