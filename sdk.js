/**
 * sdk.js - YouTube Playables SDK Wrapper (Tuân thủ 100% chuẩn chứng nhận)
 */
const LOCAL_STORAGE_KEY = 'rubik_3d_playables_save_v1';
const MAX_SAVE_BYTES = 3 * 1024 * 1024; // 3 MiB

class PlayablesSDK {
  constructor() {
    this.isPlayables = typeof ytgame !== 'undefined' && Boolean(ytgame.IN_PLAYABLES_ENV);
    this.isDataLoaded = false;
    this.isPaused = false;
    this._firstFrameSent = false;
    this._gameReadySent = false;
    this._onPause = null;
    this._onResume = null;
    this._encoder = new TextEncoder();
  }

  init({ onPause, onResume } = {}) {
    this._onPause = typeof onPause === 'function' ? onPause : null;
    this._onResume = typeof onResume === 'function' ? onResume : null;

    if (this.isPlayables && ytgame.system) {
      try {
        ytgame.system.onPause(() => {
          this.isPaused = true;
          if (this._onPause) this._onPause();
        });
        ytgame.system.onResume(() => {
          this.isPaused = false;
          if (this._onResume) this._onResume();
        });
      } catch (err) {
        console.warn('[SDK] onPause/onResume error:', err);
      }
    }
  }

  notifyFirstFrameReady() {
    if (this._firstFrameSent) return;
    this._firstFrameSent = true;
    if (this.isPlayables && ytgame.game?.firstFrameReady) {
      try { ytgame.game.firstFrameReady(); } catch (err) { console.warn('[SDK] firstFrameReady:', err); }
    }
  }

  notifyGameReady() {
    if (this._gameReadySent) return;
    this._gameReadySent = true;
    if (this.isPlayables && ytgame.game?.gameReady) {
      try { ytgame.game.gameReady(); } catch (err) { console.warn('[SDK] gameReady:', err); }
    }
  }

  async loadGameData(defaultData) {
    const clone = () => JSON.parse(JSON.stringify(defaultData));
    let raw = '';

    try {
      if (this.isPlayables && ytgame.game?.loadData) {
        raw = await ytgame.game.loadData();
      } else {
        raw = localStorage.getItem(LOCAL_STORAGE_KEY) || '';
      }
      this.isDataLoaded = true;
    } catch (err) {
      console.warn('[SDK] loadData failed, keeping isDataLoaded=false:', err);
      this.isDataLoaded = false;
      return clone();
    }

    if (!raw || typeof raw !== 'string' || raw.trim().length === 0) {
      return clone();
    }

    try {
      return this._mergeDefaults(clone(), JSON.parse(raw));
    } catch (_) {
      return clone();
    }
  }

  async saveGameData(dataObj) {
    if (!this.isDataLoaded) return false;
    let json = '';
    try { json = JSON.stringify(dataObj); } catch (_) { return false; }

    const bytes = this._encoder.encode(json).length;
    if (bytes >= MAX_SAVE_BYTES) {
      console.warn(`[SDK] Save vượt quá 3 MiB (${bytes} bytes)`);
      return false;
    }

    try {
      if (this.isPlayables && ytgame.game?.saveData) {
        await ytgame.game.saveData(json);
      } else {
        localStorage.setItem(LOCAL_STORAGE_KEY, json);
      }
      return true;
    } catch (err) {
      console.warn('[SDK] saveData error:', err);
      return false;
    }
  }

  async sendHighScore(highScore) {
    const intScore = Math.max(0, Math.floor(Number(highScore) || 0));
    if (!Number.isInteger(intScore)) return false;

    if (this.isPlayables && ytgame.engagement?.sendScore) {
      try {
        await ytgame.engagement.sendScore({ value: intScore });
        return true;
      } catch (err) {
        console.warn('[SDK] sendScore error:', err);
        return false;
      }
    }
    return true;
  }

  _mergeDefaults(base, inc) {
    if (!inc || typeof inc !== 'object') return base;
    if (typeof inc.highScore === 'number' && Number.isFinite(inc.highScore)) {
      base.highScore = Math.max(0, Math.floor(inc.highScore));
    }
    if (typeof inc.botWins === 'number' && Number.isFinite(inc.botWins)) {
      base.botWins = Math.max(0, Math.floor(inc.botWins));
    }
    if (typeof inc.seenGuide === 'boolean') {
      base.seenGuide = inc.seenGuide;
    }
    if (inc.settings && typeof inc.settings === 'object') {
      for (const k of ['master', 'bgm', 'sfx']) {
        if (typeof inc.settings[k] === 'number' && Number.isFinite(inc.settings[k])) {
          base.settings[k] = Math.min(1, Math.max(0, inc.settings[k]));
        }
      }
      if (typeof inc.settings.muted === 'boolean') base.settings.muted = inc.settings.muted;
    }
    if (inc.records && typeof inc.records === 'object') {
      for (const k of Object.keys(base.records)) {
        const r = inc.records[k];
        if (!r || typeof r !== 'object') continue;
        if (r.bestTimeMs === null || (typeof r.bestTimeMs === 'number' && r.bestTimeMs > 0)) base.records[k].bestTimeMs = r.bestTimeMs;
        if (typeof r.bestScore === 'number' && Number.isFinite(r.bestScore)) base.records[k].bestScore = Math.max(0, Math.floor(r.bestScore));
        if (typeof r.solves === 'number' && Number.isFinite(r.solves)) base.records[k].solves = Math.max(0, Math.floor(r.solves));
      }
    }
    return base;
  }
}

export const sdk = new PlayablesSDK();