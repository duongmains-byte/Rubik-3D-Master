/**
 * audio.js - Procedural Web Audio API Engine (100% không file ngoài)
 */
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.noiseBuffer = null;
    this.settings = { master: 0.8, bgm: 0.45, sfx: 0.85, muted: false };
    this.isPaused = false;
    this._bgmTimer = 0;
    this._bgmStep = 0;
    this._melody = [261.63, 329.63, 392.0, 493.88, 523.25, 392.0, 329.63, 440.0, 293.66, 349.23, 440.0, 523.25, 587.33, 440.0, 392.0, 329.63];
    this._bass = [130.81, 130.81, 110.0, 146.83];
  }

  _ensureCtx() {
    if (this.ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.bgmGain = this.ctx.createGain();
    this.sfxGain = this.ctx.createGain();
    this.bgmGain.connect(this.masterGain);
    this.sfxGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    const len = Math.floor(this.ctx.sampleRate * 0.1);
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    this._syncGains();
    return true;
  }

  unlock() {
    if (this.isPaused || !this._ensureCtx()) return;
    if (this.ctx.state === 'suspended' && !this.settings.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  suspend() {
    this.isPaused = true;
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  resume() {
    this.isPaused = false;
    if (this.ctx && !this.settings.muted && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  applySettings(next) {
    this.settings = { ...this.settings, ...next };
    this._syncGains();
    if (!this.isPaused && this.ctx && !this.settings.muted && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _syncGains() {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.master, now, 0.02);
    this.bgmGain.gain.setTargetAtTime(this.settings.bgm * 0.35, now, 0.02);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfx, now, 0.02);
  }

  update(dt, playBgm) {
    if (this.isPaused || this.settings.muted || !playBgm) return;
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (this.settings.master <= 0 || this.settings.bgm <= 0) return;

    this._bgmTimer += dt;
    if (this._bgmTimer >= 0.72) {
      this._bgmTimer -= 0.72;
      this._playBgmStep(this._bgmStep);
      this._bgmStep = (this._bgmStep + 1) % this._melody.length;
    }
  }

  _playBgmStep(step) {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(this._melody[step], now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
    osc.connect(filter); filter.connect(gain); gain.connect(this.bgmGain);
    osc.start(now); osc.stop(now + 0.7);

    if (step % 4 === 0) {
      const bOsc = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      bOsc.type = 'sine';
      bOsc.frequency.setValueAtTime(this._bass[Math.floor(step / 4) % this._bass.length], now);
      bGain.gain.setValueAtTime(0.0001, now);
      bGain.gain.exponentialRampToValueAtTime(0.16, now + 0.25);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      bOsc.connect(bGain); bGain.connect(this.bgmGain);
      bOsc.start(now); bOsc.stop(now + 2.65);
    }
  }

  _canSfx() {
    if (this.isPaused || this.settings.muted || !this._ensureCtx()) return false;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx.state === 'running';
  }

  playRotate(pitch = 1.0) {
    if (!this._canSfx()) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450 * pitch * (0.92 + Math.random() * 0.16), now);
      bp.Q.setValueAtTime(2.6, now);
      const nG = this.ctx.createGain();
      nG.gain.setValueAtTime(0.32, now);
      nG.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      src.connect(bp); bp.connect(nG); nG.connect(this.sfxGain);
      src.start(now); src.stop(now + 0.05);
    }
    const osc = this.ctx.createOscillator();
    const oG = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(78, now + 0.05);
    oG.gain.setValueAtTime(0.22, now);
    oG.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(oG); oG.connect(this.sfxGain);
    osc.start(now); osc.stop(now + 0.06);
  }

  playClick() {
    if (!this._canSfx()) return;
    this._tone(520, 760, 0.05, 'sine', 0.14, 0);
  }

  playHint() {
    if (!this._canSfx()) return;
    this._tone(659.25, 659.25, 0.25, 'sine', 0.18, 0);
    this._tone(987.77, 987.77, 0.25, 'sine', 0.18, 0.07);
  }

  playStart() {
    if (!this._canSfx()) return;
    [392.0, 523.25, 659.25].forEach((f, i) => this._tone(f, f, 0.18, 'triangle', 0.15, i * 0.065));
  }

  playWin() {
    if (!this._canSfx()) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this._tone(f, f, 0.55, 'triangle', 0.24, i * 0.095));
  }

  playLose() {
    if (!this._canSfx()) return;
    [392.0, 349.23, 293.66].forEach((f, i) => this._tone(f, f, 0.35, 'sine', 0.2, i * 0.14));
  }

  _tone(fStart, fEnd, dur, type, vol, delay) {
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fStart, t);
    if (fEnd !== fStart) osc.frequency.exponentialRampToValueAtTime(fEnd, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g); g.connect(this.sfxGain);
    osc.start(t); osc.stop(t + dur + 0.02);
  }
}

export const audio = new SoundEngine();