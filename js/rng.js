/**
 * Deterministic Seeded PRNG utilities for Hexcells Mobile.
 * Uses Mulberry32 so identical 8-digit seeds + size produce identical puzzles.
 */

export function createRng(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randInt(rng, min, maxInclusive) {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

export function shuffle(rng, arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Generates a fresh random 8-digit numeric seed (10000000 - 99999999)
 * matching Hexcells Infinite's iconic 8-digit seed convention.
 */
export function generateRandomSeed() {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return 10000000 + (buf[0] % 90000000);
  }
  return 10000000 + Math.floor(Math.random() * 90000000);
}

/**
 * Parses a user-entered seed string (numeric or arbitrary string) into a clean 8-digit integer.
 */
export function normalizeSeed(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    const n = Math.abs(Math.trunc(input)) % 100000000;
    return n === 0 ? 10000001 : n;
  }
  const str = String(input || '').trim();
  if (/^\d{1,8}$/.test(str)) {
    const n = parseInt(str, 10);
    return n === 0 ? 10000001 : n;
  }
  // FNV-1a hash for arbitrary text seeds -> 8-digit number
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 10000000 + ((h >>> 0) % 90000000);
}

export function formatSeed(seed) {
  return String(seed).padStart(8, '0');
}

/**
 * Returns today's local date as YYYYMMDD integer seed (exact Hexcells Infinite style!).
 */
export function getDailySeed(date = new Date()) {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return y * 10000 + m * 100 + d;
}

export function getDailyDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mixes a numeric seed with a difficulty/size salt so the same seed number
 * produces distinct tailored boards across sizes without colliding.
 */
export function mixSeed(seed, saltStr) {
  let h = (seed >>> 0) ^ 0x9E3779B9;
  for (let i = 0; i < saltStr.length; i++) {
    h ^= saltStr.charCodeAt(i);
    h = Math.imul(h, 0x85EBCA6B);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
