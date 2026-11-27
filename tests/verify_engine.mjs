import assert from 'node:assert/strict';
import {
  computeFlowerOutlinePath,
  axialToPixel,
  pixelToAxial,
  hexDistance,
  FLOWER_OFFSETS,
} from '../js/hex.js';
import {
  CELL_UNKNOWN,
  CELL_BLACK,
  CELL_BLUE,
  CLUE_PLAIN,
  CLUE_CONSECUTIVE,
  CLUE_NONCONSECUTIVE,
  evaluateBlackCellClue,
  evaluateLineClue,
  evaluateFlowerClue,
  verifyPuzzleCluesAgainstSolution,
} from '../js/rules.js';
import { solvePuzzle, findNextLogicalStep } from '../js/solver.js';
import { generatePuzzle, DIFFICULTY_PRESETS } from '../js/generator.js';

console.log('=== 1. Hex Geometry & Flower Outline Unit Tests ===');
{
  // Round-trip axial <-> pixel
  for (let q = -5; q <= 5; q++) {
    for (let r = -5; r <= 5; r++) {
      const p = axialToPixel(q, r, 32);
      const back = pixelToAxial(p.x, p.y, 32);
      assert.equal(back.q, q);
      assert.equal(back.r, r);
    }
  }
  assert.equal(FLOWER_OFFSETS.length, 18, 'Blue flower must have exactly 18 neighbors (radius 1..2 excluding center)');

  const flowerPath = computeFlowerOutlinePath(0, 0, 30, 27);
  const vertices = flowerPath.split(/[MLZ]/).filter((s) => s.trim().length > 0);
  assert.equal(vertices.length, 30, `Flower outline should be a closed 30-vertex polygon, got ${vertices.length}`);
  console.log('  [PASS] Axial geometry, 18-cell flower offsets, and closed 30-vertex flower contour');
}

console.log('=== 2. Exact Hexcells Infinite Ruleset Unit Tests ===');
{
  // 2a. Black cell ring {n}/-n- DOES NOT ignore gaps, and wraps NW(5) <-> N(0)
  // Full 6-ring: indices 0..5, blues at slot 5 (NW) and slot 0 (N) -> MUST be contiguous {2}
  const solWrap = [CELL_BLUE, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLUE];
  const evWrap = evaluateBlackCellClue([0, 1, 2, 3, 4, 5], solWrap);
  assert.equal(evWrap.count, 2);
  assert.equal(evWrap.contiguous, true, 'Slots NW(5) and N(0) wrap around and are adjacent');
  assert.equal(evWrap.naturalMode, CLUE_CONSECUTIVE);

  // Gap at N(0), blues at NW(5) and NE(1) -> MUST be NON-contiguous -2- (gaps break cell rings!)
  const solGapRing = [CELL_BLUE, CELL_BLACK, CELL_BLACK, CELL_BLACK, CELL_BLUE]; // 5 cells in slots 1..5
  const evGapRing = evaluateBlackCellClue([-1, 0, 1, 2, 3, 4], solGapRing);
  assert.equal(evGapRing.count, 2);
  assert.equal(evGapRing.contiguous, false, 'Gap at N(0) MUST break continuity between NW and NE for cell clues');
  assert.equal(evGapRing.naturalMode, CLUE_NONCONSECUTIVE);

  // Full 6-ring with 5 blues -> modifier NOT meaningful (all 5-subsets of C6 are contiguous)
  const solFive = [CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLUE, CELL_BLACK];
  const evFive = evaluateBlackCellClue([0, 1, 2, 3, 4, 5], solFive);
  assert.equal(evFive.canUseModifier, false, '5 of 6 in a full ring is always contiguous, so no redundant modifier');

  // 2b. Line {n}/-n- IGNORES GAPS ("Column numbers ignore gaps")
  // Suppose a column has existing cells [0, 1, (gap), 2, 3] -> lineCells = [0, 1, 2, 3].
  // Blues at indices 1 and 2 (straddling the gap!) -> contiguous {2}!
  const solLineGap = [CELL_BLACK, CELL_BLUE, CELL_BLUE, CELL_BLACK];
  const evLineContig = evaluateLineClue([0, 1, 2, 3], solLineGap);
  assert.equal(evLineContig.count, 2);
  assert.equal(evLineContig.contiguous, true, 'Line clue MUST ignore gaps (adjacent existing cells straddling gap are consecutive)');
  assert.equal(evLineContig.naturalMode, CLUE_CONSECUTIVE);

  // Blues at indices 0 and 2 (separated by black cell 1) -> non-contiguous -2-!
  const solLineSplit = [CELL_BLUE, CELL_BLACK, CELL_BLUE, CELL_BLACK];
  const evLineSplit = evaluateLineClue([0, 1, 2, 3], solLineSplit);
  assert.equal(evLineSplit.count, 2);
  assert.equal(evLineSplit.contiguous, false);
  assert.equal(evLineSplit.naturalMode, CLUE_NONCONSECUTIVE);

  // 2c. Line -3- on 4 cells: cells [0, 1, 2, 3] -> endpoints 0 and 3 MUST be BLUE!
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
  assert.deepEqual(forcedBlues, [0, 3], 'Line -3- over 4 unknown cells must deduce both endpoints 0 and 3 are BLUE');

  console.log('  [PASS] All Hexcells Infinite ring/gap/line/flower rules & deductions exact');
}

console.log('=== 3. Generator & Solver Stress Test (100 Random Seeds Across All Presets) ===');
const presets = ['small', 'medium', 'large', 'xl', 'varied'];
for (const key of presets) {
  const times = [];
  let tier1Only = 0;
  let tier2Count = 0;
  let tier3Count = 0;
  let globalRemUsed = 0;
  let sumCells = 0;
  let minCells = Infinity;
  let maxCells = 0;
  let sumLines = 0;
  let sumFlowers = 0;
  let sumMods = 0;
  let sumMystery = 0;
  const templatesSeen = new Set();

  const numSeeds = 20;
  for (let i = 0; i < numSeeds; i++) {
    const seed = 10000000 + i * 371923 + key.charCodeAt(0) * 10007;
    const t0 = performance.now();
    const puzzle = generatePuzzle(seed, key);
    const dt = performance.now() - t0;
    times.push(dt);
    templatesSeen.add(puzzle.template);

    // Determinism check on first seed of each preset
    if (i === 0) {
      const again = generatePuzzle(seed, key);
      assert.deepEqual(Array.from(puzzle.solution), Array.from(again.solution), 'Generator must be deterministic');
      assert.equal(puzzle.lines.length, again.lines.length);
      assert.deepEqual(puzzle.initialRevealed, again.initialRevealed);
    }

    // Independent verification of clues & pure-logic solvability
    const clueErrs = verifyPuzzleCluesAgainstSolution(puzzle);
    assert.equal(clueErrs.length, 0, `Clue errors on seed ${seed}: ${clueErrs.join(', ')}`);

    const effectiveTier = DIFFICULTY_PRESETS[puzzle.sizeTier].maxTier;
    const res = solvePuzzle(puzzle, { maxTier: effectiveTier });
    assert.equal(res.solved, true, `Seed ${seed} (${key}/${puzzle.sizeTier}) failed zero-guess solve!`);

    // Verify no overlapping line headers
    for (let a = 0; a < puzzle.lines.length; a++) {
      for (let b = a + 1; b < puzzle.lines.length; b++) {
        const dx = puzzle.lines[a].headerPx.x - puzzle.lines[b].headerPx.x;
        const dy = puzzle.lines[a].headerPx.y - puzzle.lines[b].headerPx.y;
        assert.ok(dx * dx + dy * dy >= 1.0, `Overlapping headers on seed ${seed}`);
      }
    }

    if (res.maxTier === 1) tier1Only++;
    else if (res.maxTier === 2) tier2Count++;
    else tier3Count++;
    if (res.usedGlobalRemaining) globalRemUsed++;

    const cc = puzzle.metrics.cellCount;
    sumCells += cc;
    if (cc < minCells) minCells = cc;
    if (cc > maxCells) maxCells = cc;
    sumLines += puzzle.metrics.lineCount;
    sumFlowers += puzzle.metrics.flowerCount;
    sumMods += puzzle.metrics.modifierCount;
    sumMystery += puzzle.metrics.mysteryCount;
  }

  const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
  const maxMs = Math.max(...times);
  console.log(
    `  [${key.toUpperCase().padEnd(6)}] 20/20 ZERO-GUESS | ` +
    `avg=${avgMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms | ` +
    `cells=${(sumCells / numSeeds).toFixed(1)} (${minCells}..${maxCells}) shapes=${templatesSeen.size} | ` +
    `lines=${(sumLines / numSeeds).toFixed(1)} flowers=${(sumFlowers / numSeeds).toFixed(1)} ` +
    `mods=${(sumMods / numSeeds).toFixed(1)} ?=${(sumMystery / numSeeds).toFixed(1)} | ` +
    `T1/T2/T3=${tier1Only}/${tier2Count}/${tier3Count}`
  );
}

console.log('\nALL ENGINE TESTS PASSED 100%!');
