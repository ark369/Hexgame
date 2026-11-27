/**
 * Exact Hexcells Infinite ruleset definitions and clue evaluators.
 *
 * Key authentic Hexcells Infinite rules encoded here:
 * 1. Black cell clues count BLUE cells among immediate 6 neighbors (distance 1).
 *    - Cell {n} / -n- DO NOT ignore gaps (a missing cell in the 6-ring breaks adjacency).
 *    - Slots 5 (NW) and 0 (N) wrap around and ARE adjacent if both exist.
 * 2. Blue cell (flower) clues count OTHER BLUE cells within hex distance <= 2 (up to 18 cells).
 *    - The blue flower cell itself is NEVER included in its own count.
 *    - Flowers are always plain integers.
 * 3. Column & diagonal line clues count BLUE cells along the ray from the header.
 *    - Line {n} / -n- IGNORE GAPS ("Column numbers ignore gaps"): consecutiveness is
 *      evaluated strictly over the ordered sequence of existing cells along that line.
 * 4. Global REMAINING counter equals total unfound BLUE cells on the board.
 */

export const CELL_UNKNOWN = -1;
export const CELL_BLACK = 0;
export const CELL_BLUE = 1;

export const CLUE_PLAIN = 'plain';
export const CLUE_CONSECUTIVE = 'consecutive';
export const CLUE_NONCONSECUTIVE = 'nonconsecutive';

export function formatClue(count, mode = CLUE_PLAIN) {
  if (mode === CLUE_CONSECUTIVE) return `{${count}}`;
  if (mode === CLUE_NONCONSECUTIVE) return `-${count}-`;
  return String(count);
}

/**
 * Checks whether a 6-bit mask representing blue cells in the 6-ring (slots 0..5 clockwise)
 * forms a single contiguous arc. Gaps are represented simply by 0 bits.
 *
 * Theorem: On a 6-cycle, a non-empty proper subset has exactly C connected components
 * where C = number of clockwise 1->0 transitions i -> (i+1)%6.
 */
export function isRingMaskContiguous(mask6) {
  if (mask6 === 0 || mask6 === 63) return true;
  let transitions = 0;
  for (let i = 0; i < 6; i++) {
    const cur = (mask6 >> i) & 1;
    const nxt = (mask6 >> ((i + 1) % 6)) & 1;
    if (cur && !nxt) transitions++;
  }
  return transitions === 1;
}

export function popcount6(mask6) {
  let c = 0;
  let m = mask6 & 63;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

/**
 * Evaluates a black cell's 6-ring clue against the true solution array.
 * `ringSlots` is an array of length 6 containing cell indices (or -1 for missing gaps).
 */
export function evaluateBlackCellClue(ringSlots, solution) {
  let existMask = 0;
  let blueMask = 0;
  let count = 0;
  let existCount = 0;

  for (let i = 0; i < 6; i++) {
    const idx = ringSlots[i];
    if (idx >= 0) {
      existMask |= 1 << i;
      existCount++;
      if (solution[idx] === CELL_BLUE) {
        blueMask |= 1 << i;
        count++;
      }
    }
  }

  const contiguous = isRingMaskContiguous(blueMask);

  // Check whether {n} / -n- is informative (both contiguous and non-contiguous subsets of size `count` exist)
  let canUseModifier = false;
  if (count >= 2 && count < existCount) {
    let hasContig = false;
    let hasNonContig = false;
    for (let m = 0; m < 64; m++) {
      if ((m & ~existMask) !== 0) continue;
      if (popcount6(m) !== count) continue;
      if (isRingMaskContiguous(m)) hasContig = true;
      else hasNonContig = true;
      if (hasContig && hasNonContig) {
        canUseModifier = true;
        break;
      }
    }
  }

  return {
    count,
    existMask,
    existCount,
    contiguous,
    naturalMode: canUseModifier
      ? (contiguous ? CLUE_CONSECUTIVE : CLUE_NONCONSECUTIVE)
      : CLUE_PLAIN,
    canUseModifier,
  };
}

/**
 * Evaluates a column/diagonal line clue against the true solution array.
 * `lineCells` is the ordered array of EXISTING cell indices along the ray (gaps already excluded!).
 */
export function evaluateLineClue(lineCells, solution) {
  let count = 0;
  let firstBlue = -1;
  let lastBlue = -1;

  for (let i = 0; i < lineCells.length; i++) {
    if (solution[lineCells[i]] === CELL_BLUE) {
      count++;
      if (firstBlue === -1) firstBlue = i;
      lastBlue = i;
    }
  }

  const contiguous = count <= 1 || (lastBlue - firstBlue + 1 === count);
  const canUseModifier = count >= 2 && count < lineCells.length;

  return {
    count,
    length: lineCells.length,
    contiguous,
    naturalMode: canUseModifier
      ? (contiguous ? CLUE_CONSECUTIVE : CLUE_NONCONSECUTIVE)
      : CLUE_PLAIN,
    canUseModifier,
  };
}

/**
 * Evaluates a blue flower clue (other blue cells within hex distance 1..2).
 */
export function evaluateFlowerClue(flowerCells, solution) {
  let count = 0;
  for (let i = 0; i < flowerCells.length; i++) {
    if (solution[flowerCells[i]] === CELL_BLUE) count++;
  }
  return count;
}

/**
 * Precomputed Pascal's triangle up to n = 32 for fast exact line -n- counting.
 */
const BINOM = (() => {
  const MAX = 32;
  const tbl = Array.from({ length: MAX + 1 }, () => new Float64Array(MAX + 1));
  for (let n = 0; n <= MAX; n++) {
    tbl[n][0] = 1;
    tbl[n][n] = 1;
    for (let k = 1; k < n; k++) {
      tbl[n][k] = tbl[n - 1][k - 1] + tbl[n - 1][k];
    }
  }
  return tbl;
})();

export function nCr(n, k) {
  if (k < 0 || k > n) return 0;
  if (n <= 32) return BINOM[n][k];
  // Fallback for large n (capped safely since we only compare > L)
  let res = 1;
  const kk = Math.min(k, n - k);
  for (let i = 1; i <= kk; i++) {
    res = (res * (n - kk + i)) / i;
    if (res > 1e12) return 1e12;
  }
  return res;
}

/**
 * Verifies that a complete solution array satisfies EVERY clue on a puzzle board.
 * Used as an invariant check in both generator and test suite.
 */
export function verifyPuzzleCluesAgainstSolution(puzzle) {
  const { cells, lines, solution } = puzzle;
  const errors = [];

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (solution[i] === CELL_BLACK && cell.clue) {
      const ev = evaluateBlackCellClue(cell.ringSlots, solution);
      if (ev.count !== cell.clue.count) {
        errors.push(`Black cell ${i} count mismatch: clue=${cell.clue.count}, actual=${ev.count}`);
      }
      if (cell.clue.mode === CLUE_CONSECUTIVE && !ev.contiguous) {
        errors.push(`Black cell ${i} claims {${cell.clue.count}} but blues are not contiguous`);
      }
      if (cell.clue.mode === CLUE_NONCONSECUTIVE && ev.contiguous) {
        errors.push(`Black cell ${i} claims -${cell.clue.count}- but blues ARE contiguous`);
      }
    } else if (solution[i] === CELL_BLUE && cell.flowerClue !== null && cell.flowerClue !== undefined) {
      const actual = evaluateFlowerClue(cell.flowerCells, solution);
      if (actual !== cell.flowerClue) {
        errors.push(`Blue flower ${i} count mismatch: clue=${cell.flowerClue}, actual=${actual}`);
      }
    }
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const ev = evaluateLineClue(line.cells, solution);
    if (ev.count !== line.count) {
      errors.push(`Line ${li} count mismatch: clue=${line.count}, actual=${ev.count}`);
    }
    if (line.mode === CLUE_CONSECUTIVE && !ev.contiguous) {
      errors.push(`Line ${li} claims {${line.count}} but blues are not contiguous`);
    }
    if (line.mode === CLUE_NONCONSECUTIVE && ev.contiguous) {
      errors.push(`Line ${li} claims -${line.count}- but blues ARE contiguous`);
    }
  }

  return errors;
}
