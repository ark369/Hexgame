/**
 * Main Application Controller for Hexcells Mobile.
 * Wires together puzzle generation, exact Hexcells Infinite gameplay, touch input,
 * logical hints, auto-save persistence, URL seed sharing, audio, and UI sheets.
 */

import {
  generateRandomSeed,
  normalizeSeed,
  formatSeed,
  getDailySeed,
  getDailyDateKey,
} from './rng.js';
import {
  CELL_UNKNOWN,
  CELL_BLACK,
  CELL_BLUE,
  formatClue,
} from './rules.js';
import { findNextLogicalStep } from './solver.js';
import { generatePuzzle, DIFFICULTY_PRESETS } from './generator.js';
import { sound } from './audio.js';
import {
  loadSettings,
  saveSettings,
  loadStats,
  saveStats,
  saveActiveGame,
  loadActiveGame,
} from './storage.js';
import { BoardRenderer } from './renderer.js';
import { BoardInputController } from './input.js';

class HexcellsApp {
  constructor() {
    this.settings = loadSettings();
    this.stats = loadStats();

    // Active puzzle runtime state
    this.puzzle = null;
    this.isDaily = false;
    this.cellState = null; // Int8Array
    this.dimmedCells = new Set();
    this.dimmedLines = new Set();
    this.activeFlowers = new Set();
    this.activeLines = new Set();
    this.mistakes = 0;
    this.remainingBlue = 0;
    this.remainingUnknown = 0;
    this.completed = false;
    this.hint = null;

    // Active tool mode ('blue' | 'black')
    this.mode = 'blue';

    // Elapsed play timer (pauses automatically when app is backgrounded)
    this.elapsedMs = 0;
    this.lastTickAt = 0;

    // Selected difficulty & logic mode inside New Game sheet
    this.pendingDifficulty = this.settings.lastDifficulty || 'varied';
    this.pendingHardMode = Boolean(this.settings.hardMode);

    // Async Web Worker board generator state
    this._worker = null;
    this._workerPending = new Map();
    this._genRequestId = 0;
    this._activeGenId = 0;
    this._loaderTimer = null;
    this._initWorker();

    // Toast timer
    this.toastTimer = null;

    this._cacheDom();
    this._applyTheme();
    this._syncSettingsUI();

    this.renderer = new BoardRenderer(this.dom.boardSvg);
    this.renderer.onCameraChange = (isDefault) => {
      this.dom.btnResetView.classList.toggle('is-hidden', isDefault);
    };

    this.input = new BoardInputController(this.dom.boardSvg, this.renderer, {
      onPrimaryTap: (target, pointerType) => this._handlePrimaryTap(target, pointerType),
      onSecondaryAction: (target) => this._handleSecondaryAction(target),
      onLongPressAction: (target) => this._handleLongPressAction(target),
      getLongPressInfo: (target) => this._getLongPressInfo(target),
    });

    this._bindUI();
    this._bindResizeAndLifecycle();
    this._registerServiceWorker();

    // Load initial board from URL params, saved session, or fresh random seed
    this._bootstrapInitialGame();
  }

  _initWorker() {
    if (typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', (e) => {
        const { requestId, ok, puzzle, error } = e.data || {};
        const pending = this._workerPending.get(requestId);
        if (!pending) return;
        this._workerPending.delete(requestId);
        if (ok) pending.resolve(puzzle);
        else pending.reject(new Error(error || 'Worker generation failed'));
      });
      worker.addEventListener('error', (err) => {
        // Gracefully fall back to synchronous generation if module worker fails
        this._worker = null;
        for (const pending of this._workerPending.values()) {
          pending.reject(err);
        }
        this._workerPending.clear();
      });
      this._worker = worker;
    } catch (_) {
      this._worker = null;
    }
  }

  _generatePuzzleAsync(seed, difficultyKey, hardMode) {
    const cleanSeed = normalizeSeed(seed);
    if (!this._worker) {
      return Promise.resolve(generatePuzzle(cleanSeed, difficultyKey, { hardMode }));
    }
    return new Promise((resolve, reject) => {
      const requestId = ++this._genRequestId;
      this._workerPending.set(requestId, { resolve, reject });
      this._worker.postMessage({ requestId, seed: cleanSeed, difficultyKey, hardMode });
    }).catch(() => generatePuzzle(cleanSeed, difficultyKey, { hardMode }));
  }

  _setStageLoader(visible, hardMode = false) {
    clearTimeout(this._loaderTimer);
    if (!visible) {
      this.dom.stageLoader.classList.remove('is-visible', 'is-hard');
      this.dom.stageLoader.setAttribute('aria-hidden', 'true');
      return;
    }
    this.dom.stageLoaderText.textContent = hardMode ? 'Crafting Hard board…' : 'Crafting board…';
    this.dom.stageLoader.classList.toggle('is-hard', hardMode);
    this._loaderTimer = setTimeout(() => {
      this.dom.stageLoader.classList.add('is-visible');
      this.dom.stageLoader.setAttribute('aria-hidden', 'false');
    }, 120);
  }

  _formatBoardToast(puzzle, isDaily = false) {
    const tierPreset = DIFFICULTY_PRESETS[puzzle.sizeTier || puzzle.difficulty] || DIFFICULTY_PRESETS.medium;
    const prefix = isDaily ? 'Daily' : tierPreset.name;
    const hardSuffix = puzzle.hardMode ? ' Hard' : '';
    return `${prefix}${hardSuffix} · ${puzzle.cells.length} hexes`;
  }

  _cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      metaTheme: $('meta-theme-color'),
      boardSvg: $('board-svg'),
      stageToast: $('stage-toast'),
      stageLoader: $('stage-loader'),
      stageLoaderText: $('stage-loader-text'),
      btnSeedMenu: $('btn-seed-menu'),
      hudDiffBadge: $('hud-diff-badge'),
      hudHardTag: $('hud-hard-tag'),
      hudSeedNum: $('hud-seed-num'),
      hudMistakesPill: $('hud-mistakes-pill'),
      hudMistakes: $('hud-mistakes'),
      hudRemainingPill: $('hud-remaining-pill'),
      hudRemaining: $('hud-remaining'),
      btnSettings: $('btn-settings'),
      btnClearGuides: $('btn-clear-guides'),
      btnResetView: $('btn-reset-view'),
      modeSwitcher: $('mode-switcher'),
      btnModeBlue: $('btn-mode-blue'),
      btnModeBlack: $('btn-mode-black'),
      btnHint: $('btn-hint'),
      btnQuickNew: $('btn-quick-new'),
      btnRules: $('btn-rules'),

      backdrop: $('sheet-backdrop'),
      sheetNewGame: $('sheet-new-game'),
      sheetSettings: $('sheet-settings'),
      sheetRules: $('sheet-rules'),
      sheetVictory: $('sheet-victory'),

      dailyDateLabel: $('daily-date-label'),
      dailyStatusLabel: $('daily-status-label'),
      btnPlayDaily: $('btn-play-daily'),
      logicSwitcher: $('logic-mode-switcher'),
      btnLogicNormal: $('btn-logic-normal'),
      btnLogicHard: $('btn-logic-hard'),
      logicModeDesc: $('logic-mode-desc'),
      diffGrid: $('diff-grid'),
      inputSeed: $('input-seed'),
      btnRollSeed: $('btn-roll-seed'),
      btnStartSeed: $('btn-start-seed'),
      btnShareSeed: $('btn-share-seed'),
      statSolved: $('stat-solved'),
      statPerfect: $('stat-perfect'),
      statStreak: $('stat-streak'),

      toggleDark: $('toggle-dark'),
      toggleSound: $('toggle-sound'),
      toggleLongPress: $('toggle-longpress'),
      toggleAutoDim: $('toggle-autodim'),
      toggleCountdown: $('toggle-countdown'),
      btnRestartBoard: $('btn-restart-board'),

      victoryBadge: $('victory-badge'),
      victorySeedMeta: $('victory-seed-meta'),
      victoryTime: $('victory-time'),
      victoryMistakes: $('victory-mistakes'),
      victoryStreak: $('victory-streak'),
      btnVictoryShare: $('btn-victory-share'),
      btnVictoryNext: $('btn-victory-next'),
    };
  }

  _bindUI() {
    // Mode switcher
    this.dom.btnModeBlue.addEventListener('click', () => this.setMode('blue'));
    this.dom.btnModeBlack.addEventListener('click', () => this.setMode('black'));

    // Top HUD & Dock buttons
    this.dom.btnSeedMenu.addEventListener('click', () => this.openSheet(this.dom.sheetNewGame));
    this.dom.btnSettings.addEventListener('click', () => this.openSheet(this.dom.sheetSettings));
    this.dom.btnRules.addEventListener('click', () => this.openSheet(this.dom.sheetRules));
    this.dom.btnHint.addEventListener('click', () => this.triggerHint());

    this.dom.btnQuickNew.addEventListener('click', () => {
      sound.playTick(true);
      const hardMode = Boolean(this.settings.hardMode);
      this.startNewPuzzle(
        generateRandomSeed(),
        this.settings.lastDifficulty || 'varied',
        false,
        hardMode,
        (p) => this.showToast(this._formatBoardToast(p, false))
      );
    });

    this.dom.btnResetView.addEventListener('click', () => {
      sound.playTick(true);
      this.renderer.fitToViewport(true);
    });

    this.dom.btnClearGuides.addEventListener('click', () => {
      sound.playTick(false);
      this.activeFlowers.clear();
      this.activeLines.clear();
      this.hint = null;
      this._renderBoard();
    });

    // Sheet backdrop & close buttons
    this.dom.backdrop.addEventListener('click', () => this.closeAllSheets());
    document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeAllSheets());
    });

    // New Game sheet interactions
    this.dom.btnPlayDaily.addEventListener('click', () => {
      this.settings.hardMode = this.pendingHardMode;
      saveSettings(this.settings);
      this.closeAllSheets();
      this.startNewPuzzle(
        getDailySeed(),
        'large',
        true,
        this.pendingHardMode,
        (p) => this.showToast(this._formatBoardToast(p, true))
      );
    });

    this.dom.btnLogicNormal.addEventListener('click', () => {
      if (!this.pendingHardMode) return;
      this.pendingHardMode = false;
      this._syncLogicModeUI();
      sound.playTick(true);
    });

    this.dom.btnLogicHard.addEventListener('click', () => {
      if (this.pendingHardMode) return;
      this.pendingHardMode = true;
      this._syncLogicModeUI();
      sound.playTick(true);
    });

    this.dom.diffGrid.querySelectorAll('.diff-card').forEach((card) => {
      card.addEventListener('click', () => {
        this.pendingDifficulty = card.dataset.diff;
        this._syncDiffCards();
        sound.playTick(true);
      });
    });

    this.dom.btnRollSeed.addEventListener('click', () => {
      this.dom.inputSeed.value = formatSeed(generateRandomSeed());
      sound.playTick(true);
    });

    this.dom.btnStartSeed.addEventListener('click', () => {
      const seedVal = this.dom.inputSeed.value.trim();
      const seed = seedVal ? normalizeSeed(seedVal) : generateRandomSeed();
      this.settings.lastDifficulty = this.pendingDifficulty;
      this.settings.hardMode = this.pendingHardMode;
      saveSettings(this.settings);
      this.closeAllSheets();
      this.startNewPuzzle(
        seed,
        this.pendingDifficulty,
        false,
        this.pendingHardMode,
        (p) => this.showToast(this._formatBoardToast(p, false))
      );
    });

    this.dom.btnShareSeed.addEventListener('click', () => this._copyShareLink());

    // Settings toggles
    const wireToggle = (el, key, onAfter) => {
      el.addEventListener('click', () => {
        this.settings[key] = !this.settings[key];
        saveSettings(this.settings);
        this._syncSettingsUI();
        if (onAfter) onAfter();
        sound.playTick(this.settings[key]);
      });
    };

    this.dom.toggleDark.addEventListener('click', () => {
      this.settings.theme = this.settings.theme === 'dark' ? 'light' : 'dark';
      saveSettings(this.settings);
      this._applyTheme();
      this._syncSettingsUI();
      sound.playTick(true);
    });

    wireToggle(this.dom.toggleSound, 'sound', () => sound.setEnabled(this.settings.sound));
    wireToggle(this.dom.toggleLongPress, 'longPressAlt');
    wireToggle(this.dom.toggleAutoDim, 'autoDimResolved', () => {
      if (this.settings.autoDimResolved) this._applyAutoDim();
      this._renderBoard();
    });
    wireToggle(this.dom.toggleCountdown, 'countdownMode', () => this._renderBoard());

    this.dom.btnRestartBoard.addEventListener('click', () => {
      if (!this.puzzle) return;
      this.closeAllSheets();
      this.startNewPuzzle(
        this.puzzle.seed,
        this.puzzle.difficulty,
        this.isDaily,
        Boolean(this.puzzle.hardMode),
        () => this.showToast('Board restarted')
      );
    });

    // Victory sheet actions
    this.dom.btnVictoryShare.addEventListener('click', () => this._copyShareLink());
    this.dom.btnVictoryNext.addEventListener('click', () => {
      this.closeAllSheets();
      const hardMode = Boolean(this.settings.hardMode);
      this.startNewPuzzle(
        generateRandomSeed(),
        this.settings.lastDifficulty || 'varied',
        false,
        hardMode,
        (p) => this.showToast(this._formatBoardToast(p, false))
      );
    });

    // Desktop keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (document.activeElement === this.dom.inputSeed) {
        if (e.key === 'Enter') this.dom.btnStartSeed.click();
        return;
      }
      if (e.key === 'Escape') this.closeAllSheets();
      else if (e.key === 'b' || e.key === 'B' || e.key === '1') this.setMode('blue');
      else if (e.key === 'x' || e.key === 'X' || e.key === '2') this.setMode('black');
      else if (e.key === ' ') {
        e.preventDefault();
        this.setMode(this.mode === 'blue' ? 'black' : 'blue');
      } else if (e.key === 'h' || e.key === 'H') this.triggerHint();
      else if (e.key === 'r' || e.key === 'R') this.renderer.fitToViewport(true);
      else if (e.key === 'n' || e.key === 'N') this.dom.btnQuickNew.click();
    });
  }

  _bindResizeAndLifecycle() {
    const stage = this.dom.boardSvg.parentElement;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          this.renderer.resize(width, height, true);
        }
      }
    });
    ro.observe(stage);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this._pauseTimer();
        this._persistActiveGame();
      } else if (!this.completed) {
        this.lastTickAt = Date.now();
      }
    });
  }

  _registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async _bootstrapInitialGame() {
    // 1. Check URL query params (?seed=12345678&size=large&hard=1 or ?daily=1&hard=1)
    const params = new URLSearchParams(window.location.search);
    const hardParam = params.get('hard');
    const hasHardParam = hardParam !== null;
    const hardFromUrl = hardParam === '1' || hardParam === 'true';

    if (params.get('daily') === '1') {
      const hardMode = hasHardParam ? hardFromUrl : Boolean(this.settings.hardMode);
      if (hasHardParam) {
        this.settings.hardMode = hardMode;
        saveSettings(this.settings);
      }
      await this.startNewPuzzle(getDailySeed(), 'large', true, hardMode);
      return;
    }
    if (params.has('seed')) {
      const seed = normalizeSeed(params.get('seed'));
      const diff = DIFFICULTY_PRESETS[params.get('size')] ? params.get('size') : 'varied';
      this.settings.lastDifficulty = diff;
      this.settings.hardMode = hardFromUrl;
      saveSettings(this.settings);
      await this.startNewPuzzle(seed, diff, false, hardFromUrl);
      return;
    }

    // 2. Try restoring an unfinished saved session
    const saved = loadActiveGame();
    if (saved && saved.seed && DIFFICULTY_PRESETS[saved.difficulty] && !saved.completed) {
      try {
        await this._restoreSavedGame(saved);
        return;
      } catch (_) {}
    }

    // 3. Otherwise generate a fresh board using selected size / logic mode
    await this.startNewPuzzle(
      generateRandomSeed(),
      this.settings.lastDifficulty || 'varied',
      false,
      Boolean(this.settings.hardMode)
    );
  }

  _applyTheme() {
    const isDark = this.settings.theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    if (this.dom.metaTheme) {
      this.dom.metaTheme.setAttribute('content', isDark ? '#1a212c' : '#f3f5f8');
    }
  }

  _syncSettingsUI() {
    sound.setEnabled(this.settings.sound);

    this.dom.toggleDark.setAttribute('aria-checked', String(this.settings.theme === 'dark'));
    this.dom.toggleSound.setAttribute('aria-checked', String(this.settings.sound));
    this.dom.toggleLongPress.setAttribute('aria-checked', String(this.settings.longPressAlt));
    this.dom.toggleAutoDim.setAttribute('aria-checked', String(this.settings.autoDimResolved));
    this.dom.toggleCountdown.setAttribute('aria-checked', String(this.settings.countdownMode));
  }

  _syncDiffCards() {
    this.dom.diffGrid.querySelectorAll('.diff-card').forEach((card) => {
      card.classList.toggle('is-selected', card.dataset.diff === this.pendingDifficulty);
    });
  }

  _syncDailyCardStatus() {
    const isHard = this.pendingHardMode;
    const todayKey = isHard ? `${getDailyDateKey()}:hard` : getDailyDateKey();
    const done = this.stats.completedDailies[todayKey];
    if (done) {
      this.dom.dailyStatusLabel.textContent =
        done.mistakes === 0
          ? `Solved Perfect in ${this._formatDuration(done.elapsedMs)}`
          : `Solved (${done.mistakes} mistake${done.mistakes === 1 ? '' : 's'})`;
      this.dom.btnPlayDaily.textContent = 'Replay Daily';
    } else {
      this.dom.dailyStatusLabel.textContent = `Seed #${formatSeed(getDailySeed())} · Large${isHard ? ' · Hard' : ''}`;
      this.dom.btnPlayDaily.textContent = isHard ? 'Play Hard Daily' : 'Play Daily';
    }
  }

  _syncLogicModeUI() {
    const isHard = this.pendingHardMode;
    this.dom.logicSwitcher.setAttribute('data-hard', String(isHard));
    this.dom.btnLogicNormal.classList.toggle('is-active', !isHard);
    this.dom.btnLogicNormal.setAttribute('aria-checked', String(!isHard));
    this.dom.btnLogicHard.classList.toggle('is-active', isHard);
    this.dom.btnLogicHard.setAttribute('aria-checked', String(isHard));

    this.dom.diffGrid.classList.toggle('is-hard', isHard);
    this.dom.btnStartSeed.classList.toggle('is-hard', isHard);
    this.dom.btnPlayDaily.classList.toggle('is-hard', isHard);

    this.dom.logicModeDesc.textContent = isHard
      ? 'Multi-clue tandem deductions — fewer obvious clues, more ? cells, zero guessing.'
      : 'Balanced classic flow — direct deductions with occasional shared-hex logic.';

    this._syncDailyCardStatus();
  }

  _syncNewGameSheet() {
    const todayDate = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    this.dom.dailyDateLabel.textContent = todayDate;

    this.pendingDifficulty = this.puzzle ? this.puzzle.difficulty : (this.settings.lastDifficulty || 'varied');
    this.pendingHardMode = this.puzzle ? Boolean(this.puzzle.hardMode) : Boolean(this.settings.hardMode);
    this._syncLogicModeUI();
    this._syncDiffCards();
    this.dom.inputSeed.value = this.puzzle ? formatSeed(this.puzzle.seed) : formatSeed(generateRandomSeed());

    this.dom.statSolved.textContent = String(this.stats.solvedCount);
    this.dom.statPerfect.textContent = String(this.stats.perfectCount);
    this.dom.statStreak.textContent = String(this.stats.currentStreak);
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.dom.modeSwitcher.setAttribute('data-mode', mode);
    this.dom.btnModeBlue.classList.toggle('is-active', mode === 'blue');
    this.dom.btnModeBlue.setAttribute('aria-checked', String(mode === 'blue'));
    this.dom.btnModeBlack.classList.toggle('is-active', mode === 'black');
    this.dom.btnModeBlack.setAttribute('aria-checked', String(mode === 'black'));
    sound.playTick(mode === 'blue');
  }

  /**
   * Generates & mounts a deterministic verified zero-guess Hexcells Infinite puzzle
   * asynchronously via Web Worker so phone UI stays smooth even on Huge Hard boards.
   */
  async startNewPuzzle(seed, difficultyKey = 'varied', isDaily = false, hardMode = Boolean(this.settings.hardMode), onLoaded = null) {
    const cleanSeed = normalizeSeed(seed);
    const reqId = ++this._activeGenId;
    this._setStageLoader(true, hardMode);

    let puzzle;
    try {
      puzzle = await this._generatePuzzleAsync(cleanSeed, difficultyKey, hardMode);
    } finally {
      if (reqId === this._activeGenId) {
        this._setStageLoader(false);
      }
    }

    if (reqId !== this._activeGenId) return;

    this.puzzle = puzzle;
    this.isDaily = isDaily;
    this.cellState = new Int8Array(puzzle.cells.length);
    this.cellState.fill(CELL_UNKNOWN);

    for (const idx of puzzle.initialRevealed) {
      this.cellState[idx] = puzzle.solution[idx];
    }

    this.dimmedCells = new Set();
    this.dimmedLines = new Set();
    this.activeFlowers = new Set();
    this.activeLines = new Set();
    this.mistakes = 0;
    this.completed = false;
    this.hint = null;
    this.elapsedMs = 0;
    this.lastTickAt = Date.now();

    this._recomputeCounters();
    if (this.settings.autoDimResolved) this._applyAutoDim();

    this._mountAndDraw();
    this._persistActiveGame();

    if (typeof onLoaded === 'function') {
      onLoaded(puzzle);
    }
  }

  async _restoreSavedGame(saved) {
    const reqId = ++this._activeGenId;
    const hardMode = Boolean(saved.hardMode);
    this._setStageLoader(true, hardMode);

    let puzzle;
    try {
      puzzle = await this._generatePuzzleAsync(saved.seed, saved.difficulty, hardMode);
    } finally {
      if (reqId === this._activeGenId) {
        this._setStageLoader(false);
      }
    }

    if (reqId !== this._activeGenId) return;
    if (!Array.isArray(saved.cellState) || saved.cellState.length !== puzzle.cells.length) {
      throw new Error('Incompatible saved board');
    }

    this.puzzle = puzzle;
    this.isDaily = Boolean(saved.isDaily);
    this.cellState = Int8Array.from(saved.cellState);
    this.dimmedCells = new Set(saved.dimmedCells || []);
    this.dimmedLines = new Set(saved.dimmedLines || []);
    this.activeFlowers = new Set(saved.activeFlowers || []);
    this.activeLines = new Set(saved.activeLines || []);
    this.mistakes = saved.mistakes || 0;
    this.completed = Boolean(saved.completed);
    this.hint = null;
    this.elapsedMs = saved.elapsedMs || 0;
    this.lastTickAt = Date.now();

    this._recomputeCounters();
    this._mountAndDraw();
  }

  _mountAndDraw() {
    const stage = this.dom.boardSvg.parentElement;
    const rect = stage.getBoundingClientRect();
    this.renderer.viewport = {
      width: Math.max(280, rect.width || window.innerWidth),
      height: Math.max(300, rect.height || window.innerHeight - 130),
    };
    this.renderer.mountPuzzle(this.puzzle);
    this._renderHud();
    this._renderBoard();
  }

  _recomputeCounters() {
    let foundBlue = 0;
    let unknown = 0;
    for (let i = 0; i < this.cellState.length; i++) {
      if (this.cellState[i] === CELL_BLUE) foundBlue++;
      else if (this.cellState[i] === CELL_UNKNOWN) unknown++;
    }
    this.remainingBlue = this.puzzle.totalBlue - foundBlue;
    this.remainingUnknown = unknown;
  }

  _renderHud() {
    const tierPreset = DIFFICULTY_PRESETS[this.puzzle.sizeTier || this.puzzle.difficulty] || DIFFICULTY_PRESETS.medium;
    this.dom.hudDiffBadge.textContent = this.isDaily ? 'Daily' : tierPreset.name;
    this.dom.hudHardTag.classList.toggle('is-hidden', !this.puzzle.hardMode);
    this.dom.hudSeedNum.textContent = formatSeed(this.puzzle.seed);

    this.dom.hudMistakes.textContent = String(this.mistakes);
    this.dom.hudMistakesPill.classList.toggle('has-mistakes', this.mistakes > 0);

    this.dom.hudRemaining.textContent = String(this.remainingBlue);
    this.dom.hudRemainingPill.classList.toggle('is-zero', this.remainingBlue === 0);
  }

  _renderBoard() {
    this.renderer.syncState({
      cellState: this.cellState,
      dimmedCells: this.dimmedCells,
      dimmedLines: this.dimmedLines,
      activeFlowers: this.activeFlowers,
      activeLines: this.activeLines,
      hint: this.hint,
      countdownMode: this.settings.countdownMode,
    });
    const hasGuides = this.activeFlowers.size > 0 || this.activeLines.size > 0 || this.hint !== null;
    this.dom.btnClearGuides.classList.toggle('is-hidden', !hasGuides);
  }

  /* ========================================================================
     Player Input Handlers (Touch + Desktop)
     ======================================================================== */

  _getLongPressInfo(target) {
    if (!this.puzzle || this.completed) return { enabled: false };
    if (target.type === 'line') {
      return { enabled: true, variant: 'dim' };
    }
    const idx = target.index;
    const st = this.cellState[idx];
    if (st === CELL_UNKNOWN) {
      if (!this.settings.longPressAlt) return { enabled: false };
      return { enabled: true, variant: this.mode === 'blue' ? 'black' : 'blue' };
    }
    if (st === CELL_BLUE && this.puzzle.cells[idx].flowerClue !== null) {
      return { enabled: true, variant: 'dim' };
    }
    return { enabled: false };
  }

  _handlePrimaryTap(target, pointerType) {
    if (!this.puzzle) return;

    if (target.type === 'line') {
      this._toggleLineGuide(target.index);
      return;
    }

    const idx = target.index;
    const st = this.cellState[idx];

    if (st === CELL_UNKNOWN) {
      if (this.completed) return;
      const attemptVal = this.mode === 'blue' ? CELL_BLUE : CELL_BLACK;
      this._attemptCell(idx, attemptVal);
    } else if (st === CELL_BLACK) {
      // Single-tap revealed black cell directly toggles Dim (zero conflict!)
      if (this.puzzle.cells[idx].clue) {
        this._toggleCellDim(idx);
      }
    } else if (st === CELL_BLUE) {
      // Single-tap revealed blue flower toggles radius-2 flower outline!
      if (this.puzzle.cells[idx].flowerClue !== null) {
        this._toggleFlowerGuide(idx);
      }
    }
  }

  /**
   * Desktop right-click: Clear Black on orange hex, Dim on any revealed clue/line.
   */
  _handleSecondaryAction(target) {
    if (!this.puzzle) return;

    if (target.type === 'line') {
      this._toggleLineDim(target.index);
      return;
    }

    const idx = target.index;
    const st = this.cellState[idx];

    if (st === CELL_UNKNOWN) {
      if (this.completed) return;
      this._attemptCell(idx, CELL_BLACK);
    } else if (st === CELL_BLACK && this.puzzle.cells[idx].clue) {
      this._toggleCellDim(idx);
    } else if (st === CELL_BLUE && this.puzzle.cells[idx].flowerClue !== null) {
      this._toggleCellDim(idx);
    }
  }

  /**
   * Touch long-press: Opposite Blue/Black action on orange hex, or Dim on flower/line header.
   */
  _handleLongPressAction(target) {
    if (!this.puzzle) return;

    if (target.type === 'line') {
      this._toggleLineDim(target.index);
      return;
    }

    const idx = target.index;
    const st = this.cellState[idx];
    if (st === CELL_UNKNOWN) {
      if (this.completed) return;
      const oppositeVal = this.mode === 'blue' ? CELL_BLACK : CELL_BLUE;
      this._attemptCell(idx, oppositeVal);
    } else if (st === CELL_BLUE && this.puzzle.cells[idx].flowerClue !== null) {
      this._toggleCellDim(idx);
    }
  }

  _attemptCell(idx, attemptVal) {
    const truth = this.puzzle.solution[idx];
    if (attemptVal === truth) {
      this.cellState[idx] = truth;
      this.hint = null;
      this._recomputeCounters();

      if (truth === CELL_BLUE) {
        sound.playBlue();
        this.dom.hudRemainingPill.classList.remove('pulse');
        void this.dom.hudRemainingPill.offsetWidth;
        this.dom.hudRemainingPill.classList.add('pulse');
        setTimeout(() => this.dom.hudRemainingPill.classList.remove('pulse'), 180);
      } else {
        sound.playBlack();
      }

      if (this.settings.autoDimResolved) {
        this._applyAutoDim();
      }

      this.renderer.animateReveal(idx);
      this._renderHud();
      this._renderBoard();
      this._persistActiveGame();

      if (this.remainingUnknown === 0) {
        this._handleVictory();
      }
    } else {
      // Exact Hexcells Infinite mistake behavior: stays orange, flashes red, increments Mistakes
      this.mistakes++;
      sound.playMistake();
      this.renderer.animateMistake(idx);
      this._renderHud();
      this._persistActiveGame();
    }
  }

  _toggleCellDim(idx) {
    if (this.dimmedCells.has(idx)) {
      this.dimmedCells.delete(idx);
      sound.playTick(true);
    } else {
      this.dimmedCells.add(idx);
      // Automatically turn off flower outline if user dims that flower
      this.activeFlowers.delete(idx);
      sound.playTick(false);
    }
    this._renderBoard();
    this._persistActiveGame();
  }

  _toggleLineDim(li) {
    if (this.dimmedLines.has(li)) {
      this.dimmedLines.delete(li);
      sound.playTick(true);
    } else {
      this.dimmedLines.add(li);
      this.activeLines.delete(li);
      sound.playTick(false);
    }
    this._renderBoard();
    this._persistActiveGame();
  }

  _toggleFlowerGuide(idx) {
    if (this.activeFlowers.has(idx)) {
      this.activeFlowers.delete(idx);
      sound.playTick(false);
    } else {
      this.activeFlowers.add(idx);
      sound.playTick(true);
    }
    this._renderBoard();
  }

  _toggleLineGuide(li) {
    if (this.activeLines.has(li)) {
      this.activeLines.delete(li);
      sound.playTick(false);
    } else {
      this.activeLines.add(li);
      sound.playTick(true);
    }
    this._renderBoard();
  }

  /**
   * Optional QOL (off by default): auto-dims clues only once EVERY cell in their scope is revealed.
   * Never leaks spoiler information!
   */
  _applyAutoDim() {
    for (let i = 0; i < this.puzzle.cells.length; i++) {
      const cell = this.puzzle.cells[i];
      if (this.cellState[i] === CELL_BLACK && cell.clue) {
        if (cell.neighbors.every((nb) => this.cellState[nb] !== CELL_UNKNOWN)) {
          this.dimmedCells.add(i);
        }
      } else if (this.cellState[i] === CELL_BLUE && cell.flowerClue !== null) {
        if (cell.flowerCells.every((fc) => this.cellState[fc] !== CELL_UNKNOWN)) {
          this.dimmedCells.add(i);
          this.activeFlowers.delete(i);
        }
      }
    }
    for (let li = 0; li < this.puzzle.lines.length; li++) {
      const line = this.puzzle.lines[li];
      if (line.cells.every((ci) => this.cellState[ci] !== CELL_UNKNOWN)) {
        this.dimmedLines.add(li);
        this.activeLines.delete(li);
      }
    }
  }

  /* ========================================================================
     Smart Logical Hint Engine
     ======================================================================== */

  triggerHint() {
    if (!this.puzzle || this.completed) return;

    const step = findNextLogicalStep(this.puzzle, this.cellState, 3);
    if (!step || step.moves.length === 0) {
      this.showToast('No hint available right now');
      return;
    }

    const move = step.moves[0];
    this.hint = {
      targetIndex: move.index,
      value: move.value,
      sources: move.sources || [],
      tier: step.tier,
      proof: move.proof || null,
    };

    // Automatically reveal supporting line/flower guides so the player sees the exact logic!
    for (const s of this.hint.sources) {
      if (s.kind === 'line') this.activeLines.add(s.sourceIndex);
      else if (s.kind === 'flower') this.activeFlowers.add(s.sourceIndex);
    }

    sound.playTick(true);
    this._renderBoard();

    const colorWord = move.value === CELL_BLUE ? 'Blue' : 'Black';
    const seen = new Set();
    const srcLabels = [];
    for (const s of move.sources || []) {
      if (s && s.label && !seen.has(s.label)) {
        seen.add(s.label);
        srcLabels.push(s.label);
        if (srcLabels.length >= 3) break;
      }
    }

    let msg;
    if (srcLabels.length === 0) {
      msg = `Highlighted hex can be deduced as ${colorWord}`;
    } else if (step.tier === 1) {
      msg = `Check ${srcLabels[0]} → highlighted hex is ${colorWord}`;
    } else if (step.tier === 2) {
      msg = `Combine ${srcLabels.join(' + ')} → hex is ${colorWord}`;
    } else if (move.proof === 'contradiction') {
      msg = `What-if check (${srcLabels.join(' + ')}) → hex must be ${colorWord}`;
    } else if (move.proof === 'consensus') {
      msg = `Either branch (${srcLabels.join(' + ')}) forces hex ${colorWord}`;
    } else {
      msg = `Tandem lock (${srcLabels.join(' + ')}) → hex is ${colorWord}`;
    }

    this.showToast(msg, step.tier >= 2 ? 5200 : 4200);
  }

  /* ========================================================================
     Victory, Timer & Persistence
     ======================================================================== */

  _pauseTimer() {
    if (this.lastTickAt > 0 && !this.completed) {
      this.elapsedMs += Math.max(0, Date.now() - this.lastTickAt);
      this.lastTickAt = 0;
    }
  }

  _getCurrentElapsedMs() {
    if (this.completed || this.lastTickAt === 0) return this.elapsedMs;
    return this.elapsedMs + Math.max(0, Date.now() - this.lastTickAt);
  }

  _handleVictory() {
    this._pauseTimer();
    this.completed = true;
    this.activeFlowers.clear();
    this.activeLines.clear();
    this.hint = null;
    this._renderBoard();

    const isPerfect = this.mistakes === 0;
    sound.playVictory(isPerfect);
    this.renderer.animateVictory();

    // Update lifetime stats
    this.stats.solvedCount++;
    if (isPerfect) {
      this.stats.perfectCount++;
      this.stats.currentStreak++;
      if (this.stats.currentStreak > this.stats.bestStreak) {
        this.stats.bestStreak = this.stats.currentStreak;
      }
    } else {
      this.stats.currentStreak = 0;
    }

    const tierKey = this.puzzle.sizeTier || this.puzzle.difficulty;
    const diffStats = this.stats.byDifficulty[tierKey];
    if (diffStats) {
      diffStats.solved++;
      if (isPerfect) diffStats.perfect++;
    }

    if (this.isDaily) {
      const key = this.puzzle.hardMode ? `${getDailyDateKey()}:hard` : getDailyDateKey();
      const prev = this.stats.completedDailies[key];
      if (!prev || this.mistakes < prev.mistakes) {
        this.stats.completedDailies[key] = {
          mistakes: this.mistakes,
          elapsedMs: this.elapsedMs,
        };
      }
    }

    saveStats(this.stats);
    this._persistActiveGame();

    // Populate victory card and show after celebratory ripple finishes
    const preset = DIFFICULTY_PRESETS[tierKey] || DIFFICULTY_PRESETS.medium;
    const hardSuffix = this.puzzle.hardMode ? ' Hard' : '';
    this.dom.victoryBadge.textContent = isPerfect ? 'Perfect Clear' : 'Solved';
    this.dom.victoryBadge.classList.toggle('has-mistakes', !isPerfect);
    this.dom.victorySeedMeta.textContent = `${this.isDaily ? 'Daily' : preset.name}${hardSuffix} (${this.puzzle.cells.length} hexes) · #${formatSeed(this.puzzle.seed)}`;
    this.dom.victoryTime.textContent = this._formatDuration(this.elapsedMs);
    this.dom.victoryMistakes.textContent = String(this.mistakes);
    this.dom.victoryStreak.textContent = String(this.stats.currentStreak);

    setTimeout(() => {
      if (this.completed) {
        this.openSheet(this.dom.sheetVictory);
      }
    }, 680);
  }

  _persistActiveGame() {
    if (!this.puzzle) return;
    saveActiveGame({
      seed: this.puzzle.seed,
      difficulty: this.puzzle.difficulty,
      hardMode: Boolean(this.puzzle.hardMode),
      isDaily: this.isDaily,
      cellState: Array.from(this.cellState),
      dimmedCells: Array.from(this.dimmedCells),
      dimmedLines: Array.from(this.dimmedLines),
      activeFlowers: Array.from(this.activeFlowers),
      activeLines: Array.from(this.activeLines),
      mistakes: this.mistakes,
      completed: this.completed,
      elapsedMs: this._getCurrentElapsedMs(),
    });
  }

  _formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  async _copyShareLink() {
    if (!this.puzzle) return;
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('seed', formatSeed(this.puzzle.seed));
    url.searchParams.set('size', this.puzzle.difficulty);
    if (this.puzzle.hardMode) {
      url.searchParams.set('hard', '1');
    }
    const shareUrl = url.toString();
    const hardNote = this.puzzle.hardMode ? ' (Hard)' : '';

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        this.showToast(`Copied seed #${formatSeed(this.puzzle.seed)}${hardNote} link`);
        return;
      }
    } catch (_) {}

    this.showToast(`Seed #${formatSeed(this.puzzle.seed)} (${this.puzzle.difficulty}${this.puzzle.hardMode ? ' · Hard' : ''})`);
  }

  /* ========================================================================
     Bottom Sheets & Toasts
     ======================================================================== */

  openSheet(sheetEl) {
    this.closeAllSheets(false);
    if (sheetEl === this.dom.sheetNewGame) {
      this._syncNewGameSheet();
    }
    this.dom.backdrop.classList.add('is-open');
    this.dom.backdrop.classList.toggle('is-victory', sheetEl === this.dom.sheetVictory);
    this.dom.backdrop.setAttribute('aria-hidden', 'false');
    sheetEl.classList.add('is-open');
    sheetEl.setAttribute('aria-hidden', 'false');
  }

  closeAllSheets(playSound = false) {
    this.dom.backdrop.classList.remove('is-open', 'is-victory');
    this.dom.backdrop.setAttribute('aria-hidden', 'true');
    [
      this.dom.sheetNewGame,
      this.dom.sheetSettings,
      this.dom.sheetRules,
      this.dom.sheetVictory,
    ].forEach((el) => {
      el.classList.remove('is-open');
      el.setAttribute('aria-hidden', 'true');
    });
    if (playSound) sound.playTick(false);
  }

  showToast(message, durationMs = 2400) {
    this.dom.stageToast.textContent = message;
    this.dom.stageToast.classList.add('is-visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.dom.stageToast.classList.remove('is-visible');
    }, durationMs);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__hexcellsApp = new HexcellsApp();
});
