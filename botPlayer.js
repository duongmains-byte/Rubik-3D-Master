import { AXIS_NAMES } from './rubik.js';

export const BOT_DIFFICULTY = {
  easy: { label: 'Dễ', thinkDelayMs: 1350, moveDurationMs: 420, mistakeChance: 0.18 },
  medium: { label: 'Trung bình', thinkDelayMs: 680, moveDurationMs: 260, mistakeChance: 0.05 },
  hard: { label: 'Khó', thinkDelayMs: 220, moveDurationMs: 145, mistakeChance: 0 },
};

export class BotPlayer {
  constructor(rubikCube, difficulty = 'medium', onStep = null) {
    this.rubik = rubikCube;
    this.config = BOT_DIFFICULTY[difficulty] || BOT_DIFFICULTY.medium;
    this.onStep = onStep;
    this.active = false;
    this.paused = false;
    this.stepCount = 0;
    this._accMs = 0;
  }

  start() { this.active = true; this.paused = false; this.stepCount = 0; this._accMs = 0; }
  stop() { this.active = false; }
  setPaused(paused) { this.paused = paused; }

  update(dt) {
    if (!this.active || this.paused || this.rubik.isSolvedState || this.rubik.isBusy()) return;
    this._accMs += dt * 1000;
    if (this._accMs < this.config.thinkDelayMs) return;
    this._accMs = 0;

    let move = null;
    if (this.config.mistakeChance > 0 && this.rubik.solutionHistory.length > 2 && Math.random() < this.config.mistakeChance) {
      move = {
        axis: AXIS_NAMES[Math.floor(Math.random() * 3)],
        layer: Math.floor(Math.random() * this.rubik.size),
        dir: Math.random() < 0.5 ? 1 : -1,
      };
    } else {
      move = this.rubik.getNextSolutionMove();
    }

    if (!move) { this.active = false; return; }
    if (this.rubik.enqueueMove(move, { durationMs: this.config.moveDurationMs, recordUser: false })) {
      this.stepCount += 1;
      if (this.onStep) this.onStep(this.stepCount);
    }
  }
}