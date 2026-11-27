/**
 * Web Audio API synthesizer inspired by Hexcells Infinite's serene melodic soundscape.
 * Pure procedural synthesis (zero external assets, instant offline playback).
 */

// Calm C-major / A-minor pentatonic scale frequencies across two octaves (Hz)
const PENTATONIC_SCALE = [
  261.63, // C4
  293.66, // D4
  329.63, // E4
  392.00, // G4
  440.00, // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.00, // A5
];

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.hapticsEnabled = true;
    this.streakIndex = 0;
    this.lastBlueTime = 0;
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
  }

  setHapticsEnabled(val) {
    this.hapticsEnabled = Boolean(val);
  }

  ensureContext() {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  vibrate(pattern) {
    if (!this.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  }

  /**
   * Soft marimba/kalimba bell tone for marking a correct BLUE hex.
   * Gently ascends the pentatonic scale on rapid consecutive solves.
   */
  playBlue() {
    this.vibrate(10);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastBlueTime < 2.2) {
      this.streakIndex = (this.streakIndex + 1) % PENTATONIC_SCALE.length;
    } else {
      this.streakIndex = 0;
    }
    this.lastBlueTime = now;

    const freq = PENTATONIC_SCALE[this.streakIndex];
    this._playMarimbaNote(ctx, freq, now, 0.22, 0.14);
  }

  /**
   * Soft percussive muted click for clearing a correct BLACK hex.
   */
  playBlack() {
    this.vibrate(6);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.065);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /**
   * Gentle low wooden thud on a mistake.
   */
  playMistake() {
    this.vibrate([25, 40, 35]);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(88, now + 0.18);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  /**
   * Delicate subtle tick for toggling a guide ray, flower outline, or dimming a clue.
   */
  playTick(high = true) {
    this.vibrate(4);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(high ? 640 : 460, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  /**
   * Warm Hexcells-style ascending arpeggio chord on puzzle completion.
   */
  playVictory(perfect = false) {
    this.vibrate(perfect ? [15, 30, 15, 30, 40] : [15, 30, 25]);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const chord = perfect
      ? [329.63, 392.0, 523.25, 659.25, 783.99, 1046.5]
      : [261.63, 329.63, 392.0, 523.25];

    chord.forEach((freq, i) => {
      this._playMarimbaNote(ctx, freq, now + i * 0.075, 0.55, 0.11);
    });
  }

  _playMarimbaNote(ctx, freq, startTime, duration, peakGain) {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, startTime);

    // Subtle soft harmonic overtone for warm acoustic chime texture
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, startTime);
    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(0.18, startTime);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration * 0.4);

    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0006, startTime + duration);

    osc1.connect(gain);
    osc2.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.02);
    osc2.stop(startTime + duration + 0.02);
  }
}

export const sound = new SoundEngine();
