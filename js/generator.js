/**
 * Diverse, Scale-Varied Seeded Hexcells Infinite Puzzle Generator
 * with Dedicated Multi-Clue Tandem HARD MODE.
 *
 * Normal Mode: Smooth, classic Hexcells flow with balanced single-clue and shared-hex deductions.
 * Hard Mode:   Anti-autopilot "Tier-1-Killer" sculptor that eliminates trivial single-clue giveaways
 *              (avoiding 0 openers, pruning autopilot lines/clues into "?" mystery cells) so boards
 *              repeatedly require combining 2, 3, or 4+ clues in tandem — while remaining 100% zero-guess!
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
  varied: {
    key: 'varied',
    name: 'Mixed',
    subtitle: 'Varied · Classic to Huge',
    isMix: true,
    pool: ['medium', 'large', 'large', 'xl', 'xl'],
  },
  small: {
    key: 'small',
    name: 'Compact',
    subtitle: 'Quick Break',
    targetMinCells: 22,
    targetMaxCells: 36,
    minCols: 5,
    maxCols: 7,
    maxTier: 2,
    blueDensityMin: 0.44,
    blueDensityMax: 0.57,
    targetLinesMin: 4,
    targetLinesMax: 7,
    targetFlowersMax: 3,
    mysteryRatio: 0.14,
    minInitialRevealed: 2,
    maxAttempts: 2,
    wantTier2: false,
    wantTier3: false,
  },
  medium: {
    key: 'medium',
    name: 'Classic',
    subtitle: 'Varied Shapes',
    targetMinCells: 40,
    targetMaxCells: 66,
    minCols: 7,
    maxCols: 9,
    maxTier: 2,
    blueDensityMin: 0.44,
    blueDensityMax: 0.58,
    targetLinesMin: 6,
    targetLinesMax: 12,
    targetFlowersMax: 5,
    mysteryRatio: 0.22,
    minInitialRevealed: 2,
    maxAttempts: 2,
    wantTier2: true,
    wantTier3: false,
  },
  large: {
    key: 'large',
    name: 'Large',
    subtitle: 'Full Infinite',
    targetMinCells: 70,
    targetMaxCells: 106,
    minCols: 9,
    maxCols: 11,
    maxTier: 3,
    blueDensityMin: 0.44,
    blueDensityMax: 0.58,
    targetLinesMin: 10,
    targetLinesMax: 18,
    targetFlowersMax: 8,
    mysteryRatio: 0.27,
    minInitialRevealed: 2,
    maxAttempts: 2,
    wantTier2: true,
    wantTier3: true,
  },
  xl: {
    key: 'xl',
    name: 'Huge',
    subtitle: 'Epic Scale',
    targetMinCells: 110,
    targetMaxCells: 152,
    minCols: 11,
    maxCols: 13,
    maxTier: 3,
    blueDensityMin: 0.44,
    blueDensityMax: 0.57,
    targetLinesMin: 14,
    targetLinesMax: 24,
    targetFlowersMax: 11,
    mysteryRatio: 0.30,
    minInitialRevealed: 2,
    maxAttempts: 2,
    wantTier2: true,
    wantTier3: true,
  },
};

function mirrorLR(q, r) {
  return { q: -q, r: r + q };
}

function mirrorTB(q, r) {
  return { q, r: -r - q };
}

function rotate180(q, r) {
  return { q: -q, r: -r };
}

function getComponents(coords) {
  if (coords.length === 0) return [];
  const set = new Set(coords.map((c) => coordKey(c.q, c.r)));
  const visited = new Set();
  const comps = [];

  for (const c of coords) {
    const k = coordKey(c.q, c.r);
    if (visited.has(k)) continue;
    const comp = [];
    const queue = [c];
    visited.add(k);
    while (queue.length > 0) {
      const cur = queue.shift();
      comp.push(cur);
      for (const d of RING_DIRS) {
        const nk = coordKey(cur.q + d.dq, cur.r + d.dr);
        if (set.has(nk) && !visited.has(nk)) {
          visited.add(nk);
          queue.push({ q: cur.q + d.dq, r: cur.r + d.dr });
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}

/**
 * Generates diverse hex board shapes with strong variety in footprint, aspect ratio,
 * gaps, courtyards, and multi-island archipelagos.
 */
function generateBoardShape(rng, preset) {
  const targetCount = randInt(rng, preset.targetMinCells, preset.targetMaxCells);

  const allowedCols = [];
  for (let c = preset.minCols; c <= preset.maxCols; c += 2) allowedCols.push(c);
  const chosenCols = pick(rng, allowedCols);
  const halfCols = Math.floor(chosenCols / 2);
  const approxHeight = Math.max(2.6, (targetCount / chosenCols) * 0.72);

  const templates =
    preset.key === 'small'
      ? ['grandHex', 'tallSpire', 'diamond', 'hourglass', 'courtyard', 'twinIslands', 'diagonalBand', 'organicWild']
      : [
          'grandHex',
          'tallSpire',
          'broadHex',
          'diamond',
          'courtyard',
          'twinIslands',
          'tripleArchipelago',
          'hourglass',
          'starburst',
          'lattice',
          'diagonalBand',
          'organicWild',
        ];
  const template = pick(rng, templates);

  const coordMap = new Map();
  const addCoord = (q, r) => coordMap.set(coordKey(q, r), { q, r });
  const allowMultiIsland =
    template === 'twinIslands' || template === 'tripleArchipelago' || template === 'courtyard';

  if (template === 'organicWild') {
    const symMode = pick(rng, ['lr', 'rot180', 'asym']);
    const startPoints = [{ q: 0, r: 0 }];
    if (rng() < 0.45 && targetCount >= 50) {
      const offsetY = randInt(rng, 2, Math.max(2, Math.round(approxHeight * 0.65)));
      startPoints.push({ q: 0, r: -offsetY }, { q: 0, r: offsetY });
    }
    for (const sp of startPoints) addCoord(sp.q, sp.r);

    const maxQ = halfCols;
    const maxY = approxHeight + 1.8;
    let guard = 0;
    while (coordMap.size < targetCount && guard < 1800) {
      guard++;
      const curList = Array.from(coordMap.values());
      const base = pick(rng, curList);
      const dir = pick(rng, RING_DIRS);
      const nq = base.q + dir.dq;
      const nr = base.r + dir.dr;
      const ny = nr + nq * 0.5;
      if (Math.abs(nq) > maxQ || Math.abs(ny) > maxY) continue;
      if (coordMap.has(coordKey(nq, nr))) continue;

      addCoord(nq, nr);
      if (symMode === 'lr' && coordMap.size < targetCount) {
        const m = mirrorLR(nq, nr);
        if (Math.abs(m.q) <= maxQ && Math.abs(m.r + m.q * 0.5) <= maxY) addCoord(m.q, m.r);
      } else if (symMode === 'rot180' && coordMap.size < targetCount) {
        const m = rotate180(nq, nr);
        if (Math.abs(m.q) <= maxQ && Math.abs(m.r + m.q * 0.5) <= maxY) addCoord(m.q, m.r);
      }
    }
  } else {
    const maxScanQ = halfCols + (template === 'broadHex' ? 1 : 0);
    const maxScanR = Math.ceil(approxHeight + maxScanQ + 5);
    const yHalf =
      template === 'tallSpire'
        ? approxHeight * 1.18
        : template === 'broadHex'
        ? approxHeight * 0.85
        : approxHeight * 1.02;

    const splitVertical = rng() < 0.65 || halfCols <= 2;

    for (let q = -maxScanQ; q <= maxScanQ; q++) {
      for (let r = -maxScanR; r <= maxScanR; r++) {
        const y = r + q * 0.5;
        const absQ = Math.abs(q);
        const absY = Math.abs(y);
        const dist = hexDistance(0, 0, q, r);
        let include = false;

        if (template === 'grandHex') {
          const rad = Math.max(halfCols, Math.round(Math.sqrt(targetCount / 2.6)));
          include = dist <= rad && absQ <= maxScanQ && absY <= yHalf + 1.1;
        } else if (template === 'tallSpire') {
          const spireHalfQ = Math.max(2, halfCols - (preset.key === 'small' ? 0 : 1));
          include = absQ <= spireHalfQ && absY <= yHalf + 0.9 - absQ * 0.45;
        } else if (template === 'broadHex') {
          include = absQ <= maxScanQ && absY <= yHalf + 0.7 - absQ * 0.28;
        } else if (template === 'diamond') {
          include = absQ <= maxScanQ && absY <= yHalf + 1.2 - absQ * 0.78;
        } else if (template === 'courtyard') {
          const outer = absQ <= maxScanQ && absY <= yHalf + 0.9 - absQ * 0.35;
          const holeR = targetCount >= 95 ? 2 : 1;
          const innerIsland = targetCount >= 95 && dist === 0;
          include = (outer && dist > holeR) || innerIsland;
        } else if (template === 'twinIslands') {
          if (splitVertical) {
            const inOuter = absQ <= halfCols && absY <= yHalf + 1.1 - absQ * 0.32;
            const inChannel = absY <= 0.55;
            include = inOuter && !inChannel;
          } else {
            const inOuter = absQ <= halfCols && absY <= yHalf + 0.8 - absQ * 0.2;
            include = inOuter && q !== 0;
          }
        } else if (template === 'tripleArchipelago') {
          const spread = targetCount >= 100 ? 3.2 : 2.5;
          const lobeR = targetCount >= 100 ? 2.55 : 2.15;
          const centers = [
            { cq: 0, cy: -spread },
            { cq: -Math.max(2, Math.floor(halfCols * 0.65)), cy: spread * 0.72 },
            { cq: Math.max(2, Math.floor(halfCols * 0.65)), cy: spread * 0.72 },
          ];
          for (const ct of centers) {
            const dq = q - ct.cq;
            const dy = y - ct.cy;
            if (Math.hypot(dq * 0.95, dy) <= lobeR) {
              include = true;
              break;
            }
          }
        } else if (template === 'hourglass') {
          const waist = absY < 1.2 ? Math.max(1, halfCols - 2) : halfCols;
          include = absQ <= waist && absY <= yHalf + 0.8 - absQ * 0.25;
        } else if (template === 'starburst') {
          const rad = Math.max(halfCols, Math.round(Math.sqrt(targetCount / 2.2)));
          const onAxis = Math.abs(q) <= 1 || Math.abs(r) <= 1 || Math.abs(q + r) <= 1;
          include = (dist <= Math.max(2, rad - 1) || (dist <= rad + 1 && onAxis)) && absQ <= maxScanQ && absY <= yHalf + 1.4;
        } else if (template === 'lattice') {
          const outer = absQ <= maxScanQ && absY <= yHalf + 0.9 - absQ * 0.3;
          const isPerforation = dist >= 1 && ((q + 100) % 3 === 0) && ((r + 100) % 2 === 0);
          include = outer && !isPerforation;
        } else if (template === 'diagonalBand') {
          const bandWidth = Math.max(2.1, approxHeight * 0.58);
          const diagPos = r + q * 0.22;
          include = absQ <= maxScanQ && Math.abs(diagPos) <= bandWidth;
        }

        if (include) addCoord(q, r);
      }
    }
  }

  let growGuard = 0;
  while (coordMap.size < preset.targetMinCells && growGuard < 400) {
    growGuard++;
    const cur = Array.from(coordMap.values());
    if (cur.length === 0) {
      addCoord(0, 0);
      continue;
    }
    const base = pick(rng, cur);
    const dir = pick(rng, RING_DIRS);
    const nq = base.q + dir.dq;
    const nr = base.r + dir.dr;
    if (Math.abs(nq) > halfCols + 1) continue;
    addCoord(nq, nr);
    const m = mirrorLR(nq, nr);
    if (Math.abs(m.q) <= halfCols + 1) addCoord(m.q, m.r);
  }

  const useFourWaySym = rng() < 0.4 && template !== 'diagonalBand' && template !== 'organicWild';
  const maxAllowedComps = allowMultiIsland ? 3 : 1;
  const interiorHoles =
    template === 'lattice' || template === 'twinIslands' || template === 'tripleArchipelago'
      ? 0
      : preset.key === 'small'
      ? (rng() < 0.45 ? 1 : 0)
      : preset.key === 'medium'
      ? randInt(rng, 1, 3)
      : randInt(rng, 2, 6);

  for (let h = 0; h < interiorHoles && coordMap.size > targetCount + 2; h++) {
    const candidates = Array.from(coordMap.values()).filter(
      (c) => c.q >= 0 && Math.abs(c.q) < halfCols
    );
    if (candidates.length === 0) break;
    const chosen = pick(rng, candidates);
    const toRemove = [chosen];
    if (template === 'diagonalBand') {
      toRemove.push(rotate180(chosen.q, chosen.r));
    } else {
      toRemove.push(mirrorLR(chosen.q, chosen.r));
      if (useFourWaySym) {
        toRemove.push(mirrorTB(chosen.q, chosen.r));
        const m = mirrorLR(chosen.q, chosen.r);
        toRemove.push(mirrorTB(m.q, m.r));
      }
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
    const comps = getComponents(after);
    const tinyIsland = comps.some((c) => c.length < 4);
    if (after.length < preset.targetMinCells || comps.length > maxAllowedComps || tinyIsland) {
      for (const b of backup) addCoord(b.q, b.r);
    }
  }

  let trimGuard = 0;
  while (coordMap.size > targetCount && trimGuard < 260) {
    trimGuard++;
    const all = Array.from(coordMap.values());
    const outer = all.filter((c) => {
      if (template !== 'diagonalBand' && template !== 'organicWild' && c.q < 0) return false;
      let nbs = 0;
      for (const d of RING_DIRS) {
        if (coordMap.has(coordKey(c.q + d.dq, c.r + d.dr))) nbs++;
      }
      return nbs <= 4;
    });
    if (outer.length === 0) break;
    const chosen = pick(rng, outer);
    const toRemove = [chosen];
    if (template === 'diagonalBand') {
      toRemove.push(rotate180(chosen.q, chosen.r));
    } else if (template !== 'organicWild') {
      if (chosen.q !== 0) toRemove.push(mirrorLR(chosen.q, chosen.r));
      if (useFourWaySym) {
        const tb = mirrorTB(chosen.q, chosen.r);
        toRemove.push(tb);
        if (tb.q !== 0) toRemove.push(mirrorLR(tb.q, tb.r));
      }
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
    const comps = getComponents(after);
    const tinyIsland = comps.some((c) => c.length < 4);
    if (after.length < preset.targetMinCells || comps.length > maxAllowedComps || tinyIsland) {
      for (const b of backup) addCoord(b.q, b.r);
    }
  }

  const finalComps = getComponents(Array.from(coordMap.values()));
  if (finalComps.length > 1) {
    for (const comp of finalComps) {
      if (comp.length < 4 && coordMap.size - comp.length >= preset.targetMinCells) {
        for (const p of comp) coordMap.delete(coordKey(p.q, p.r));
      }
    }
  }

  const cells = Array.from(coordMap.values()).sort((a, b) => {
    const ya = a.r + a.q * 0.5;
    const yb = b.r + b.q * 0.5;
    if (Math.abs(ya - yb) > 1e-6) return ya - yb;
    return a.q - b.q;
  });

  return { cells, template };
}

function generateSolution(rng, cells, coordToIdx, preset, hardMode) {
  const n = cells.length;
  const targetDensity =
    preset.blueDensityMin + rng() * (preset.blueDensityMax - preset.blueDensityMin);
  const targetBlues = Math.max(4, Math.min(n - 4, Math.round(n * targetDensity)));

  const sol = new Int8Array(n);
  sol.fill(CELL_BLACK);

  const scores = new Float64Array(n);
  for (let i = 0; i < n; i++) scores[i] = rng();

  // In Hard Mode, slightly less clustering creates fewer 0/6 pockets and richer overlapping 2s/3s!
  const smoothWeight = hardMode ? 0.16 : 0.32;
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
    blended[i] = scores[i] * (1 - smoothWeight) + avg * smoothWeight;
  }

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => blended[b] - blended[a]);
  for (let i = 0; i < targetBlues; i++) {
    sol[order[i]] = CELL_BLUE;
  }

  return { solution: sol, totalBlue: targetBlues };
}

function buildCandidateLines(cells, solution) {
  const candidates = [];
  const cellPixels = cells.map((c) => axialToPixel(c.q, c.r, 1));

  for (const dir of LINE_DIRS) {
    const groups = new Map();
    for (let i = 0; i < cells.length; i++) {
      const { q, r } = cells[i];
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
 * Generates a single candidate puzzle for (subSeed, preset, hardMode) and verifies 100% logic solvability.
 */
function generateCandidatePuzzle(subSeed, preset, hardMode) {
  const rng = createRng(subSeed);
  const { cells: rawCoords, template } = generateBoardShape(rng, preset);
  const n = rawCoords.length;

  const coordToIdx = new Map();
  for (let i = 0; i < n; i++) {
    coordToIdx.set(coordKey(rawCoords[i].q, rawCoords[i].r), i);
  }

  const { solution, totalBlue } = generateSolution(rng, rawCoords, coordToIdx, preset, hardMode);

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
      clue: null,
      flowerClue: null,
    };
  });

  // 1. Initialize black cell clues
  for (let i = 0; i < n; i++) {
    if (solution[i] === CELL_BLACK) {
      const ev = cells[i].blackEval;
      const modeProb = hardMode ? 0.65 : 0.56;
      const mode = ev.canUseModifier && rng() < modeProb ? ev.naturalMode : CLUE_PLAIN;
      cells[i].clue = { count: ev.count, mode };
    }
  }

  // 2. Select initial candidate line clues
  const allCandidateLines = buildCandidateLines(cells, solution);
  const shuffledLines = shuffle(rng, allCandidateLines).sort((a, b) => {
    if (hardMode) {
      // Hard Mode: STRONGLY prefer non-trivial intermediate-count lines over autopilot 0/full lines!
      const trivialA = a.count === 0 || a.count === a.cells.length ? -10 : 0;
      const trivialB = b.count === 0 || b.count === b.cells.length ? -10 : 0;
      const sa = trivialA + (a.cells.length >= 4 ? 3 : 0) + (a.canUseModifier ? 2 : 0);
      const sb = trivialB + (b.cells.length >= 4 ? 3 : 0) + (b.canUseModifier ? 2 : 0);
      return sb - sa;
    }
    const sa = (a.cells.length >= 3 ? 2 : 0) + (a.canUseModifier ? 1 : 0);
    const sb = (b.cells.length >= 3 ? 2 : 0) + (b.canUseModifier ? 1 : 0);
    return sb - sa;
  });

  const activeLines = [];
  const unusedLines = [];
  const initialLineQuota = Math.min(shuffledLines.length, preset.targetLinesMax + (hardMode ? 8 : 5));

  for (const cand of shuffledLines) {
    if (activeLines.length < initialLineQuota && !headerConflicts(cand, activeLines)) {
      if (hardMode && (cand.count === 0 || cand.count === cand.cells.length)) {
        // Hold trivial 0/full lines in reserve in Hard Mode unless truly needed
        unusedLines.push(cand);
        continue;
      }
      cand.mode = cand.canUseModifier && rng() < (hardMode ? 0.68 : 0.60) ? cand.naturalMode : CLUE_PLAIN;
      activeLines.push(cand);
    } else {
      unusedLines.push(cand);
    }
  }

  // 3. Select well-spaced candidate blue flower clues
  const blueIndices = shuffle(
    rng,
    cells
      .filter((c) => solution[c.index] === CELL_BLUE && c.flowerCells.length >= 5)
      .map((c) => c.index)
  );
  const activeFlowerIndices = [];
  const flowerCap = hardMode ? preset.targetFlowersMax + 6 : preset.targetFlowersMax + 3;
  for (const bi of blueIndices) {
    if (activeFlowerIndices.length >= flowerCap) break;
    const tooClose = activeFlowerIndices.some(
      (other) => hexDistance(cells[bi].q, cells[bi].r, cells[other].q, cells[other].r) < 2
    );
    if (!tooClose) {
      cells[bi].flowerClue = cells[bi].flowerVal;
      activeFlowerIndices.push(bi);
    }
  }

  // 4. Pick initial revealed cells
  const blackIndices = cells
    .filter((c) => solution[c.index] === CELL_BLACK)
    .map((c) => c.index);

  const scoredOpeners = shuffle(rng, blackIndices).sort((a, b) => {
    const ea = cells[a].blackEval;
    const eb = cells[b].blackEval;
    if (hardMode) {
      // Hard Mode: AVOID 0 / full-blue freebie openers! Pick mid-count / structured clues!
      const isTrivA = ea.count === 0 || ea.count === ea.existCount;
      const isTrivB = eb.count === 0 || eb.count === eb.existCount;
      const sA = (isTrivA ? -5 : 4) + (ea.canUseModifier ? 2 : 0) + (ea.existCount >= 5 ? 1 : 0);
      const sB = (isTrivB ? -5 : 4) + (eb.canUseModifier ? 2 : 0) + (eb.existCount >= 5 ? 1 : 0);
      return sB - sA;
    }
    const goodA = ea.count === 0 || ea.count === ea.existCount ? 3 : ea.canUseModifier ? 2 : 1;
    const goodB = eb.count === 0 || eb.count === eb.existCount ? 3 : eb.canUseModifier ? 2 : 1;
    return goodB - goodA;
  });

  const initialRevealed = [];
  const startRevealCount = hardMode
    ? Math.min(scoredOpeners.length, Math.max(1, Math.round(n / 45)))
    : Math.min(scoredOpeners.length, Math.max(preset.minInitialRevealed + 1, Math.round(n / 28)));

  for (let i = 0; i < scoredOpeners.length && initialRevealed.length < startRevealCount; i++) {
    const cand = scoredOpeners[i];
    if (
      initialRevealed.length === 0 ||
      initialRevealed.every(
        (prev) => hexDistance(cells[cand].q, cells[cand].r, cells[prev].q, cells[prev].r) >= 3
      )
    ) {
      initialRevealed.push(cand);
    }
  }
  if (initialRevealed.length === 0 && scoredOpeners.length > 0) {
    initialRevealed.push(scoredOpeners[0]);
  }

  const effectiveMaxTier = hardMode ? 3 : preset.maxTier;

  const puzzle = {
    seed: 0,
    difficulty: preset.key,
    hardMode,
    template,
    cells,
    lines: activeLines,
    solution,
    totalBlue,
    initialRevealed,
  };

  // 5. Unlock pass: guarantee 100% logical solvability
  const fastSolveOpts = {
    maxTier: effectiveMaxTier,
    maxRefuteCandidates: hardMode ? (n >= 95 ? 10 : 12) : 10,
    maxCompVars: hardMode ? 14 : 13,
    maxCompNodes: hardMode ? (n >= 95 ? 900 : 1200) : 1200,
    maxHubClusters: hardMode ? (n >= 95 ? 6 : 9) : 6,
    maxLocalVars: hardMode ? 11 : 11,
  };

  let solveRes = solvePuzzle(puzzle, { maxTier: 2 });
  if (!solveRes.solved && effectiveMaxTier >= 3) {
    solveRes = solvePuzzle(puzzle, fastSolveOpts);
  }

  let fixGuard = 0;
  while (!solveRes.solved && fixGuard < 48) {
    fixGuard++;
    const frontierSet = new Set(solveRes.stuckFrontier);
    let helped = false;

    // 5a. Upgrade revealed plain black cell touching frontier to {n}/-n-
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

    // 5b. Upgrade plain line clue touching frontier to {n}/-n-
    if (!helped) {
      for (let li = 0; li < puzzle.lines.length && !helped; li++) {
        const l = puzzle.lines[li];
        if (l.mode === CLUE_PLAIN && l.canUseModifier && l.cells.some((c) => frontierSet.has(c))) {
          l.mode = l.naturalMode;
          helped = true;
        }
      }
    }

    // 5c. Add an unused non-overlapping line clue touching frontier (non-trivial first in Hard Mode!)
    if (!helped) {
      const orderUnused = hardMode
        ? unusedLines
            .map((l, idx) => ({ l, idx, triv: l.count === 0 || l.count === l.cells.length ? 1 : 0 }))
            .sort((a, b) => a.triv - b.triv)
            .map((o) => o.idx)
        : unusedLines.map((_, idx) => idx);

      for (const ui of orderUnused) {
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
    if (!helped && activeFlowerIndices.length < flowerCap + 2) {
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

    // 5e. Reveal a strategic cell from the stuck frontier (prefer non-0 black clue in Hard Mode!)
    if (!helped && solveRes.stuckFrontier.length > 0) {
      const blackFrontier = solveRes.stuckFrontier.filter((idx) => solution[idx] === CELL_BLACK);
      const pool = blackFrontier.length > 0 ? blackFrontier : solveRes.stuckFrontier;
      pool.sort((a, b) => {
        if (hardMode) {
          const trivA = solution[a] === CELL_BLACK && (cells[a].blackEval.count === 0 || cells[a].blackEval.count === cells[a].blackEval.existCount) ? 1 : 0;
          const trivB = solution[b] === CELL_BLACK && (cells[b].blackEval.count === 0 || cells[b].blackEval.count === cells[b].blackEval.existCount) ? 1 : 0;
          if (trivA !== trivB) return trivA - trivB;
        }
        const ua = cells[a].neighbors.filter((nb) => solveRes.state[nb] === -1).length;
        const ub = cells[b].neighbors.filter((nb) => solveRes.state[nb] === -1).length;
        return ub - ua;
      });
      const pickIdx = pool[0];
      if (!puzzle.initialRevealed.includes(pickIdx)) {
        puzzle.initialRevealed.push(pickIdx);
        if (solution[pickIdx] === CELL_BLACK && !cells[pickIdx].clue) {
          const ev = cells[pickIdx].blackEval;
          cells[pickIdx].clue = { count: ev.count, mode: ev.naturalMode };
        }
        helped = true;
      }
    }

    if (!helped) break;
    solveRes = solvePuzzle(puzzle, { maxTier: 2 });
    if (!solveRes.solved && effectiveMaxTier >= 3 && (hardMode || fixGuard % 2 === 0)) {
      solveRes = solvePuzzle(puzzle, fastSolveOpts);
    }
  }

  if (!solveRes.solved && effectiveMaxTier >= 3) {
    solveRes = solvePuzzle(puzzle, fastSolveOpts);
  }
  if (!solveRes.solved) return null;

  // =========================================================================
  // 6. Clue Sculpting Pass: Normal Mode vs Anti-Autopilot HARD MODE!
  // =========================================================================
  let mysteryCount = 0;

  if (hardMode) {
    mysteryCount = sculptHardMode(puzzle, rng, preset, blackIndices, activeFlowerIndices, fastSolveOpts);
  } else {
    mysteryCount = sculptNormalMode(puzzle, rng, preset, blackIndices, activeFlowerIndices, fastSolveOpts);
  }

  // 7. Full strict verification (100% pure-logic zero-guess guarantee!)
  const finalSolve = solvePuzzle(puzzle, { maxTier: effectiveMaxTier });
  if (!finalSolve.solved) return null;

  const clueErrors = verifyPuzzleCluesAgainstSolution(puzzle);
  if (clueErrors.length > 0) {
    throw new Error(`Generator clue mismatch: ${clueErrors.join('; ')}`);
  }

  const flowerCount = cells.filter((c) => c.flowerClue !== null).length;
  const modCount =
    cells.filter((c) => c.clue && c.clue.mode !== CLUE_PLAIN).length +
    puzzle.lines.filter((l) => l.mode !== CLUE_PLAIN).length;

  const t1Waves = finalSolve.tierCounts[1];
  const t2Waves = finalSolve.tierCounts[2];
  const t3Waves = finalSolve.tierCounts[3];
  const t1Cells = finalSolve.tierCells[1];
  const t2Cells = finalSolve.tierCells[2];
  const t3Cells = finalSolve.tierCells[3];
  const multiClueWaves = t2Waves + t3Waves;
  const multiClueCells = t2Cells + t3Cells;

  let score = 0;
  if (hardMode) {
    // Hard Mode strongly maximizes multi-clue tandem bottlenecks & early brain engagement!
    score += t2Waves * 14;
    score += t3Waves * 38;
    score += t2Cells * 2.5 + t3Cells * 6;
    if (finalSolve.firstBottleneckDepth >= 0 && finalSolve.firstBottleneckDepth <= 5) score += 24;
    else if (finalSolve.firstBottleneckDepth >= 0 && finalSolve.firstBottleneckDepth <= 12) score += 12;
    if (finalSolve.usedGlobalRemaining) score += 12;
    score += Math.min(mysteryCount, 30) * 0.8;
    // Penalize boards that remained mostly autopilot
    const totalUnlocked = Math.max(1, t1Cells + t2Cells + t3Cells);
    if (multiClueWaves < 3) score -= 50;
    if (t3Waves === 0) score -= 25;
    if (t1Cells / totalUnlocked > 0.88) score -= 25;
  } else {
    score += t2Waves * 5;
    score += t3Waves * 14;
    score += Math.min(flowerCount, 6) * 3;
    score += Math.min(modCount, 8) * 2;
    score += Math.min(mysteryCount, 12) * 1;
    if (finalSolve.usedGlobalRemaining) score += 6;
    if (preset.wantTier2 && t2Waves === 0 && t3Waves === 0) score -= 20;
    if (preset.wantTier3 && t3Waves === 0) score -= 10;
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
    tierCells: finalSolve.tierCells,
    multiClueWaves,
    multiClueCells,
    firstBottleneckDepth: finalSolve.firstBottleneckDepth,
    usedGlobalRemaining: finalSolve.usedGlobalRemaining,
    qualityScore: score,
  };

  return puzzle;
}

/**
 * Normal Mode sculptor: balanced clean clue density with smooth classic Hexcells flow.
 */
function sculptNormalMode(puzzle, rng, preset, blackIndices, activeFlowerIndices, fastSolveOpts) {
  const { cells } = puzzle;
  const n = cells.length;

  const makeCheck = (t3Budget) => {
    let left = preset.maxTier >= 3 ? t3Budget : 0;
    return () => {
      if (solvePuzzle(puzzle, { maxTier: 2 }).solved) return true;
      if (left > 0) {
        left--;
        return solvePuzzle(puzzle, fastSolveOpts).solved;
      }
      return false;
    };
  };

  const checkInit = makeCheck(2);
  if (puzzle.initialRevealed.length > preset.minInitialRevealed) {
    for (const idx of shuffle(rng, puzzle.initialRevealed)) {
      if (puzzle.initialRevealed.length <= preset.minInitialRevealed) break;
      const pos = puzzle.initialRevealed.indexOf(idx);
      if (pos === -1) continue;
      puzzle.initialRevealed.splice(pos, 1);
      if (!checkInit()) puzzle.initialRevealed.splice(pos, 0, idx);
    }
  }

  const checkLines = makeCheck(4);
  const targetLines = randInt(rng, preset.targetLinesMin, preset.targetLinesMax);
  for (const lineObj of shuffle(rng, puzzle.lines.slice())) {
    if (puzzle.lines.length <= targetLines) break;
    const pos = puzzle.lines.indexOf(lineObj);
    if (pos === -1) continue;
    puzzle.lines.splice(pos, 1);
    if (!checkLines()) puzzle.lines.splice(pos, 0, lineObj);
  }

  const checkFlowers = makeCheck(3);
  let currentFlowers = activeFlowerIndices.length;
  const minFlowers = preset.key === 'small' ? 1 : preset.key === 'medium' ? 2 : preset.key === 'large' ? 4 : 5;
  for (const fi of shuffle(rng, activeFlowerIndices.slice())) {
    if (currentFlowers <= Math.min(minFlowers, preset.targetFlowersMax)) break;
    const saved = cells[fi].flowerClue;
    cells[fi].flowerClue = null;
    if (checkFlowers()) currentFlowers--;
    else cells[fi].flowerClue = saved;
  }

  const checkMystery = makeCheck(4);
  const initialSet = new Set(puzzle.initialRevealed);
  const removableBlack = shuffle(
    rng,
    blackIndices.filter((idx) => !initialSet.has(idx) && cells[idx].clue !== null)
  );
  const maxMystery = Math.floor(blackIndices.length * preset.mysteryRatio);
  let mysteryCount = 0;
  const batchSize = n >= 90 ? 3 : n >= 55 ? 2 : 1;

  for (let i = 0; i < removableBlack.length && mysteryCount < maxMystery; ) {
    const take = Math.min(batchSize, maxMystery - mysteryCount, removableBlack.length - i);
    const batch = removableBlack.slice(i, i + take);
    i += take;

    const saved = batch.map((bi) => cells[bi].clue);
    for (const bi of batch) cells[bi].clue = null;

    if (checkMystery()) {
      mysteryCount += batch.length;
    } else {
      for (let k = 0; k < batch.length; k++) cells[batch[k]].clue = saved[k];
      if (batch.length > 1) {
        for (let k = 0; k < batch.length && mysteryCount < maxMystery; k++) {
          const bi = batch[k];
          cells[bi].clue = null;
          if (checkMystery()) mysteryCount++;
          else cells[bi].clue = saved[k];
        }
      }
    }
  }

  const checkMods = makeCheck(3);
  const modCells = shuffle(
    rng,
    blackIndices.filter((idx) => cells[idx].clue && cells[idx].clue.mode !== CLUE_PLAIN)
  );
  for (let i = 0; i < Math.min(10, Math.floor(modCells.length * 0.35)); i++) {
    const idx = modCells[i];
    const savedMode = cells[idx].clue.mode;
    cells[idx].clue.mode = CLUE_PLAIN;
    if (!checkMods()) cells[idx].clue.mode = savedMode;
  }
  const modLines = shuffle(
    rng,
    puzzle.lines.filter((l) => l.mode !== CLUE_PLAIN)
  );
  for (let i = 0; i < Math.min(6, Math.floor(modLines.length * 0.35)); i++) {
    const l = modLines[i];
    const savedMode = l.mode;
    l.mode = CLUE_PLAIN;
    if (!checkMods()) l.mode = savedMode;
  }

  return mysteryCount;
}

/**
 * HARD MODE Anti-Autopilot "Tier-1-Killer" Sculptor!
 *
 * Traces WHICH specific clues are giving away single-clue Tier 1 moves, then surgically
 * removes or turns those exact autopilot offenders into "?" mystery cells while keeping
 * the board 100% logically solvable via multi-clue Tier 2 & Tier 3 tandem deductions!
 */
function sculptHardMode(puzzle, rng, preset, blackIndices, activeFlowerIndices, fastSolveOpts) {
  const { cells } = puzzle;
  const n = cells.length;

  const makeHardCheck = (t3Budget) => {
    let left = t3Budget;
    return () => {
      if (solvePuzzle(puzzle, { maxTier: 2 }).solved) return true;
      if (left > 0) {
        left--;
        return solvePuzzle(puzzle, fastSolveOpts).solved;
      }
      return false;
    };
  };

  // Initial Tier-1 autopilot hit trace
  let trace = solvePuzzle(puzzle, { ...fastSolveOpts, trackHits: true });
  let hits = trace.tier1ClueHits || new Map();

  // Pass 1: Trim redundant initial reveals down to 1 (force tricky openings!)
  const checkInit = makeHardCheck(2);
  if (puzzle.initialRevealed.length > 1) {
    const initRanked = puzzle.initialRevealed
      .slice()
      .sort((a, b) => (hits.get(`black:${b}`) || 0) - (hits.get(`black:${a}`) || 0));
    for (const idx of initRanked) {
      if (puzzle.initialRevealed.length <= 1) break;
      const pos = puzzle.initialRevealed.indexOf(idx);
      if (pos === -1) continue;
      puzzle.initialRevealed.splice(pos, 1);
      if (!checkInit()) puzzle.initialRevealed.splice(pos, 0, idx);
    }
  }

  // Pass 2: Kill autopilot line headers (especially 0/full lines & highest Tier-1 hit lines!)
  const checkLines = makeHardCheck(n >= 95 ? 4 : 6);
  const rankedLineObjs = puzzle.lines
    .map((lineObj, li) => ({
      lineObj,
      score:
        (lineObj.count === 0 || lineObj.count === lineObj.cells.length ? 100 : 0) +
        (hits.get(`line:${li}`) || 0) * 5 +
        rng() * 1.5,
    }))
    .sort((a, b) => b.score - a.score)
    .map((o) => o.lineObj);

  const minHardLines = Math.max(3, Math.floor(preset.targetLinesMin * 0.72));
  for (const lineObj of rankedLineObjs) {
    if (puzzle.lines.length <= minHardLines) break;
    const pos = puzzle.lines.indexOf(lineObj);
    if (pos === -1) continue;
    const isAutopilot =
      lineObj.count === 0 ||
      lineObj.count === lineObj.cells.length ||
      puzzle.lines.length > preset.targetLinesMin + 3;
    if (!isAutopilot && rng() < 0.35) continue;

    puzzle.lines.splice(pos, 1);
    if (!checkLines()) {
      puzzle.lines.splice(pos, 0, lineObj);
    }
  }

  // Refresh hit trace after line removals
  trace = solvePuzzle(puzzle, { ...fastSolveOpts, trackHits: true });
  hits = trace.tier1ClueHits || new Map();

  // Pass 3: Surgical Black-Cell Tier-1-Killer!
  const initialSet = new Set(puzzle.initialRevealed);
  const maxMystery = Math.floor(blackIndices.length * 0.62);
  let mysteryCount = 0;

  const runBlackKillerWave = (t3Budget, maxTrials) => {
    const check = makeHardCheck(t3Budget);
    const ranked = blackIndices
      .filter((idx) => !initialSet.has(idx) && cells[idx].clue !== null)
      .map((idx) => {
        const ev = cells[idx].blackEval;
        const isZeroOrFull = ev.count === 0 || ev.count === ev.existCount;
        const h = hits.get(`black:${idx}`) || 0;
        return {
          idx,
          score: (isZeroOrFull ? 40 : 0) + h * 10 + rng() * 2,
        };
      })
      .sort((a, b) => b.score - a.score);

    const limit = Math.min(ranked.length, maxTrials);
    for (let i = 0; i < limit && mysteryCount < maxMystery; i++) {
      const bi = ranked[i].idx;
      const saved = cells[bi].clue;
      cells[bi].clue = null;
      if (check()) {
        mysteryCount++;
      } else {
        cells[bi].clue = saved;
      }
    }
  };

  // Wave 3A: Kill top autopilot black cells first
  runBlackKillerWave(n >= 95 ? 6 : 10, Math.min(blackIndices.length, n >= 95 ? 28 : 38));

  // Refresh hit trace — killing Wave 3A exposes secondary Tier-1 giveaways!
  trace = solvePuzzle(puzzle, { ...fastSolveOpts, trackHits: true });
  hits = trace.tier1ClueHits || new Map();

  // Wave 3B: Second surgical pass on newly-dominant Tier-1 black giveaways!
  if (mysteryCount < maxMystery) {
    runBlackKillerWave(n >= 95 ? 5 : 8, Math.min(blackIndices.length, n >= 95 ? 20 : 24));
  }

  // Pass 4: Trim autopilot blue flowers
  const checkFlowers = makeHardCheck(3);
  const rankedFlowers = activeFlowerIndices
    .filter((fi) => cells[fi].flowerClue !== null)
    .map((fi) => ({ fi, score: (hits.get(`flower:${fi}`) || 0) * 8 + rng() * 2 }))
    .sort((a, b) => b.score - a.score);

  let currentFlowers = rankedFlowers.length;
  const minHardFlowers = preset.key === 'small' ? 1 : preset.key === 'medium' ? 3 : preset.key === 'large' ? 5 : 7;
  for (const { fi } of rankedFlowers) {
    if (currentFlowers <= minHardFlowers) break;
    const saved = cells[fi].flowerClue;
    cells[fi].flowerClue = null;
    if (checkFlowers()) currentFlowers--;
    else cells[fi].flowerClue = saved;
  }

  // Pass 5: Downgrade autopilot {n}/-n- modifiers
  const checkMods = makeHardCheck(3);
  const modCells = blackIndices
    .filter((idx) => cells[idx].clue && cells[idx].clue.mode !== CLUE_PLAIN)
    .sort((a, b) => (hits.get(`black:${b}`) || 0) - (hits.get(`black:${a}`) || 0));
  for (let i = 0; i < Math.min(8, modCells.length); i++) {
    const idx = modCells[i];
    const savedMode = cells[idx].clue.mode;
    cells[idx].clue.mode = CLUE_PLAIN;
    if (!checkMods()) cells[idx].clue.mode = savedMode;
  }

  const modLines = puzzle.lines
    .map((l, li) => ({ l, h: hits.get(`line:${li}`) || 0 }))
    .filter((o) => o.l.mode !== CLUE_PLAIN)
    .sort((a, b) => b.h - a.h);
  for (let i = 0; i < Math.min(5, modLines.length); i++) {
    const l = modLines[i].l;
    const savedMode = l.mode;
    l.mode = CLUE_PLAIN;
    if (!checkMods()) l.mode = savedMode;
  }

  return mysteryCount;
}

/**
 * Main entry point: deterministically generates a verified zero-guess Hexcells Infinite puzzle.
 *
 * @param {number} seed
 * @param {string} difficultyKey - 'varied' | 'small' | 'medium' | 'large' | 'xl'
 * @param {object} [options]
 * @param {boolean} [options.hardMode=false] - Enables multi-clue tandem Hard Mode generation!
 */
export function generatePuzzle(seed, difficultyKey = 'varied', options = {}) {
  const hardMode = Boolean(options.hardMode);
  const requested = DIFFICULTY_PRESETS[difficultyKey] || DIFFICULTY_PRESETS.varied;

  let effectivePreset = requested;
  if (requested.isMix) {
    const mixRng = createRng(mixSeed(seed, hardMode ? 'mix-size-hard' : 'mix-size-pick'));
    const pickedKey = pick(mixRng, requested.pool);
    effectivePreset = DIFFICULTY_PRESETS[pickedKey];
  }

  const salt = `${effectivePreset.key}:${hardMode ? 'hard' : 'normal'}`;
  const baseSeed = mixSeed(seed, salt);
  const attempts = hardMode ? 2 : effectivePreset.maxAttempts;

  let best = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const subSeed = mixSeed(baseSeed, `try-${attempt}`);
    const cand = generateCandidatePuzzle(subSeed, effectivePreset, hardMode);
    if (!cand) continue;
    if (!best || cand.metrics.qualityScore > best.metrics.qualityScore) {
      best = cand;
    }

    const m = cand.metrics;
    if (hardMode) {
      const targetMultiWaves =
        effectivePreset.key === 'small' ? 3 :
        effectivePreset.key === 'medium' ? 5 :
        effectivePreset.key === 'large' ? 6 : 7;
      if (m.multiClueWaves >= targetMultiWaves && m.tierCounts[3] >= 2) {
        break;
      }
    } else if (
      (!effectivePreset.wantTier2 || m.tierCounts[2] >= 1 || m.tierCounts[3] >= 1) &&
      (!effectivePreset.wantTier3 || m.tierCounts[3] >= 1) &&
      m.flowerCount >= 1 &&
      m.modifierCount >= 2
    ) {
      break;
    }
  }

  let extra = 100;
  while (!best && extra < 120) {
    best = generateCandidatePuzzle(mixSeed(baseSeed, `fallback-${extra++}`), effectivePreset, hardMode);
  }

  if (!best) {
    throw new Error(`Failed to generate solvable puzzle for seed ${seed} (${difficultyKey}, hard=${hardMode})`);
  }

  best.seed = seed;
  best.difficulty = requested.key;
  best.sizeTier = effectivePreset.key;
  best.hardMode = hardMode;
  return best;
}
