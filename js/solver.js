/**
 * 3-Tier Pure-Logic Hexcells Infinite Solver, Instrumentation & Hint Engine.
 *
 * Guarantees zero-guessing solvability using strictly visible clues:
 * - Tier 1: Single-constraint exact deductions (plain counts, 6-ring {n}/-n-, gap-ignored line {n}/-n-, global remaining)
 * - Tier 2: Pairwise tandem deductions (overlapping subsets, shared hexes, {n}/-n- coupled pairs, global remaining)
 * - Tier 3: Multi-clue tandem deductions (3–6 interacting clues):
 *     * 3A: Connected-component exact backtracking (for isolated components or endgame <= 16 unknowns)
 *     * 3B: Local hub-cluster exact search (finds 3–5 clue flower/line/ring tandem locks even on 150-cell boards!)
 *     * 3C: 1-step "what-if" refutation & bifurcation consensus across already-visible clues
 *
 * Also instruments per-clue Tier 1 giveaway counts (`tier1ClueHits`) and multi-clue bottleneck counts
 * so Hard Mode can surgically eliminate autopilot clues and craft true multi-clue puzzles.
 */

import {
  CELL_UNKNOWN,
  CELL_BLACK,
  CELL_BLUE,
  CLUE_PLAIN,
  CLUE_CONSECUTIVE,
  CLUE_NONCONSECUTIVE,
  isRingMaskContiguous,
  popcount6,
  nCr,
  formatClue,
} from './rules.js';

/**
 * Builds the list of currently active (visible) constraints from `puzzle` and `state`.
 */
export function buildActiveConstraints(puzzle, state) {
  const constraints = [];
  const { cells, lines, totalBlue } = puzzle;

  // 1. Revealed black cell adjacency clues & revealed blue flower clues
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (state[i] === CELL_BLACK && cell.clue) {
      let hasUnk = false;
      let knownBlue = 0;
      for (let s = 0; s < 6; s++) {
        const nb = cell.ringSlots[s];
        if (nb >= 0) {
          const st = state[nb];
          if (st === CELL_BLUE) knownBlue++;
          else if (st === CELL_UNKNOWN) hasUnk = true;
        }
      }
      if (hasUnk || knownBlue !== cell.clue.count) {
        constraints.push({
          id: `black:${i}`,
          kind: 'ring',
          sourceIndex: i,
          cells: cell.neighbors,
          ringSlots: cell.ringSlots,
          count: cell.clue.count,
          mode: cell.clue.mode,
          label: `Black ${formatClue(cell.clue.count, cell.clue.mode)}`,
        });
      }
    } else if (state[i] === CELL_BLUE && cell.flowerClue !== null && cell.flowerClue !== undefined) {
      let hasUnk = false;
      let knownBlue = 0;
      for (let k = 0; k < cell.flowerCells.length; k++) {
        const st = state[cell.flowerCells[k]];
        if (st === CELL_BLUE) knownBlue++;
        else if (st === CELL_UNKNOWN) hasUnk = true;
      }
      if (hasUnk || knownBlue !== cell.flowerClue) {
        constraints.push({
          id: `flower:${i}`,
          kind: 'flower',
          sourceIndex: i,
          cells: cell.flowerCells,
          count: cell.flowerClue,
          mode: CLUE_PLAIN,
          label: `Blue Flower ${cell.flowerClue}`,
        });
      }
    }
  }

  // 2. Column & diagonal line clues (always visible)
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    let hasUnk = false;
    let knownBlue = 0;
    for (let k = 0; k < line.cells.length; k++) {
      const st = state[line.cells[k]];
      if (st === CELL_BLUE) knownBlue++;
      else if (st === CELL_UNKNOWN) hasUnk = true;
    }
    if (hasUnk || knownBlue !== line.count) {
      constraints.push({
        id: `line:${li}`,
        kind: 'line',
        sourceIndex: li,
        cells: line.cells,
        count: line.count,
        mode: line.mode,
        label: `${line.dirLabel} ${formatClue(line.count, line.mode)}`,
      });
    }
  }

  // 3. Global REMAINING blue cell counter
  if (!puzzle._allIndices || puzzle._allIndices.length !== cells.length) {
    puzzle._allIndices = Array.from({ length: cells.length }, (_, idx) => idx);
  }
  constraints.push({
    id: 'global',
    kind: 'global',
    sourceIndex: -1,
    cells: puzzle._allIndices,
    count: totalBlue,
    mode: CLUE_PLAIN,
    label: 'Remaining Counter',
  });

  return constraints;
}

/**
 * Enumerates valid 6-bit blue masks for a ring constraint consistent with `state`.
 */
function getValidRingMasks(constraint, state) {
  const { ringSlots, count, mode } = constraint;
  let existMask = 0;
  let fixedBlue = 0;
  let fixedBlack = 0;

  for (let s = 0; s < 6; s++) {
    const idx = ringSlots[s];
    if (idx >= 0) {
      existMask |= 1 << s;
      const st = state[idx];
      if (st === CELL_BLUE) fixedBlue |= 1 << s;
      else if (st === CELL_BLACK) fixedBlack |= 1 << s;
    }
  }

  const masks = [];
  for (let m = 0; m < 64; m++) {
    if ((m & ~existMask) !== 0) continue;
    if ((m & fixedBlue) !== fixedBlue) continue;
    if ((m & fixedBlack) !== 0) continue;
    if (popcount6(m) !== count) continue;
    if (mode === CLUE_CONSECUTIVE && !isRingMaskContiguous(m)) continue;
    if (mode === CLUE_NONCONSECUTIVE && isRingMaskContiguous(m)) continue;
    masks.push(m);
  }
  return masks;
}

/**
 * Returns all valid start indices `s` for a contiguous `{n}` line constraint.
 */
function getValidLineContigStarts(lineCells, count, state) {
  const L = lineCells.length;
  const starts = [];
  if (count === 0) {
    for (let i = 0; i < L; i++) {
      if (state[lineCells[i]] === CELL_BLUE) return starts;
    }
    starts.push(-1);
    return starts;
  }
  if (count > L) return starts;

  for (let s = 0; s <= L - count; s++) {
    let ok = true;
    for (let i = 0; i < L; i++) {
      const st = state[lineCells[i]];
      const inside = i >= s && i < s + count;
      if (inside && st === CELL_BLACK) {
        ok = false;
        break;
      }
      if (!inside && st === CELL_BLUE) {
        ok = false;
        break;
      }
    }
    if (ok) starts.push(s);
  }
  return starts;
}

/**
 * Checks whether a single constraint is still satisfiable under `state`.
 */
export function isConstraintSatisfiable(constraint, state) {
  const { cells, count, mode, kind } = constraint;

  if (mode === CLUE_PLAIN) {
    let knownBlue = 0;
    let unk = 0;
    for (let i = 0; i < cells.length; i++) {
      const st = state[cells[i]];
      if (st === CELL_BLUE) knownBlue++;
      else if (st === CELL_UNKNOWN) unk++;
    }
    return knownBlue <= count && knownBlue + unk >= count;
  }

  if (kind === 'ring') {
    return getValidRingMasks(constraint, state).length > 0;
  }

  if (mode === CLUE_CONSECUTIVE) {
    return getValidLineContigStarts(cells, count, state).length > 0;
  }

  // Line -n- (non-consecutive)
  let knownBlue = 0;
  let unk = 0;
  for (let i = 0; i < cells.length; i++) {
    const st = state[cells[i]];
    if (st === CELL_BLUE) knownBlue++;
    else if (st === CELL_UNKNOWN) unk++;
  }
  const rem = count - knownBlue;
  if (rem < 0 || rem > unk) return false;
  const totalWays = nCr(unk, rem);
  const contigWays = getValidLineContigStarts(cells, count, state).length;
  return totalWays > contigWays;
}

/**
 * Tier 1: Single-constraint exact deductions.
 */
function runTier1(constraints, state) {
  const moveMap = new Map();

  for (let ci = 0; ci < constraints.length; ci++) {
    const c = constraints[ci];
    const { cells, count, mode, kind } = c;

    if (mode === CLUE_PLAIN) {
      let knownBlue = 0;
      const unk = [];
      for (let i = 0; i < cells.length; i++) {
        const st = state[cells[i]];
        if (st === CELL_BLUE) knownBlue++;
        else if (st === CELL_UNKNOWN) unk.push(cells[i]);
      }
      const rem = count - knownBlue;
      if (rem < 0 || rem > unk.length) {
        return { contradiction: true, moves: [] };
      }
      if (unk.length === 0) continue;
      if (rem === 0) {
        for (let i = 0; i < unk.length; i++) {
          if (!moveMap.has(unk[i])) {
            moveMap.set(unk[i], { index: unk[i], value: CELL_BLACK, sources: [c], tier: 1 });
          }
        }
      } else if (rem === unk.length) {
        for (let i = 0; i < unk.length; i++) {
          if (!moveMap.has(unk[i])) {
            moveMap.set(unk[i], { index: unk[i], value: CELL_BLUE, sources: [c], tier: 1 });
          }
        }
      }
    } else if (kind === 'ring') {
      const masks = getValidRingMasks(c, state);
      if (masks.length === 0) {
        return { contradiction: true, moves: [] };
      }
      let andMask = 63;
      let orMask = 0;
      for (let i = 0; i < masks.length; i++) {
        andMask &= masks[i];
        orMask |= masks[i];
      }
      for (let s = 0; s < 6; s++) {
        const idx = c.ringSlots[s];
        if (idx >= 0 && state[idx] === CELL_UNKNOWN) {
          if ((andMask >> s) & 1) {
            if (!moveMap.has(idx)) {
              moveMap.set(idx, { index: idx, value: CELL_BLUE, sources: [c], tier: 1 });
            }
          } else if (!((orMask >> s) & 1)) {
            if (!moveMap.has(idx)) {
              moveMap.set(idx, { index: idx, value: CELL_BLACK, sources: [c], tier: 1 });
            }
          }
        }
      }
    } else if (kind === 'line' && mode === CLUE_CONSECUTIVE) {
      const starts = getValidLineContigStarts(cells, count, state);
      if (starts.length === 0) {
        return { contradiction: true, moves: [] };
      }
      const L = cells.length;
      for (let i = 0; i < L; i++) {
        const idx = cells[i];
        if (state[idx] !== CELL_UNKNOWN) continue;
        let canBlue = false;
        let canBlack = false;
        for (let k = 0; k < starts.length; k++) {
          const s = starts[k];
          const inside = s >= 0 && i >= s && i < s + count;
          if (inside) canBlue = true;
          else canBlack = true;
          if (canBlue && canBlack) break;
        }
        if (canBlue && !canBlack) {
          if (!moveMap.has(idx)) {
            moveMap.set(idx, { index: idx, value: CELL_BLUE, sources: [c], tier: 1 });
          }
        } else if (!canBlue && canBlack) {
          if (!moveMap.has(idx)) {
            moveMap.set(idx, { index: idx, value: CELL_BLACK, sources: [c], tier: 1 });
          }
        }
      }
    } else if (kind === 'line' && mode === CLUE_NONCONSECUTIVE) {
      if (!isConstraintSatisfiable(c, state)) {
        return { contradiction: true, moves: [] };
      }
      const L = cells.length;
      for (let i = 0; i < L; i++) {
        const idx = cells[i];
        if (state[idx] !== CELL_UNKNOWN) continue;

        state[idx] = CELL_BLACK;
        const okBlack = isConstraintSatisfiable(c, state);
        state[idx] = CELL_BLUE;
        const okBlue = isConstraintSatisfiable(c, state);
        state[idx] = CELL_UNKNOWN;

        if (!okBlack && !okBlue) {
          return { contradiction: true, moves: [] };
        }
        if (okBlue && !okBlack) {
          if (!moveMap.has(idx)) {
            moveMap.set(idx, { index: idx, value: CELL_BLUE, sources: [c], tier: 1 });
          }
        } else if (!okBlue && okBlack) {
          if (!moveMap.has(idx)) {
            moveMap.set(idx, { index: idx, value: CELL_BLACK, sources: [c], tier: 1 });
          }
        }
      }
    }
  }

  return { contradiction: false, moves: Array.from(moveMap.values()) };
}

/**
 * Computes tightened [minBlue, maxBlue] on a subset `subsetSet` for a `{n}`/`-n-` constraint.
 */
function subsetBoundsForStructuredConstraint(c, subsetSet, state) {
  let minB = Infinity;
  let maxB = -Infinity;

  if (c.kind === 'ring') {
    const masks = getValidRingMasks(c, state);
    if (masks.length === 0) return { minB: 1, maxB: 0 };
    for (let k = 0; k < masks.length; k++) {
      const m = masks[k];
      let b = 0;
      for (let s = 0; s < 6; s++) {
        const idx = c.ringSlots[s];
        if (idx >= 0 && subsetSet.has(idx) && ((m >> s) & 1)) b++;
      }
      if (b < minB) minB = b;
      if (b > maxB) maxB = b;
    }
    return { minB, maxB };
  }

  if (c.kind === 'line' && c.mode === CLUE_CONSECUTIVE) {
    const starts = getValidLineContigStarts(c.cells, c.count, state);
    if (starts.length === 0) return { minB: 1, maxB: 0 };
    for (let k = 0; k < starts.length; k++) {
      const s = starts[k];
      let b = 0;
      for (let i = 0; i < c.cells.length; i++) {
        const idx = c.cells[i];
        if (subsetSet.has(idx) && s >= 0 && i >= s && i < s + c.count) b++;
      }
      if (b < minB) minB = b;
      if (b > maxB) maxB = b;
    }
    return { minB, maxB };
  }

  return null;
}

/**
 * Tier 2: Pairwise tandem deductions (2 overlapping constraints working together).
 */
function runTier2(constraints, state) {
  const moveMap = new Map();
  const nCells = state.length;

  const localInfo = [];
  let globalInfo = null;
  const cellToLocal = Array.from({ length: nCells }, () => []);

  for (let i = 0; i < constraints.length; i++) {
    const c = constraints[i];
    const unk = [];
    let knownBlue = 0;
    for (let k = 0; k < c.cells.length; k++) {
      const idx = c.cells[k];
      const st = state[idx];
      if (st === CELL_BLUE) knownBlue++;
      else if (st === CELL_UNKNOWN) unk.push(idx);
    }
    const rem = c.count - knownBlue;
    if (rem < 0 || rem > unk.length) {
      return { contradiction: true, moves: [] };
    }
    if (unk.length === 0) continue;

    const entry = { c, unk, unkSet: new Set(unk), rem };
    if (c.kind === 'global') {
      globalInfo = entry;
    } else {
      const id = localInfo.length;
      localInfo.push(entry);
      for (let k = 0; k < unk.length; k++) {
        cellToLocal[unk[k]].push(id);
      }
    }
  }

  const record = (arr, val, cA, cB) => {
    for (let k = 0; k < arr.length; k++) {
      const idx = arr[k];
      const prev = moveMap.get(idx);
      if (prev && prev.value !== val) return false;
      if (!prev) {
        moveMap.set(idx, { index: idx, value: val, sources: [cA, cB], tier: 2 });
      }
    }
    return true;
  };

  const evaluatePair = (A, B) => {
    const inter = [];
    const aOnly = [];
    for (let k = 0; k < A.unk.length; k++) {
      const idx = A.unk[k];
      if (B.unkSet.has(idx)) inter.push(idx);
      else aOnly.push(idx);
    }
    if (inter.length === 0) return true;

    const bOnly = [];
    for (let k = 0; k < B.unk.length; k++) {
      const idx = B.unk[k];
      if (!A.unkSet.has(idx)) bOnly.push(idx);
    }

    let minI = Math.max(0, A.rem - aOnly.length, B.rem - bOnly.length);
    let maxI = Math.min(inter.length, A.rem, B.rem);

    if (A.c.mode !== CLUE_PLAIN || B.c.mode !== CLUE_PLAIN) {
      const interSet = new Set(inter);
      if (A.c.mode !== CLUE_PLAIN) {
        const bnd = subsetBoundsForStructuredConstraint(A.c, interSet, state);
        if (bnd) {
          if (bnd.minB > minI) minI = bnd.minB;
          if (bnd.maxB < maxI) maxI = bnd.maxB;
        }
      }
      if (B.c.mode !== CLUE_PLAIN) {
        const bnd = subsetBoundsForStructuredConstraint(B.c, interSet, state);
        if (bnd) {
          if (bnd.minB > minI) minI = bnd.minB;
          if (bnd.maxB < maxI) maxI = bnd.maxB;
        }
      }
    }

    if (minI > maxI) return false;

    if (aOnly.length > 0) {
      if (A.rem - maxI === aOnly.length) {
        if (!record(aOnly, CELL_BLUE, A.c, B.c)) return false;
      }
      if (A.rem - minI === 0) {
        if (!record(aOnly, CELL_BLACK, A.c, B.c)) return false;
      }
    }

    if (bOnly.length > 0) {
      if (B.rem - maxI === bOnly.length) {
        if (!record(bOnly, CELL_BLUE, A.c, B.c)) return false;
      }
      if (B.rem - minI === 0) {
        if (!record(bOnly, CELL_BLACK, A.c, B.c)) return false;
      }
    }

    if (minI === inter.length) {
      if (!record(inter, CELL_BLUE, A.c, B.c)) return false;
    } else if (maxI === 0) {
      if (!record(inter, CELL_BLACK, A.c, B.c)) return false;
    }

    // Exact filtering for structured {n}/-n- constraint paired with another local constraint
    if (A.c.kind !== 'global' && B.c.kind !== 'global') {
      const filterStructured = (S, Other) => {
        if (S.c.kind === 'ring' && S.c.mode !== CLUE_PLAIN) {
          const masks = getValidRingMasks(S.c, state);
          let andM = 63;
          let orM = 0;
          let validCount = 0;
          for (let k = 0; k < masks.length; k++) {
            const m = masks[k];
            for (let s = 0; s < 6; s++) {
              const idx = S.c.ringSlots[s];
              if (idx >= 0 && S.unkSet.has(idx)) {
                state[idx] = ((m >> s) & 1) ? CELL_BLUE : CELL_BLACK;
              }
            }
            const ok = isConstraintSatisfiable(Other.c, state);
            for (let u = 0; u < S.unk.length; u++) state[S.unk[u]] = CELL_UNKNOWN;
            if (ok) {
              validCount++;
              andM &= m;
              orM |= m;
            }
          }
          if (validCount === 0) return false;
          for (let s = 0; s < 6; s++) {
            const idx = S.c.ringSlots[s];
            if (idx >= 0 && S.unkSet.has(idx)) {
              if ((andM >> s) & 1) {
                if (!record([idx], CELL_BLUE, S.c, Other.c)) return false;
              } else if (!((orM >> s) & 1)) {
                if (!record([idx], CELL_BLACK, S.c, Other.c)) return false;
              }
            }
          }
        } else if (S.c.kind === 'line' && S.c.mode === CLUE_CONSECUTIVE) {
          const starts = getValidLineContigStarts(S.c.cells, S.c.count, state);
          const validStarts = [];
          for (let k = 0; k < starts.length; k++) {
            const stPos = starts[k];
            for (let p = 0; p < S.c.cells.length; p++) {
              const idx = S.c.cells[p];
              if (S.unkSet.has(idx)) {
                state[idx] = (stPos >= 0 && p >= stPos && p < stPos + S.c.count) ? CELL_BLUE : CELL_BLACK;
              }
            }
            const ok = isConstraintSatisfiable(Other.c, state);
            for (let u = 0; u < S.unk.length; u++) state[S.unk[u]] = CELL_UNKNOWN;
            if (ok) validStarts.push(stPos);
          }
          if (validStarts.length === 0) return false;
          for (let p = 0; p < S.c.cells.length; p++) {
            const idx = S.c.cells[p];
            if (!S.unkSet.has(idx)) continue;
            let canB = false;
            let canK = false;
            for (let k = 0; k < validStarts.length; k++) {
              const stPos = validStarts[k];
              if (stPos >= 0 && p >= stPos && p < stPos + S.c.count) canB = true;
              else canK = true;
              if (canB && canK) break;
            }
            if (canB && !canK) {
              if (!record([idx], CELL_BLUE, S.c, Other.c)) return false;
            } else if (!canB && canK) {
              if (!record([idx], CELL_BLACK, S.c, Other.c)) return false;
            }
          }
        }
        return true;
      };

      if (!filterStructured(A, B)) return false;
      if (!filterStructured(B, A)) return false;
    }

    return true;
  };

  // 1. Overlapping local constraint pairs
  const numLocal = localInfo.length;
  const seenPair = new Uint32Array(numLocal);
  let stamp = 0;

  for (let i = 0; i < numLocal; i++) {
    const A = localInfo[i];
    stamp++;
    for (let k = 0; k < A.unk.length; k++) {
      const sharing = cellToLocal[A.unk[k]];
      for (let m = 0; m < sharing.length; m++) {
        const j = sharing[m];
        if (j <= i || seenPair[j] === stamp) continue;
        seenPair[j] = stamp;
        if (!evaluatePair(A, localInfo[j])) {
          return { contradiction: true, moves: [] };
        }
      }
    }
  }

  // 2. Global REMAINING paired against local constraints
  if (globalInfo) {
    const G = globalInfo;
    for (let i = 0; i < numLocal; i++) {
      const A = localInfo[i];
      const outsideCount = G.unk.length - A.unk.length;
      if (outsideCount <= 0) continue;
      const outsideRem = G.rem - A.rem;
      if (outsideRem < 0 || outsideRem > outsideCount) {
        return { contradiction: true, moves: [] };
      }
      if (outsideRem === 0 || outsideRem === outsideCount) {
        const val = outsideRem === 0 ? CELL_BLACK : CELL_BLUE;
        const outside = [];
        for (let k = 0; k < G.unk.length; k++) {
          const idx = G.unk[k];
          if (!A.unkSet.has(idx)) outside.push(idx);
        }
        if (!record(outside, val, A.c, G.c)) {
          return { contradiction: true, moves: [] };
        }
      }
    }
  }

  return { contradiction: false, moves: Array.from(moveMap.values()) };
}

/**
 * Propagates Tier 1 + Tier 2 to fixpoint on a cloned state using ALREADY-VISIBLE constraints.
 */
function propagateFixedConstraints(constraints, state) {
  while (true) {
    const t1 = runTier1(constraints, state);
    if (t1.contradiction) return false;
    if (t1.moves.length > 0) {
      for (let i = 0; i < t1.moves.length; i++) {
        state[t1.moves[i].index] = t1.moves[i].value;
      }
      continue;
    }
    const t2 = runTier2(constraints, state);
    if (t2.contradiction) return false;
    if (t2.moves.length > 0) {
      for (let i = 0; i < t2.moves.length; i++) {
        state[t2.moves[i].index] = t2.moves[i].value;
      }
      continue;
    }
    break;
  }
  for (let i = 0; i < constraints.length; i++) {
    if (!isConstraintSatisfiable(constraints[i], state)) return false;
  }
  return true;
}

/**
 * Exact bounded backtracking over a cluster of variables + constraints (100% sound for any subset of constraints!).
 */
function solveExactSubset(compVars, compCons, state, totalUnk, remGlobal, useExactGlobal, maxNodes) {
  const kVars = compVars.length;
  if (kVars === 0) return [];

  const varConsList = compVars.map((v) => compCons.filter((c) => c.cells.includes(v)));
  const order = compVars
    .map((v, i) => ({ v, deg: varConsList[i].length }))
    .sort((a, b) => b.deg - a.deg)
    .map((o) => o.v);

  const orderedCons = order.map((v) => compCons.filter((c) => c.cells.includes(v)));

  const outsideUnk = totalUnk - kVars;
  const minCompBlue = useExactGlobal ? remGlobal : Math.max(0, remGlobal - outsideUnk);
  const maxCompBlue = useExactGlobal ? remGlobal : Math.min(kVars, remGlobal);

  const seenBlue = new Uint8Array(kVars);
  const seenBlack = new Uint8Array(kVars);
  let nodes = 0;
  let aborted = false;
  let solCount = 0;

  const work = state.slice();

  const dfs = (depth, bluesSoFar) => {
    if (aborted) return;
    nodes++;
    if (nodes > maxNodes) {
      aborted = true;
      return;
    }

    const left = kVars - depth;
    if (bluesSoFar > maxCompBlue || bluesSoFar + left < minCompBlue) return;

    if (depth === kVars) {
      solCount++;
      for (let i = 0; i < kVars; i++) {
        if (work[order[i]] === CELL_BLUE) seenBlue[i] = 1;
        else seenBlack[i] = 1;
      }
      return;
    }

    const v = order[depth];
    const checkCons = orderedCons[depth];

    work[v] = CELL_BLACK;
    let ok = true;
    for (let i = 0; i < checkCons.length; i++) {
      if (!isConstraintSatisfiable(checkCons[i], work)) {
        ok = false;
        break;
      }
    }
    if (ok) dfs(depth + 1, bluesSoFar);

    work[v] = CELL_BLUE;
    ok = true;
    for (let i = 0; i < checkCons.length; i++) {
      if (!isConstraintSatisfiable(checkCons[i], work)) {
        ok = false;
        break;
      }
    }
    if (ok) dfs(depth + 1, bluesSoFar + 1);

    work[v] = CELL_UNKNOWN;
  };

  dfs(0, 0);

  const moves = [];
  if (!aborted && solCount > 0) {
    for (let i = 0; i < kVars; i++) {
      if (seenBlue[i] && !seenBlack[i]) {
        moves.push({ index: order[i], value: CELL_BLUE, sources: compCons.slice(0, 3), tier: 3, proof: 'cluster' });
      } else if (!seenBlue[i] && seenBlack[i]) {
        moves.push({ index: order[i], value: CELL_BLACK, sources: compCons.slice(0, 3), tier: 3, proof: 'cluster' });
      }
    }
  }
  return moves;
}

/**
 * Tier 3A & 3B: Connected-component exact search + Local Hub-Cluster exact search!
 * Finds 3–5 clue tandem deductions (e.g. flower + 2 lines + 2 black cells) even on 150-cell boards!
 */
function runTier3ComponentsAndClusters(
  constraints,
  state,
  totalBlue,
  maxCompVars = 15,
  maxNodes = 2500,
  maxHubClusters = 16,
  maxLocalVars = 13
) {
  const localConstraints = constraints.filter((c) => c.kind !== 'global');
  let totalUnk = 0;
  let totalKnownBlue = 0;
  for (let i = 0; i < state.length; i++) {
    if (state[i] === CELL_UNKNOWN) totalUnk++;
    else if (state[i] === CELL_BLUE) totalKnownBlue++;
  }
  const remGlobal = totalBlue - totalKnownBlue;

  const varToCons = new Map();
  const activeLocal = [];
  for (let ci = 0; ci < localConstraints.length; ci++) {
    const c = localConstraints[ci];
    const unk = [];
    for (let k = 0; k < c.cells.length; k++) {
      if (state[c.cells[k]] === CELL_UNKNOWN) unk.push(c.cells[k]);
    }
    if (unk.length === 0) continue;
    const entry = { c, unk, unkSet: new Set(unk) };
    const idx = activeLocal.length;
    activeLocal.push(entry);
    for (let k = 0; k < unk.length; k++) {
      const v = unk[k];
      if (!varToCons.has(v)) varToCons.set(v, []);
      varToCons.get(v).push(idx);
    }
  }

  // 3A. Connected components of local constraints
  const visitedCons = new Uint8Array(activeLocal.length);
  for (let start = 0; start < activeLocal.length; start++) {
    if (visitedCons[start]) continue;
    const queue = [start];
    visitedCons[start] = 1;
    const compCons = [];
    const compVarSet = new Set();

    while (queue.length > 0) {
      const ci = queue.shift();
      const entry = activeLocal[ci];
      compCons.push(entry.c);
      for (let k = 0; k < entry.unk.length; k++) {
        const v = entry.unk[k];
        if (!compVarSet.has(v)) {
          compVarSet.add(v);
          const nbrs = varToCons.get(v) || [];
          for (let n = 0; n < nbrs.length; n++) {
            if (!visitedCons[nbrs[n]]) {
              visitedCons[nbrs[n]] = 1;
              queue.push(nbrs[n]);
            }
          }
        }
      }
    }

    if (compCons.length >= 2 && compVarSet.size <= maxCompVars) {
      const compVars = Array.from(compVarSet);
      const found = solveExactSubset(compVars, compCons, state, totalUnk, remGlobal, compVars.length === totalUnk, maxNodes);
      if (found.length > 0) return found;
    }
  }

  // Endgame global check when entire board has <= maxCompVars unknowns
  if (totalUnk > 0 && totalUnk <= maxCompVars) {
    const allUnk = [];
    for (let i = 0; i < state.length; i++) {
      if (state[i] === CELL_UNKNOWN) allUnk.push(i);
    }
    const found = solveExactSubset(allUnk, activeLocal.map((e) => e.c), state, totalUnk, remGlobal, true, maxNodes);
    if (found.length > 0) return found;
  }

  // 3B. Local Hub-Cluster Exact Search (for large components on big boards!)
  if (maxHubClusters <= 0) return [];
  const seenClusterKeys = new Set();
  const maxLocalNodes = Math.min(1200, maxNodes);

  const hubIndices = activeLocal
    .map((e, i) => ({
      i,
      pri: (e.c.kind === 'flower' ? 30 : e.c.mode !== CLUE_PLAIN ? 20 : 10) - e.unk.length,
    }))
    .sort((a, b) => b.pri - a.pri)
    .slice(0, maxHubClusters)
    .map((o) => o.i);

  for (let hi = 0; hi < hubIndices.length; hi++) {
    const hubIdx = hubIndices[hi];
    const hub = activeLocal[hubIdx];
    if (hub.unk.length > maxLocalVars) continue;

    // Find all neighboring constraints overlapping hub, scored by overlap ratio
    const overlapCounts = new Map();
    for (let k = 0; k < hub.unk.length; k++) {
      const sharing = varToCons.get(hub.unk[k]) || [];
      for (let m = 0; m < sharing.length; m++) {
        const otherIdx = sharing[m];
        if (otherIdx === hubIdx) continue;
        overlapCounts.set(otherIdx, (overlapCounts.get(otherIdx) || 0) + 1);
      }
    }

    const neighbors = Array.from(overlapCounts.entries())
      .map(([idx, ov]) => ({
        idx,
        ov,
        added: activeLocal[idx].unk.length - ov,
      }))
      .sort((a, b) => a.added - b.added || b.ov - a.ov);

    const clusterCons = [hub.c];
    const clusterVars = new Set(hub.unk);

    for (let ni = 0; ni < neighbors.length && clusterCons.length < 5; ni++) {
      const nb = activeLocal[neighbors[ni].idx];
      let newCount = 0;
      for (let k = 0; k < nb.unk.length; k++) {
        if (!clusterVars.has(nb.unk[k])) newCount++;
      }
      if (clusterVars.size + newCount <= maxLocalVars) {
        clusterCons.push(nb.c);
        for (let k = 0; k < nb.unk.length; k++) clusterVars.add(nb.unk[k]);
      }
    }

    if (clusterCons.length < 3) continue;
    const varArr = Array.from(clusterVars).sort((a, b) => a - b);
    const key = varArr.join(',');
    if (seenClusterKeys.has(key)) continue;
    seenClusterKeys.add(key);

    const found = solveExactSubset(varArr, clusterCons, state, totalUnk, remGlobal, varArr.length === totalUnk, maxLocalNodes);
    if (found.length > 0) return found;
  }

  return [];
}

/**
 * Tier 3C: 1-Step "What-If" Refutation & Bifurcation Consensus.
 */
function runTier3Refutation(constraints, state, maxCandidates = 24) {
  const deg = new Map();
  for (let ci = 0; ci < constraints.length; ci++) {
    const c = constraints[ci];
    if (c.kind === 'global') continue;
    for (let k = 0; k < c.cells.length; k++) {
      const idx = c.cells[k];
      if (state[idx] === CELL_UNKNOWN) {
        deg.set(idx, (deg.get(idx) || 0) + 1);
      }
    }
  }

  const candidates = Array.from(deg.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCandidates)
    .map((e) => e[0]);

  for (let i = 0; i < candidates.length; i++) {
    const u = candidates[i];

    const sBlue = state.slice();
    sBlue[u] = CELL_BLUE;
    const okBlue = propagateFixedConstraints(constraints, sBlue);

    const sBlack = state.slice();
    sBlack[u] = CELL_BLACK;
    const okBlack = propagateFixedConstraints(constraints, sBlack);

    if (!okBlue && !okBlack) {
      return { contradiction: true, moves: [] };
    }
    if (!okBlue && okBlack) {
      return {
        contradiction: false,
        moves: [{
          index: u,
          value: CELL_BLACK,
          sources: constraints.filter((c) => c.kind !== 'global' && c.cells.includes(u)).slice(0, 3),
          tier: 3,
          proof: 'contradiction',
        }],
      };
    }
    if (okBlue && !okBlack) {
      return {
        contradiction: false,
        moves: [{
          index: u,
          value: CELL_BLUE,
          sources: constraints.filter((c) => c.kind !== 'global' && c.cells.includes(u)).slice(0, 3),
          tier: 3,
          proof: 'contradiction',
        }],
      };
    }

    const consensus = [];
    for (let w = 0; w < state.length; w++) {
      if (state[w] === CELL_UNKNOWN && sBlue[w] !== CELL_UNKNOWN && sBlue[w] === sBlack[w]) {
        consensus.push({
          index: w,
          value: sBlue[w],
          sources: constraints.filter((c) => c.kind !== 'global' && (c.cells.includes(w) || c.cells.includes(u))).slice(0, 3),
          tier: 3,
          proof: 'consensus',
        });
      }
    }
    if (consensus.length > 0) {
      return { contradiction: false, moves: consensus };
    }
  }

  return { contradiction: false, moves: [] };
}

/**
 * Finds the next logically deducible move(s) from the player's CURRENT board state.
 */
export function findNextLogicalStep(puzzle, state, maxTier = 3, options = {}) {
  const constraints = buildActiveConstraints(puzzle, state);

  const t1 = runTier1(constraints, state);
  if (t1.contradiction) return { contradiction: true, tier: 1, moves: [] };
  if (t1.moves.length > 0) return { contradiction: false, tier: 1, moves: t1.moves };

  if (maxTier < 2) return { contradiction: false, tier: 0, moves: [] };

  const t2 = runTier2(constraints, state);
  if (t2.contradiction) return { contradiction: true, tier: 2, moves: [] };
  if (t2.moves.length > 0) return { contradiction: false, tier: 2, moves: t2.moves };

  if (maxTier < 3) return { contradiction: false, tier: 0, moves: [] };

  const t3c = runTier3ComponentsAndClusters(
    constraints,
    state,
    puzzle.totalBlue,
    options.maxCompVars ?? 15,
    options.maxCompNodes ?? 2500,
    options.maxHubClusters ?? 16,
    options.maxLocalVars ?? 13
  );
  if (t3c.length > 0) return { contradiction: false, tier: 3, moves: t3c };

  const t3r = runTier3Refutation(constraints, state, options.maxRefuteCandidates ?? 24);
  if (t3r.contradiction) return { contradiction: true, tier: 3, moves: [] };
  if (t3r.moves.length > 0) return { contradiction: false, tier: 3, moves: t3r.moves };

  return { contradiction: false, tier: 0, moves: [] };
}

/**
 * Simulates a complete human pure-logic solve of `puzzle` from its initial revealed cells.
 * Tracks detailed multi-clue bottleneck counts & per-clue Tier 1 hit counts for Hard Mode sculpting.
 */
export function solvePuzzle(puzzle, options = {}) {
  const maxTier = options.maxTier ?? 3;
  const trackHits = Boolean(options.trackHits);
  const n = puzzle.cells.length;
  const state = new Int8Array(n);
  state.fill(CELL_UNKNOWN);

  for (let i = 0; i < puzzle.initialRevealed.length; i++) {
    const idx = puzzle.initialRevealed[i];
    state[idx] = puzzle.solution[idx];
  }

  let unknowns = n - puzzle.initialRevealed.length;
  let maxTierUsed = 1;
  const tierCounts = { 1: 0, 2: 0, 3: 0 }; // number of distinct waves at each tier
  const tierCells = { 1: 0, 2: 0, 3: 0 };  // number of cells unlocked at each tier
  const tier1ClueHits = trackHits ? new Map() : null;
  let usedGlobalRemaining = false;
  let firstBottleneckDepth = -1;
  let totalUnlocked = 0;

  while (unknowns > 0) {
    const step = findNextLogicalStep(puzzle, state, maxTier, options);
    if (step.contradiction) {
      return {
        solved: false,
        contradiction: true,
        state,
        remainingUnknown: unknowns,
        maxTier: maxTierUsed,
        tierCounts,
        tierCells,
        tier1ClueHits,
        usedGlobalRemaining,
        firstBottleneckDepth,
      };
    }
    if (step.moves.length === 0) break;

    if (step.tier > maxTierUsed) maxTierUsed = step.tier;
    tierCounts[step.tier]++;
    if (step.tier >= 2 && firstBottleneckDepth === -1) {
      firstBottleneckDepth = totalUnlocked;
    }

    let applied = 0;
    for (let i = 0; i < step.moves.length; i++) {
      const m = step.moves[i];
      if (state[m.index] === CELL_UNKNOWN) {
        if (m.value !== puzzle.solution[m.index]) {
          throw new Error(
            `Solver soundness bug! Deduced cell ${m.index}=${m.value} (tier ${step.tier}) but solution=${puzzle.solution[m.index]}`
          );
        }
        state[m.index] = m.value;
        unknowns--;
        applied++;
        totalUnlocked++;
        tierCells[step.tier]++;
        if (m.sources && m.sources.some((s) => s.kind === 'global')) {
          usedGlobalRemaining = true;
        }
        if (trackHits && step.tier === 1 && m.sources) {
          for (let si = 0; si < m.sources.length; si++) {
            const id = m.sources[si].id;
            tier1ClueHits.set(id, (tier1ClueHits.get(id) || 0) + 1);
          }
        }
      }
    }
    if (applied === 0) break;
  }

  const stuckFrontier = [];
  if (unknowns > 0) {
    for (let i = 0; i < n; i++) {
      if (state[i] !== CELL_UNKNOWN) continue;
      const cell = puzzle.cells[i];
      const touchesRevealed = cell.neighbors.some((nb) => state[nb] !== CELL_UNKNOWN);
      if (touchesRevealed) stuckFrontier.push(i);
    }
    if (stuckFrontier.length === 0) {
      for (let i = 0; i < n; i++) {
        if (state[i] === CELL_UNKNOWN) stuckFrontier.push(i);
      }
    }
  }

  return {
    solved: unknowns === 0,
    contradiction: false,
    state,
    remainingUnknown: unknowns,
    maxTier: maxTierUsed,
    tierCounts,
    tierCells,
    tier1ClueHits,
    usedGlobalRemaining,
    firstBottleneckDepth,
    stuckFrontier,
  };
}
