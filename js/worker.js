/**
 * Background Web Worker for non-blocking Hexcells Infinite board generation.
 * Ensures even epic 150-hex Hard Mode puzzles craft smoothly without stalling phone UI animations.
 */

import { generatePuzzle } from './generator.js';

self.addEventListener('message', (e) => {
  const { requestId, seed, difficultyKey, hardMode } = e.data;
  try {
    const puzzle = generatePuzzle(seed, difficultyKey, { hardMode });
    self.postMessage({ requestId, ok: true, puzzle });
  } catch (err) {
    self.postMessage({ requestId, ok: false, error: err?.message || String(err) });
  }
});
