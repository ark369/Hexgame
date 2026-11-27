import assert from 'node:assert/strict';
import {
  computeFlowerOutlinePath,
  axialToPixel,
  pixelToAxial,
  FLOWER_OFFSETS,
} from '../js/hex.js';
import {
  CELL_UNKNOWN,
  CELL_BLACK,
  CELL_BLUE,
  CLUE_CONSECUTIVE,
  CLUE_NONCONSECUTIVE,
  evaluateBlackCellClue,
  evaluateLineClue,
  verifyPuzzleCluesAgainstSolution,
} from '../js/rules.js';
import { solvePuzzle, findNextLogicalStep } from '../js/solver.js';
import { generatePuzzle, DIFFICULTY_PRESETS } from '../js/generator.js';

console.log('=== 1. Hex Geometry & Flower Outline Unit Tests ===');
{
  for (let q = -5; q <= 5; q++) {
    for (let r = -5; r <= 5; r++) {
      const p = axialToPixel(q, r, 32);
      const back = pixelToAxial(p.x, p.y, 32);
      assert.equal(back.q, q);
      assert.equal(back.r, r);
    }
  }
  assert.equal(FLOWER_OFFSETS.length, 18);

  const flowerPath = computeFlowerOutlinePath(0, 0, 30, 27);
  const vertices = flowerPath.split(/[MLZ]/).filter((s) => s.trim().length > 0);
  assert.equal(vertices.length, 30);
  console.log('  [PASS] Axial geometry, 18-cell flower offsets, and closed 30-vertex flower contour');
}

console.log('=== 2. Exact Hexcells Infinite Ruleset Unit Tests ===');
{
  const solWrap = [CELL_BLUE, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLUE];
  const evWrap = evaluateBlackCellClue([0, 1, 2, 3, 4, 5], solWrap);
  assert.equal(evWrap.count, 2);
  assert.equal(evWrap.contiguous, true);
  assert.equal(evWrap.naturalMode, CLUE_CONSECUTIVE);

  const solGapRing = [CELL_BLUE, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLUE];
  const evGapRing = evaluateBlackCellClue([-1, 0, 1, 2, 3, 4], solGapRing);
  assert.equal(evGapRing.count, 2);
  assert.equal(evGapRing.contiguous, false);
  assert.equal(evGapRing.naturalMode, CLUE_NONCONSECUTIVE);

  const solFive = [CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLACK];
  const evFive = evaluateBlackCellClue([0, 1, 2, 3, 4, 5], solFive);
  assert.equal(evFive.canUseModifier, false);

  const solLineGap = [CELL_BLACK, CELL_BLUE, CELL_BLUE, CELL_BLACK];
  const evLineContig = evaluateLineClue([0, 1, 2, 3], solLineGap);
  assert.equal(evLineContig.contiguous, true);
  assert.equal(evLineContig.naturalMode, CLUE_CONSECUTIVE);

  const solLineSplit = [CELL_BLUE, CELL_BLACK, CELL_BLUE, CELL_BLACK];
  const evLineSplit = evaluateLineClue([0, 1, 2, 3], solLineSplit);
  assert.equal(evLineSplit.contiguous, false);
  assert.equal(evLineSplit.naturalMode, CLUE_NONCONSECUTIVE);

  const miniPuzzle = {
    cells: [0, 1, 2, 3].map((i) => ({ index: i, q: 0, r: i, ringSlots: [-1,-1,-1,-1,-1,-1], neighbors: [], flowerCells: [], clue: null, flowerClue: null })),
    lines: [{ dirId: 'col', dirLabel: 'Column', cells: [0, 1, 2, 3], count: 3, mode: CLUE_NONCONSECUTIVE }],
    solution: Int8Array.from([CELL_BLUE, CELL_BLACK, CELL_BLUE, CELL_BLUE]),
    totalBlue: 3,
    initialRevealed: [],
  };
  const st = new Int8Array(4).fill(CELL_UNKNOWN);
  const step = findNextLogicalStep(miniPuzzle, st, 1);
  const forcedBlues = step.moves.filter((m) => m.value === CELL_BLUE).map((m) => m.index).sort();
  assert.deepEqual(forcedBlues, [0, 3]);

  console.log('  [PASS] All Hexcells Infinite ring/gap/line/flower rules & deductions exact');
}

function benchmarkSuite(label, hardMode, presets, numSeeds) {
  console.log(`\n=== ${label} (${numSeeds} seeds/preset, hardMode=${hardMode}) ===`);
  for (const key of presets) {
    const times = [];
    let sumCells = 0, minCells = Infinity, maxCells = 0;
    let sumLines = 0, sumFlowers = 0, sumMystery = 0;
    let sumT2Waves = 0, sumT3Waves = 0, sumMultiWaves = 0;
    let sumMultiCellPct = 0, sumFirstWall = 0, countHasWall = 0;
    let zeroMultiCount = 0;

    for (let i = 0; i < numSeeds; i++) {
      const seed = 20000000 + i * 419231 + key.charCodeAt(0) * 10009;
      const t0 = performance.now();
      const puzzle = generatePuzzle(seed, key, { hardMode });
      const dt = performance.now() - t0;
      times.push(dt);

      if (i === 0) {
        const again = generatePuzzle(seed, key, { hardMode });
        assert.deepEqual(Array.from(puzzle.solution), Array.from(again.solution));
        assert.deepEqual(puzzle.initialRevealed, again.initialRevealed);
      }

      const clueErrs = verifyPuzzleCluesAgainstSolution(puzzle);
      assert.equal(clueErrs.length, 0, `Clue errors on seed ${seed}: ${clueErrs.join(', ')}`);

      const maxT = hardMode ? 3 : DIFFICULTY_PRESETS[puzzle.sizeTier].maxTier;
      const res = solvePuzzle(puzzle, { maxTier: maxT });
      assert.equal(res.solved, true, `Seed ${seed} (${key}, hard=${hardMode}) failed zero-guess solve!`);

      const cc = puzzle.metrics.cellCount;
      sumCells += cc;
      if (cc < minCells) minCells = cc;
      if (cc > maxCells) maxCells = cc;
      sumLines += puzzle.metrics.lineCount;
      sumFlowers += puzzle.metrics.flowerCount;
      sumMystery += puzzle.metrics.mysteryCount;

      const t2w = res.tierCounts[2];
      const t3w = res.tierCounts[3];
      sumT2Waves += t2w;
      sumT3Waves += t3w;
      sumMultiWaves += t2w + t3w;
      if (t2w + t3w === 0) zeroMultiCount++;

      const totUnlocked = Math.max(1, res.tierCells[1] + res.tierCells[2] + res.tierCells[3]);
      sumMultiCellPct += ((res.tierCells[2] + res.tierCells[3]) / totUnlocked) * 100;
      if (res.firstBottleneckDepth >= 0) {
        sumFirstWall += res.firstBottleneckDepth;
        countHasWall++;
      }
    }

    const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
    const maxMs = Math.max(...times);
    const avgFirstWall = countHasWall > 0 ? (sumFirstWall / countHasWall).toFixed(1) : 'none';
    console.log(
      `  [${key.toUpperCase().padEnd(6)}] ${numSeeds}/${numSeeds} ZERO-GUESS | ` +
      `avg=${avgMs.toFixed(0)}ms max=${maxMs.toFixed(0)}ms | ` +
      `cells=${(sumCells / numSeeds).toFixed(0)} (${minCells}..${maxCells}) ?=${(sumMystery / numSeeds).toFixed(1)} | ` +
      `T2waves=${(sumT2Waves / numSeeds).toFixed(1)} T3waves=${(sumT3Waves / numSeeds).toFixed(1)} ` +
      `multiCells=${(sumMultiCellPct / numSeeds).toFixed(1)}% firstWall=${avgFirstWall} (autopilotOnly=${zeroMultiCount})`
    );
  }
}

benchmarkSuite('3A. NORMAL MODE BENCHMARK', false, ['small', 'medium', 'large', 'xl'], 10);
benchmarkSuite('3B. HARD MODE BENCHMARK (Multi-Clue Tandem!)', true, ['small', 'medium', 'large', 'xl', 'varied'], 12);

console.log('\nALL ENGINE & HARD MODE TESTS PASSED 100%!');
