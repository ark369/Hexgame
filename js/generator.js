/**
 * Portrait-Optimized Seeded Hexcells Infinite Puzzle Generator.
 *
 * Produces aesthetically pleasing, symmetric hex boards scaled naturally for
 * smartphone portrait screens, using the complete Hexcells Infinite ruleset
 * and mathematically verified for 100% zero-guessing logical solvability.
 */

import { createRng, randInt, pick, shuffle, mixSeed } from './rng.js';
import {
  RING_DIRS,
  LINE_DIRS,
  FLOWER_OFFSETS,
  coordKey,
  hexDistance,
  axialToPixel,
  lineHeaderPixel,
} from './hex.js';
import {
  CELL_BLACK,
  CELL_BLUE,
  CLUE_PLAIN,
  evaluateBlackCellClue,
  evaluateLineClue,
  evaluateFlowerClue,
  verifyPuzzleCluesAgainstSolution,
} from './rules.js';
import { solvePuzzle } from './solver.js';

export const DIFFICULTY_PRESETS = {
  small: {
    key: 'small',
    name: 'Compact',
    subtitle: 'Easy · Quick Break',
    targetMinCells: 20,
    targetMaxCells: 28,
    maxCols: 5,
    maxTier: 2,
    blueDensityMin: 0.44,
    blueDensityMax: 0.56,
    targetLinesMin: 3,
    targetLinesMax: 6,
    targetFlowersMax: 2,
    mysteryRatio: 0.12,
    minInitialRevealed: 2,
    maxAttempts: 2,
    wantTier2: false,
    wantTier3: false,
  },
  medium: {
    key: 'medium',
    name: 'Classic',
    subtitle: 'Medium · Phone Fit',
    targetMinCells: 32,
    targetMaxCells: 44,
    maxCols: 7,
    maxTier: 2,
    blueDensityMin: 0.45,
    blueDensityMax: 0.58,
    targetLinesMin: 5,
    targetLinesMax: 10,
    targetFlowersMax: 4,
    mysteryRatio: 0.22,
    minInitialRevealed: 2,
    maxAttempts: 3,
    wantTier2: true,
    wantTier3: false,
  },
  large: {
    key: 'large',
    name: 'Infinite',
    subtitle: 'Hard · Full Ruleset',
    targetMinCells: 46,
    targetMaxCells: 62,
    maxCols: 7,
    maxTier: 3,
    blueDensityMin: 0.44,
    blueDensityMax: 0.58,
    targetLinesMin: 7,
    targetLinesMax: 13,
    targetFlowersMax: 6,
    mysteryRatio: 0.28,
    minInitialRevealed: 1,
    maxAttempts: 4,
    wantTier2: true,
    wantTier3: true,
  },
  xl: {
    key: 'xl',
    name: 'Master',
    subtitle: 'XL · Pinch & Zoom',
    targetMinCells: 64,
    targetMaxCells: 82,
    maxCols: 9,
    maxTier: 3,
    blueDensityMin: 0.44,
    blueDensityMax: 0.57,
    targetLinesMin: 9,
    targetLinesMax: 16,
    targetFlowersMax: 8,
    mysteryRatio: 0.30,
    minInitialRevealed: 1,
    maxAttempts: 3,
    wantTier2: true,
    wantTier3: true,
  },
};

/**
 * Left-right mirror across q = 0 in flat-top axial coordinates.
 */
function mirrorLR(q, r) {
  return { q: -q, r: r + q };
}

/**
 * Top-bottom mirror across y = 0 in flat-top axial coordinates.
 */
function mirrorTB(q, r) {
  return { q, r: -r - q };
}

/**
 * Checks whether a set of axial coordinates is a single connected component
 * (or at most 2 reasonably sized clean islands for split templates).
 */
function countComponents(coords) {
  if (coords.length === 0) return 0;
  const set = new Set(coords.map((c) => coordKey(c.q, c.r)));
  const visited = new Set();
  let comps = 0;

  for (const c of coords) {
    const k = coordKey(c.q, c.r);
    if (visited.has(k)) continue;
    comps++;
    const queue = [c];
    visited.add(k);
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const d of RING_DIRS) {
        const nk = coordKey(cur.q + d.dq, cur.r + d.dr);
        if (set.has(nk) && !visited.has(nk)) {
          visited.add(nk);
          queue.push({ q: cur.q + d.dq, r: cur.r + d.dr });
        }
      }
    }
  }
  return comps;
}

/**
 * Generates a portrait-proportioned, symmetric hex shape tailored to the preset.
 * Shapes include tall hexagons, diamonds, hourglasses, rings, shields, arches,
 * and organically carved mirror-symmetric honeycombs with intentional gaps.
 */
function generateBoardShape(rng, preset) {
  const halfCols = Math.floor(preset.maxCols / 2); // 2 for 5 cols, 3 for 7 cols, 4 for 9 cols
  const templates = ['tallHex', 'diamond', 'hourglass', 'ring', 'shield', 'crystal', 'carved'];
  const template = pick(rng, templates);

  // Target vertical half-span (in yNorm units = r + q/2) to match portrait phone proportions
  const yHalfBase =
    preset.key === 'small' ? 2.5 :
    preset.key === 'medium' ? 3.5 :
    preset.key === 'large' ? 4.5 : 5.0;

  const coordMap = new Map();
  const addCoord = (q, r) => coordMap.set(coordKey(q, r), { q, r });
  const removeCoord = (q, r) => coordMap.delete(coordKey(q, r));

  // Build base portrait canvas
  for (let q = -halfCols; q <= halfCols; q++) {
    for (let r = -10; r <= 10; r++) {
      const y = r + q * 0.5;
      const absQ = Math.abs(q);
      const absY = Math.abs(y);

      let include = false;
      if (template === 'tallHex') {
        include = absY <= yHalfBase + 0.55 - absQ * 0.42;
      } else if (template === 'diamond') {
        include = absY <= yHalfBase + 0.8 - absQ * 0.72;
      } else if (template === 'hourglass') {
        const waist = absY < 1.1 ? halfCols - 1 : halfCols;
        include = absQ <= waist && absY <= yHalfBase + 0.35 - absQ * 0.25;
      } else if (template === 'ring') {
        const outer = absY <= yHalfBase + 0.65 - absQ * 0.38;
        const innerHole = hexDistance(0, 0, q, r) <= (preset.key === 'small' ? 0 : 1);
        include = outer && !innerHole;
      } else if (template === 'shield') {
        const topBound = -yHalfBase - 0.1 + absQ * 0.2;
        const botBound = yHalfBase + 0.7 - absQ * 0.75;
        include = y >= topBound && y <= botBound;
      } else if (template === 'crystal') {
        include = absY <= yHalfBase + 0.6 - absQ * 0.5;
      } else {
        // carved organic symmetric cluster
        include = absY <= yHalfBase + 0.55 - absQ * 0.32;
      }

      if (include) addCoord(q, r);
    }
  }

  // Carve symmetric gaps/notches so {n} / -n- and gap-crossing lines shine!
  const targetCount = randInt(rng, preset.targetMinCells, preset.targetMaxCells);
  const useFourWaySym = rng() < 0.45 && template !== 'shield';

  // First carve 1-3 intentional interior holes for Medium/Large/XL (great for Hexcells gaps!)
  const interiorHoleAttempts =
    preset.key === 'small' ? (rng() < 0.45 ? 1 : 0) :
    preset.key === 'medium' ? randInt(rng, 1, 2) :
    randInt(rng, 2, 4);

  for (let h = 0; h < interiorHoleAttempts && coordMap.size > targetCount + 2; h++) {
    const candidates = Array.from(coordMap.values()).filter(
      (c) => c.q >= 0 && Math.abs(c.q) < halfCols
    );
    if (candidates.length === 0) break;
    const chosen = pick(rng, candidates);
    const toRemove = [chosen, mirrorLR(chosen.q, chosen.r)];
    if (useFourWaySym) {
      toRemove.push(mirrorTB(chosen.q, chosen.r));
      const m = mirrorLR(chosen.q, chosen.r);
      toRemove.push(mirrorTB(m.q, m.r));
    }
    const backup = [];
    for (const p of toRemove) {
      const k = coordKey(p.q, p.r);
      if (coordMap.has(k)) {
        backup.push(coordMap.get(k));
        coordMap.delete(k);
      }
    }
    // Keep board connected and above minimum target
    const arr = Array.from(coordMap.values());
    if (arr.length < preset.targetMinCells || countComponents(arr) > 1) {
      for (const b of backup) addCoord(b.q, b.r);
    }
  }

  // Trim perimeter cells symmetrically down to targetCount
  let guard = 0;
  while (coordMap.size > targetCount && guard < 120) {
    guard++;
    const all = Array.from(coordMap.values());
    // Prefer trimming outer-edge cells (fewer neighbors) for clean silhouettes
    const outer = all.filter((c) => {
      if (c.q < 0) return false;
      let nbs = 0;
      for (const d of RING_DIRS) {
        if (coordMap.has(coordKey(c.q + d.dq, c.r + d.dr))) nbs++;
      }
      return nbs <= 4;
    });
    if (outer.length === 0) break;
    const chosen = pick(rng, outer);
    const toRemove = [chosen];
    if (chosen.q !== 0) toRemove.push(mirrorLR(chosen.q, chosen.r));
    if (useFourWaySym) {
      const tb = mirrorTB(chosen.q, chosen.r);
      toRemove.push(tb);
      if (tb.q !== 0) toRemove.push(mirrorLR(tb.q, tb.r));
    }

    const backup = [];
    for (const p of toRemove) {
      const k = coordKey(p.q, p.r);
      if (coordMap.has(k)) {
        backup.push(coordMap.get(k));
        coordMap.delete(k);
      }
    }
    const after = Array.from(coordMap.values());
    if (after.length < preset.targetMinCells || countComponents(after) > 1) {
      for (const b of backup) addCoord(b.q, b.r);
    }
  }

  // Sort cells top-to-bottom, left-to-right for deterministic indexing
  const cells = Array.from(coordMap.values()).sort((a, b) => {
    const ya = a.r + a.q * 0.5;
    const yb = b.r + b.q * 0.5;
    if (Math.abs(ya - yb) > 1e-6) return ya - yb;
    return a.q - b.q;
  });

  return { cells, template };
}

/**
 * Generates a realistic Hexcells blue/black assignment with natural runs & breaks.
 */
function generateSolution(rng, cells, coordToIdx, preset) {
  const n = cells.length;
  const targetDensity =
    preset.blueDensityMin + rng() * (preset.blueDensityMax - preset.blueDensityMin);
  const targetBlues = Math.max(4, Math.min(n - 4, Math.round(n * targetDensity)));

  const sol = new Int8Array(n);
  sol.fill(CELL_BLACK);

  // Subtle spatial correlation via random seed clusters + noise for rich {n} and -n- variety
  const scores = new Float64Array(n);
  for (let i = 0; i < n; i++) scores[i] = rng();

  // Gentle 1-pass neighbor smoothing (weight 0.32) so clusters and isolated cells both emerge
  const blended = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let cnt = 0;
    for (const d of RING_DIRS) {
      const nb = coordToIdx.get(coordKey(cells[i].q + d.dq, cells[i].r + d.dr));
      if (nb !== undefined) {
        sum += scores[nb];
        cnt++;
      }
    }
    const avg = cnt > 0 ? sum / cnt : 0.5;
    blended[i] = scores[i] * 0.68 + avg * 0.32;
  }

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => blended[b] - blended[a]);
  for (let i = 0; i < targetBlues; i++) {
    sol[order[i]] = CELL_BLUE;
  }

  return { solution: sol, totalBlue: targetBlues };
}

/**
 * Extracts all candidate non-overlapping outer-edge column/diagonal lines on the board.
 */
function buildCandidateLines(cells, solution) {
  const candidates = [];
  const cellPixels = cells.map((c) => axialToPixel(c.q, c.r, 1));

  for (const dir of LINE_DIRS) {
    const groups = new Map();
    for (let i = 0; i < cells.length; i++) {
      const { q, r } = cells[i];
      // Line invariant:
      //   col (0, 1):  q is constant, order by r ascending
      //   se  (1, 0):  r is constant, order by q ascending
      //   sw (-1, 1):  q + r is constant, order by r ascending
      let key;
      let orderVal;
      if (dir.id === 'col') {
        key = q;
        orderVal = r;
      } else if (dir.id === 'se') {
        key = r;
        orderVal = q;
      } else {
        key = q + r;
        orderVal = r;
      }
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ idx: i, orderVal, q, r });
    }

    for (const entries of groups.values()) {
      entries.sort((a, b) => a.orderVal - b.orderVal);
      if (entries.length < 2) continue;

      const first = entries[0];
      const headerPx = lineHeaderPixel(first.q, first.r, dir.dq, dir.dr, 1);

      // Ensure header doesn't crowd or collide with ANY cell on the board!
      let collidesCell = false;
      for (let i = 0; i < cells.length; i++) {
        if (i === first.idx) continue;
        const dx = headerPx.x - cellPixels[i].x;
        const dy = headerPx.y - cellPixels[i].y;
        if (dx * dx + dy * dy < 1.20 * 1.20) {
          collidesCell = true;
          break;
        }
      }
      if (collidesCell) continue;

      const lineCells = entries.map((e) => e.idx);
      const ev = evaluateLineClue(lineCells, solution);

      // Compute pixel start/end of guideline ray
      const last = entries[entries.length - 1];
      const startPx = axialToPixel(first.q, first.r, 1);
      const endPx = axialToPixel(last.q, last.r, 1);

      candidates.push({
        dirId: dir.id,
        dirLabel: dir.label,
        dq: dir.dq,
        dr: dir.dr,
        angleDeg: dir.angleDeg,
        firstQ: first.q,
        firstR: first.r,
        lastQ: last.q,
        lastR: last.r,
        headerPx,
        startPx,
        endPx,
        cells: lineCells,
        count: ev.count,
        naturalMode: ev.naturalMode,
        canUseModifier: ev.canUseModifier,
        mode: CLUE_PLAIN,
      });
    }
  }

  return candidates;
}

/**
 * Checks whether a candidate line header conflicts visually with any already-selected line headers.
 */
function headerConflicts(cand, activeLines) {
  for (let i = 0; i < activeLines.length; i++) {
    const other = activeLines[i];
    const dx = cand.headerPx.x - other.headerPx.x;
    const dy = cand.headerPx.y - other.headerPx.y;
    if (dx * dx + dy * dy < 1.05 * 1.05) return true;
  }
  return false;
}

/**
 * Generates a single candidate puzzle for (subSeed, preset) and guarantees 100% logic solvability.
 */
function generateCandidatePuzzle(subSeed, preset) {
  const rng = createRng(subSeed);
  const { cells: rawCoords, template } = generateBoardShape(rng, preset);
  const n = rawCoords.length;

  const coordToIdx = new Map();
  for (let i = 0; i < n; i++) {
    coordToIdx.set(coordKey(rawCoords[i].q, rawCoords[i].r), i);
  }

  const { solution, totalBlue } = generateSolution(rng, rawCoords, coordToIdx, preset);

  // Build cell structures with exact 6-ring neighbor slots and radius-2 flower cells
  const cells = rawCoords.map((c, idx) => {
    const ringSlots = [-1, -1, -1, -1, -1, -1];
    const neighbors = [];
    for (let s = 0; s < 6; s++) {
      const nb = coordToIdx.get(coordKey(c.q + RING_DIRS[s].dq, c.r + RING_DIRS[s].dr));
      if (nb !== undefined) {
        ringSlots[s] = nb;
        neighbors.push(nb);
      }
    }
    const flowerCells = [];
    for (let k = 0; k < FLOWER_OFFSETS.length; k++) {
      const f = coordToIdx.get(
        coordKey(c.q + FLOWER_OFFSETS[k].dq, c.r + FLOWER_OFFSETS[k].dr)
      );
      if (f !== undefined) flowerCells.push(f);
    }

    const blackEval = solution[idx] === CELL_BLACK ? evaluateBlackCellClue(ringSlots, solution) : null;
    const flowerVal = solution[idx] === CELL_BLUE ? evaluateFlowerClue(flowerCells, solution) : null;

    return {
      index: idx,
      q: c.q,
      r: c.r,
      ringSlots,
      neighbors,
      flowerCells,
      blackEval,
      flowerVal,
      // Active clues (will be sculpted below)
      clue: null,
      flowerClue: null,
    };
  });

  // 1. Initialize black cell clues (all black cells start with clues; eligible get {n}/-n- ~58%)
  for (let i = 0; i < n; i++) {
    if (solution[i] === CELL_BLACK) {
      const ev = cells[i].blackEval;
      const mode = ev.canUseModifier && rng() < 0.58 ? ev.naturalMode : CLUE_PLAIN;
      cells[i].clue = { count: ev.count, mode };
    }
  }

  // 2. Select initial candidate line clues (non-overlapping, preferring lines length >= 3)
  const allCandidateLines = buildCandidateLines(cells, solution);
  const shuffledLines = shuffle(rng, allCandidateLines).sort((a, b) => {
    // Slightly prefer lines >= 3 cells and lines with interesting {n}/-n- modifiers
    const sa = (a.cells.length >= 3 ? 2 : 0) + (a.canUseModifier ? 1 : 0);
    const sb = (b.cells.length >= 3 ? 2 : 0) + (b.canUseModifier ? 1 : 0);
    return sb - sa;
  });

  const activeLines = [];
  const unusedLines = [];
  const initialLineQuota = Math.min(shuffledLines.length, preset.targetLinesMax + 4);

  for (const cand of shuffledLines) {
    if (activeLines.length < initialLineQuota && !headerConflicts(cand, activeLines)) {
      cand.mode = cand.canUseModifier && rng() < 0.62 ? cand.naturalMode : CLUE_PLAIN;
      activeLines.push(cand);
    } else {
      unusedLines.push(cand);
    }
  }

  // 3. Select well-spaced candidate blue flower clues (distance >= 2 from each other, >= 4 flower neighbors)
  const blueIndices = shuffle(
    rng,
    cells
      .filter((c) => solution[c.index] === CELL_BLUE && c.flowerCells.length >= 5)
      .map((c) => c.index)
  );
  const activeFlowerIndices = [];
  for (const bi of blueIndices) {
    if (activeFlowerIndices.length >= preset.targetFlowersMax + 2) break;
    const tooClose = activeFlowerIndices.some(
      (other) => hexDistance(cells[bi].q, cells[bi].r, cells[other].q, cells[other].r) < 2
    );
    if (!tooClose) {
      cells[bi].flowerClue = cells[bi].flowerVal;
      activeFlowerIndices.push(bi);
    }
  }

  // 4. Pick initial revealed cells (2-3 black cells with helpful opening clues, e.g., 0 or all-blue or small)
  const blackIndices = cells
    .filter((c) => solution[c.index] === CELL_BLACK)
    .map((c) => c.index);

  // Score opening black cells: prefer cells that either immediately solve neighbors (0 or count==deg)
  // or sit nicely toward the center/edge
  const scoredOpeners = shuffle(rng, blackIndices).sort((a, b) => {
    const ea = cells[a].blackEval;
    const eb = cells[b].blackEval;
    const goodA = ea.count === 0 || ea.count === ea.existCount ? 3 : ea.canUseModifier ? 2 : 1;
    const goodB = eb.count === 0 || eb.count === eb.existCount ? 3 : eb.canUseModifier ? 2 : 1;
    return goodB - goodA;
  });

  const initialRevealed = [];
  const startRevealCount = Math.min(scoredOpeners.length, Math.max(2, preset.minInitialRevealed + 1));
  for (let i = 0; i < scoredOpeners.length && initialRevealed.length < startRevealCount; i++) {
    const cand = scoredOpeners[i];
    // Space starting revealed cells out nicely
    if (
      initialRevealed.length === 0 ||
      initialRevealed.every(
        (prev) => hexDistance(cells[cand].q, cells[cand].r, cells[prev].q, cells[prev].r) >= 2
      )
    ) {
      initialRevealed.push(cand);
    }
  }
  if (initialRevealed.length === 0 && scoredOpeners.length > 0) {
    initialRevealed.push(scoredOpeners[0]);
  }

  const puzzle = {
    seed: 0, // populated by caller
    difficulty: preset.key,
    template,
    cells,
    lines: activeLines,
    solution,
    totalBlue,
    initialRevealed,
  };

  // 5. Ensure 100% logic solvability by adding clues or revealing frontier cells if stuck
  let solveRes = solvePuzzle(puzzle, { maxTier: preset.maxTier });
  let fixGuard = 0;
  while (!solveRes.solved && fixGuard < 40) {
    fixGuard++;
    const frontierSet = new Set(solveRes.stuckFrontier);
    let helped = false;

    // 5a. Upgrade any already-revealed plain black cell or line touching frontier to {n}/-n-
    for (let i = 0; i < n && !helped; i++) {
      if (
        solveRes.state[i] === CELL_BLACK &&
        cells[i].clue &&
        cells[i].clue.mode === CLUE_PLAIN &&
        cells[i].blackEval.canUseModifier &&
        cells[i].neighbors.some((nb) => frontierSet.has(nb))
      ) {
        cells[i].clue.mode = cells[i].blackEval.naturalMode;
        helped = true;
      }
    }

    // 5b. Upgrade any plain line clue touching frontier to {n}/-n-
    if (!helped) {
      for (let li = 0; li < puzzle.lines.length && !helped; li++) {
        const l = puzzle.lines[li];
        if (l.mode === CLUE_PLAIN && l.canUseModifier && l.cells.some((c) => frontierSet.has(c))) {
          l.mode = l.naturalMode;
          helped = true;
        }
      }
    }

    // 5c. Add an unused non-overlapping line clue touching frontier
    if (!helped) {
      for (let ui = 0; ui < unusedLines.length; ui++) {
        const cand = unusedLines[ui];
        if (cand.cells.some((c) => frontierSet.has(c)) && !headerConflicts(cand, puzzle.lines)) {
          cand.mode = cand.canUseModifier ? cand.naturalMode : CLUE_PLAIN;
          puzzle.lines.push(cand);
          unusedLines.splice(ui, 1);
          helped = true;
          break;
        }
      }
    }

    // 5d. Add a blue flower clue on an already-solved BLUE cell covering frontier
    if (!helped && activeFlowerIndices.length < preset.targetFlowersMax + 3) {
      for (let i = 0; i < n; i++) {
        if (
          solveRes.state[i] === CELL_BLUE &&
          cells[i].flowerClue === null &&
          cells[i].flowerCells.some((fc) => frontierSet.has(fc))
        ) {
          cells[i].flowerClue = cells[i].flowerVal;
          activeFlowerIndices.push(i);
          helped = true;
          break;
        }
      }
    }

    // 5e. Reveal a strategic cell from the stuck frontier (preferring a black clue cell)
    if (!helped && solveRes.stuckFrontier.length > 0) {
      const blackFrontier = solveRes.stuckFrontier.filter((idx) => solution[idx] === CELL_BLACK);
      const pool = blackFrontier.length > 0 ? blackFrontier : solveRes.stuckFrontier;
      // Pick the frontier cell adjacent to the most unknown cells
      pool.sort((a, b) => {
        const ua = cells[a].neighbors.filter((nb) => solveRes.state[nb] === -1).length;
        const ub = cells[b].neighbors.filter((nb) => solveRes.state[nb] === -1).length;
        return ub - ua;
      });
      const pickIdx = pool[0];
      if (!puzzle.initialRevealed.includes(pickIdx)) {
        puzzle.initialRevealed.push(pickIdx);
        // Ensure a revealed initial black cell actually has a clue (not ?)
        if (solution[pickIdx] === CELL_BLACK && !cells[pickIdx].clue) {
          const ev = cells[pickIdx].blackEval;
          cells[pickIdx].clue = { count: ev.count, mode: ev.naturalMode };
        }
        helped = true;
      }
    }

    if (!helped) break;
    solveRes = solvePuzzle(puzzle, { maxTier: preset.maxTier });
  }

  if (!solveRes.solved) {
    return null;
  }

  // 6. Clue Sculpting Pass: trim redundant clues to keep the board clean & logically rich!
  const isStillSolvable = () => solvePuzzle(puzzle, { maxTier: preset.maxTier }).solved;

  // 6a. Trim excess initial reveals down toward minInitialRevealed
  if (puzzle.initialRevealed.length > preset.minInitialRevealed) {
    const shuffledInit = shuffle(rng, puzzle.initialRevealed);
    for (const idx of shuffledInit) {
      if (puzzle.initialRevealed.length <= preset.minInitialRevealed) break;
      const pos = puzzle.initialRevealed.indexOf(idx);
      if (pos === -1) continue;
      puzzle.initialRevealed.splice(pos, 1);
      if (!isStillSolvable()) {
        puzzle.initialRevealed.splice(pos, 0, idx);
      }
    }
  }

  // 6b. Trim redundant line headers toward targetLinesMin..targetLinesMax
  const targetLines = randInt(rng, preset.targetLinesMin, preset.targetLinesMax);
  const lineOrder = shuffle(
    rng,
    puzzle.lines.map((_, idx) => idx)
  );
  // Keep track of line objects to try removing
  const lineObjs = lineOrder.map((i) => puzzle.lines[i]);
  for (const lineObj of lineObjs) {
    if (puzzle.lines.length <= targetLines) break;
    const pos = puzzle.lines.indexOf(lineObj);
    if (pos === -1) continue;
    puzzle.lines.splice(pos, 1);
    if (!isStillSolvable()) {
      puzzle.lines.splice(pos, 0, lineObj);
    }
  }

  // 6c. Trim excess blue flowers toward targetFlowersMax
  const flowerOrder = shuffle(rng, activeFlowerIndices.slice());
  let currentFlowers = activeFlowerIndices.length;
  const minFlowers = preset.key === 'small' ? 1 : preset.key === 'medium' ? 2 : 3;
  for (const fi of flowerOrder) {
    if (currentFlowers <= Math.min(minFlowers, preset.targetFlowersMax)) break;
    const saved = cells[fi].flowerClue;
    cells[fi].flowerClue = null;
    if (isStillSolvable()) {
      currentFlowers--;
    } else {
      cells[fi].flowerClue = saved;
    }
  }

  // 6d. Convert non-essential black clues into Hexcells "?" mystery cells!
  const initialSet = new Set(puzzle.initialRevealed);
  const removableBlack = shuffle(
    rng,
    blackIndices.filter((idx) => !initialSet.has(idx) && cells[idx].clue !== null)
  );
  const maxMystery = Math.floor(blackIndices.length * preset.mysteryRatio);
  let mysteryCount = 0;
  for (const bi of removableBlack) {
    if (mysteryCount >= maxMystery) break;
    const saved = cells[bi].clue;
    cells[bi].clue = null; // becomes "?" mystery cell!
    if (isStillSolvable()) {
      mysteryCount++;
    } else {
      cells[bi].clue = saved;
    }
  }

  // 6e. Downgrade ~45% of non-essential {n}/-n- modifiers to plain so remaining ones feel meaningful
  const modCells = shuffle(
    rng,
    blackIndices.filter((idx) => cells[idx].clue && cells[idx].clue.mode !== CLUE_PLAIN)
  );
  for (let i = 0; i < Math.floor(modCells.length * 0.45); i++) {
    const idx = modCells[i];
    const savedMode = cells[idx].clue.mode;
    cells[idx].clue.mode = CLUE_PLAIN;
    if (!isStillSolvable()) {
      cells[idx].clue.mode = savedMode;
    }
  }
  const modLines = shuffle(
    rng,
    puzzle.lines.filter((l) => l.mode !== CLUE_PLAIN)
  );
  for (let i = 0; i < Math.floor(modLines.length * 0.4); i++) {
    const l = modLines[i];
    const savedMode = l.mode;
    l.mode = CLUE_PLAIN;
    if (!isStillSolvable()) {
      l.mode = savedMode;
    }
  }

  // 7. Final strict verification & difficulty metrics
  const finalSolve = solvePuzzle(puzzle, { maxTier: preset.maxTier });
  if (!finalSolve.solved) {
    return null;
  }

  const clueErrors = verifyPuzzleCluesAgainstSolution(puzzle);
  if (clueErrors.length > 0) {
    throw new Error(`Generator clue mismatch: ${clueErrors.join('; ')}`);
  }

  const flowerCount = cells.filter((c) => c.flowerClue !== null).length;
  const modCount =
    cells.filter((c) => c.clue && c.clue.mode !== CLUE_PLAIN).length +
    puzzle.lines.filter((l) => l.mode !== CLUE_PLAIN).length;

  // Quality score to pick the most engaging candidate among deterministic attempts
  let score = 0;
  score += finalSolve.tierCounts[2] * 5;
  score += finalSolve.tierCounts[3] * 14;
  score += Math.min(flowerCount, 4) * 3;
  score += Math.min(modCount, 6) * 2;
  score += Math.min(mysteryCount, 10) * 1;
  if (finalSolve.usedGlobalRemaining) score += 6;
  if (preset.wantTier2 && finalSolve.tierCounts[2] === 0 && finalSolve.tierCounts[3] === 0) {
    score -= 20;
  }
  if (preset.wantTier3 && finalSolve.tierCounts[3] === 0) {
    score -= 10;
  }
  if (!preset.wantTier2 && finalSolve.tierCounts[2] > 3) {
    score -= 6; // Keep Compact/Easy snappy and relaxing
  }

  puzzle.metrics = {
    cellCount: n,
    blueCount: totalBlue,
    lineCount: puzzle.lines.length,
    flowerCount,
    mysteryCount,
    modifierCount: modCount,
    initialRevealedCount: puzzle.initialRevealed.length,
    maxTier: finalSolve.maxTier,
    tierCounts: finalSolve.tierCounts,
    usedGlobalRemaining: finalSolve.usedGlobalRemaining,
    qualityScore: score,
  };

  return puzzle;
}

/**
 * Main entry point: deterministically generates a verified zero-guess Hexcells Infinite puzzle.
 */
export function generatePuzzle(seed, difficultyKey = 'medium') {
  const preset = DIFFICULTY_PRESETS[difficultyKey] || DIFFICULTY_PRESETS.medium;
  const baseSeed = mixSeed(seed, preset.key);

  let best = null;
  for (let attempt = 0; attempt < preset.maxAttempts; attempt++) {
    const subSeed = mixSeed(baseSeed, `try-${attempt}`);
    const cand = generateCandidatePuzzle(subSeed, preset);
    if (!cand) continue;
    if (!best || cand.metrics.qualityScore > best.metrics.qualityScore) {
      best = cand;
    }
    // Early exit if candidate already meets our exact difficulty aspirations
    const m = cand.metrics;
    if (
      (!preset.wantTier2 || m.tierCounts[2] >= 1 || m.tierCounts[3] >= 1) &&
      (!preset.wantTier3 || m.tierCounts[3] >= 1) &&
      m.flowerCount >= 1 &&
      m.modifierCount >= 2
    ) {
      break;
    }
  }

  // Fallback with extra seeds in the ultra-rare case all attempts failed
  let extra = 100;
  while (!best && extra < 120) {
    best = generateCandidatePuzzle(mixSeed(baseSeed, `fallback-${extra++}`), preset);
  }

  if (!best) {
    throw new Error(`Failed to generate solvable puzzle for seed ${seed} (${difficultyKey})`);
  }

  // Clean up internal helper fields on cells before handing to UI, while keeping solver fields intact
  best.seed = seed;
  best.difficulty = preset.key;
  return best;
}
