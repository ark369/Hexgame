/**
 * Local persistence layer for settings, active puzzle auto-save, and completion stats.
 */

const KEYS = {
  SETTINGS: 'hexcells_mobile_settings_v1',
  ACTIVE_GAME: 'hexcells_mobile_active_v1',
  STATS: 'hexcells_mobile_stats_v1',
};

export const DEFAULT_SETTINGS = {
  theme: 'light',          // 'light' (Classic Hexcells) | 'dark' (Midnight)
  sound: true,
  longPressAlt: true,      // Long-press on orange cell performs opposite action
  autoDimResolved: false,  // Off by default (classic manual dim); when On, dims clues with 0 unknowns left
  countdownMode: false,    // Off by default (classic static totals); when On, counts down remaining blues per clue
  lastDifficulty: 'varied',
  hardMode: false,         // Multi-clue tandem Hard Mode toggle
};

export const DEFAULT_STATS = {
  solvedCount: 0,
  perfectCount: 0,
  currentStreak: 0,
  bestStreak: 0,
  completedDailies: {},    // { 'YYYY-MM-DD': { mistakes, elapsedMs } }
  byDifficulty: {
    small: { solved: 0, perfect: 0 },
    medium: { solved: 0, perfect: 0 },
    large: { solved: 0, perfect: 0 },
    xl: { solved: 0, perfect: 0 },
  },
};

function safeGet(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {}
}

export function loadSettings() {
  const saved = safeGet(KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export function saveSettings(settings) {
  safeSet(KEYS.SETTINGS, settings);
}

export function loadStats() {
  const saved = safeGet(KEYS.STATS);
  if (!saved) return structuredClone(DEFAULT_STATS);
  return {
    ...DEFAULT_STATS,
    ...saved,
    completedDailies: { ...(saved.completedDailies || {}) },
    byDifficulty: {
      small: { ...DEFAULT_STATS.byDifficulty.small, ...(saved.byDifficulty?.small || {}) },
      medium: { ...DEFAULT_STATS.byDifficulty.medium, ...(saved.byDifficulty?.medium || {}) },
      large: { ...DEFAULT_STATS.byDifficulty.large, ...(saved.byDifficulty?.large || {}) },
      xl: { ...DEFAULT_STATS.byDifficulty.xl, ...(saved.byDifficulty?.xl || {}) },
    },
  };
}

export function saveStats(stats) {
  safeSet(KEYS.STATS, stats);
}

export function saveActiveGame(payload) {
  safeSet(KEYS.ACTIVE_GAME, payload);
}

export function loadActiveGame() {
  return safeGet(KEYS.ACTIVE_GAME);
}

export function clearActiveGame() {
  try {
    localStorage.removeItem(KEYS.ACTIVE_GAME);
  } catch (_) {}
}
