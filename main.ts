// Nonogram solver: exact line solving, probing, and backtracking search.
//
// One program, stdlib only. It answers every instance in /input/<id>/ by
// writing /output/<id>/solution.txt. Deterministic: the search budget is
// counted in line solves, never read from the clock, so two runs write the
// same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Exact line solving
//
// solveLine answers, for one line of cells against its clue, which cells
// every consistent placement agrees on. It builds two tables: fwd says the
// first j blocks fit in the first i cells, bwd says blocks j..k-1 fit from
// cell i on. A cell can be empty when some split of the blocks leaves it
// out, and filled when some block covers it with both sides fitting.
// ---------------------------------------------------------------------------
class LineSolver {
  constructor(maxLen, maxBlocks) {
    const W1 = maxLen + 1;
    const W2 = maxLen + 2;
    this.fwd = new Uint8Array((maxBlocks + 1) * W1);
    this.bwd = new Uint8Array((maxBlocks + 1) * W2);
    this.preE = new Int32Array(maxLen + 1);
    this.preF = new Int32Array(maxLen + 1);
    this.fillMark = new Int32Array(maxLen + 1);
    this.W1 = W1;
    this.W2 = W2;
  }

  // Writes the settled cells into `out` (same length as `line`) and returns
  // true, or false when no placement of the blocks fits the line.
  solve(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const { fwd, bwd, preE, preF, W1, W2 } = this;
    // No full-table clears: every fwd cell is written before it is read
    // except fwd[j][0] for j >= 1 (no block fits in zero cells, so 0),
    // and every bwd cell except bwd[j][L] for j < k (no block fits past
    // the end of the line, so 0). The two edge writes below set those.
    for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
    for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
    for (let i = 0; i < L; i++) {
      preE[i + 1] = preE[i] + (line[i] === EMPTY ? 1 : 0);
      preF[i + 1] = preF[i] + (line[i] === FILLED ? 1 : 0);
    }
    const hasEmpty = (a, b) => preE[b] - preE[a] > 0;
    const hasFilled = (a, b) => preF[b] - preF[a] > 0;

    for (let i = 0; i <= L; i++) fwd[i] = hasFilled(0, i) ? 0 : 1;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (fwd[base + i - 1] && line[i - 1] !== FILLED) ok = 1;
        const s = i - len;
        if (!ok && s >= 0 && !hasEmpty(s, i)) {
          if (j === 1) ok = fwd[s] ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) ok = 1;
        }
        fwd[base + i] = ok;
      }
    }
    if (!fwd[k * W1 + L]) return false;

    const kbase = k * W2;
    for (let i = 0; i <= L; i++) bwd[kbase + i] = hasFilled(i, L) ? 0 : 1;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
        const e = i + len;
        if (!ok && e <= L && !hasEmpty(i, e)) {
          if (j === k - 1) ok = bwd[kbase + e] ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) ok = 1;
        }
        bwd[base + i] = ok;
      }
    }

    // fillMark marks the cells some feasible placement of a block covers:
    // one check per (block, start) pair, then a prefix sum over the marks.
    const fillMark = this.fillMark;
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (hasEmpty(s, s + len)) continue;
        const left = j === 0 ? fwd[s] : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1];
        if (!left) continue;
        const e = s + len;
        const right = j === k - 1 ? bwd[kbase + e] : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1];
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      // A filled cell cannot be empty: the split below covers the blocks
      // on either side of it but never the cell itself. Likewise an empty
      // cell cannot be filled.
      let canEmpty = 0;
      if (line[c] !== FILLED) {
        for (let j = 0; j <= k; j++) {
          if (fwd[j * W1 + c] && bwd[j * W2 + c + 1]) { canEmpty = 1; break; }
        }
      }
      run += fillMark[c];
      const canFill = line[c] === EMPTY ? 0 : run > 0 ? 1 : 0;
      if (!canFill && !canEmpty) return false;
      out[c] = canFill && canEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// The solver: propagation, probing, search. One instance of it holds the
// scratch buffers for a puzzle, so repeated solves allocate nothing.
// ---------------------------------------------------------------------------
class Solver {
  constructor(puzzle) {
    const { width: W, height: H, rows, cols } = puzzle;
    this.puzzle = puzzle;
    this.W = W;
    this.H = H;
    let maxBlocks = 0;
    for (const c of rows) maxBlocks = Math.max(maxBlocks, c.length);
    for (const c of cols) maxBlocks = Math.max(maxBlocks, c.length);
    this.line = new LineSolver(Math.max(W, H), maxBlocks);
    this.rowBuf = new Int8Array(W);
    this.rowOut = new Int8Array(W);
    this.colBuf = new Int8Array(H);
    this.colOut = new Int8Array(H);
    this.rowDirty = new Uint8Array(H);
    this.colDirty = new Uint8Array(W);
    this.work = 0;
    this.budget = Infinity;
    this.outOfBudget = false;
  }

  // Line solving to a fixed point. `grid` changes in place. rowDirty and
  // colDirty name the lines that still need a look; pass null for all.
  // Returns 'solved', 'stuck', 'contradiction', or 'budget'.
  propagate(grid, rowDirty, colDirty) {
    const { W, H, puzzle } = this;
    const rd = rowDirty ?? this.rowDirty.fill(1);
    const cd = colDirty ?? this.colDirty.fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rd[y]) continue;
        rd[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) { this.outOfBudget = true; return 'budget'; }
        if (!this.line.solve(this.rowBuf, puzzle.rows[y], this.rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
            cd[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!cd[x]) continue;
        cd[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) { this.outOfBudget = true; return 'budget'; }
        if (!this.line.solve(this.colBuf, puzzle.cols[x], this.colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rd[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    // A full grid still has to fit every clue: lines with no unknown cell
    // were skipped above, so check them all here.
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  // Whether a full grid satisfies every row and column clue.
  verify(grid) {
    const { W, H, puzzle } = this;
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const clueOf = (cells) => {
      const out = [];
      let run = 0;
      for (const c of cells) {
        if (c === FILLED) run++;
        else if (run > 0) { out.push(run); run = 0; }
      }
      if (run > 0) out.push(run);
      return out;
    };
    for (let y = 0; y < H; y++) {
      if (!same(clueOf(grid.subarray(y * W, (y + 1) * W)), puzzle.rows[y])) return false;
    }
    for (let x = 0; x < W; x++) {
      const col = [];
      for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
      if (!same(clueOf(col), puzzle.cols[x])) return false;
    }
    return true;
  }

  // One trial: set `cell` to `value` on a copy and propagate from its line.
  trial(grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const rd = new Uint8Array(this.H);
    const cd = new Uint8Array(this.W);
    rd[(cell / this.W) | 0] = 1;
    cd[cell % this.W] = 1;
    const status = this.propagate(g, rd, cd);
    return { grid: g, status };
  }

  // Probing: every unknown cell tried both ways. A value that contradicts
  // is ruled out, and cells both trials agree on are kept. Runs until a
  // full pass changes nothing. Returns 'solved', 'stuck',
  // 'contradiction', or 'budget'.
  probe(grid) {
    let status = this.propagate(grid, null, null);
    if (status !== 'stuck') return status;
    for (let moved = true; moved;) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
        const b = this.trial(grid, cell, EMPTY);
        if (this.outOfBudget) return 'budget';
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
        let changed = false;
        if (a.status === 'contradiction') {
          grid[cell] = EMPTY;
          changed = true;
        } else if (b.status === 'contradiction') {
          grid[cell] = FILLED;
          changed = true;
        } else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i];
              changed = true;
            }
          }
        }
        if (changed) {
          moved = true;
          status = this.propagate(grid, null, null);
          if (status !== 'stuck') return status;
        }
      }
    }
    return 'stuck';
  }

  // The unknown cell to branch on: the first unknown cell of the line with
  // the fewest unknown cells.
  branchCell(grid) {
    const { W, H } = this;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    return best;
  }

  // Depth-first search from `grid` (changed in place on success). Probing
  // runs at the root only; deeper nodes settle by line solving alone, which
  // keeps the search fast on the wide grids. Returns true when solved.
  search(grid) {
    const status = this.probe(grid);
    if (status === 'solved') return true;
    if (status !== 'stuck') return false;
    const cell = this.branchCell(grid);
    if (cell < 0) return false;
    for (const value of [FILLED, EMPTY]) {
      if (this.outOfBudget) return false;
      const g = grid.slice();
      g[cell] = value;
      const rd = new Uint8Array(this.H);
      const cd = new Uint8Array(this.W);
      rd[(cell / this.W) | 0] = 1;
      cd[cell % this.W] = 1;
      const s = this.propagate(g, rd, cd);
      if (s === 'solved') { grid.set(g); return true; }
      if (s !== 'stuck') continue;
      if (this.descend(g)) { grid.set(g); return true; }
    }
    return false;
  }

  descend(grid) {
    const cell = this.branchCell(grid);
    if (cell < 0) return false;
    for (const value of [FILLED, EMPTY]) {
      if (this.outOfBudget) return false;
      const g = grid.slice();
      g[cell] = value;
      const rd = new Uint8Array(this.H);
      const cd = new Uint8Array(this.W);
      rd[(cell / this.W) | 0] = 1;
      cd[cell % this.W] = 1;
      const s = this.propagate(g, rd, cd);
      if (s === 'solved') { grid.set(g); return true; }
      if (s !== 'stuck') continue;
      if (this.descend(g)) { grid.set(g); return true; }
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Input and output
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// Work budget for the whole run, counted in line solves. Round 1 timed
// out on the server at a 600k budget (~19 s on this machine, over 60 s
// on the grader's 1 CPU), so the budget is halved. Sizing from the
// practice set: the six puzzles that solve need at most ~95k line solves
// each (the hardest, 44x43, takes 94,237), while the four big grids
// burn a full cap for zero points, so no single puzzle gets more than
// 100k and the whole set stays near 300k line solves — about 9 s here,
// about 30 s on a grader three times slower. Verified on the practice
// set: score 600,000 (i001–i006 solved, i007–i010 zero), stable across
// two grade-local runs, and the direct run takes 7.9 s wall here.
const TOTAL_BUDGET = 300000;
const PER_PUZZLE_CAP = 100000;
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

let remaining = TOTAL_BUDGET;
for (const id of readdirSync(IN).sort()) {
  const puzzle = readPuzzle(readFileSync(join(IN, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle);
  solver.budget = Math.min(remaining, PER_PUZZLE_CAP);
  const grid = new Int8Array(puzzle.width * puzzle.height);
  solver.search(grid);
  remaining -= solver.work;
  if (remaining < 0) remaining = 0;
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), gridText(puzzle, grid));
}
