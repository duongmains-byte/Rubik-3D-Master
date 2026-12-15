import * as THREE from 'three';
import { sdk } from './sdk.js';
import { audio } from './audio.js';
import { RubikCube, generateScrambleMoves } from './rubik.js';
import { SolverHintVisual } from './solverHint.js';
import { BotPlayer, BOT_DIFFICULTY } from './botPlayer.js';
import { InputController } from './input.js';

const DEFAULT_SAVE_DATA = {
  highScore: 0,
  botWins: 0,
  seenGuide: false,
  settings: { master: 0.8, bgm: 0.45, sfx: 0.85, muted: false },
  records: {
    3: { bestTimeMs: null, bestScore: 0, solves: 0 },
    4: { bestTimeMs: null, bestScore: 0, solves: 0 },
    5: { bestTimeMs: null, bestScore: 0, solves: 0 },
    6: { bestTimeMs: null, bestScore: 0, solves: 0 },
    7: { bestTimeMs: null, bestScore: 0, solves: 0 },
  },
};

const PAR_TIME_SEC = { 3: 60, 4: 150, 5: 300, 6: 500, 7: 750 };

function calculateIntegerScore(size, elapsedMs, mode, botDiff) {
  const sec = Math.max(1, elapsedMs / 1000);
  const par = PAR_TIME_SEC[size] || 60;
  const base = size * size * 100;
  const speed = Math.max(0, Math.round((par * 2 - sec) * size * 10));
  const pace = Math.round((par / Math.max(2, sec)) * size * 50);
  const bot = mode === 'PVB' ? (botDiff === 'hard' ? 1200 : botDiff === 'medium' ? 700 : 350) : 0;
  return Math.max(100, Math.floor(base + speed + pace + bot));
}

function formatTime(ms) {
  const sec = Math.max(0, ms) / 1000;
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}.${Math.floor((sec * 10) % 10)}`;
}

class RubikGameApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.saveData = JSON.parse(JSON.stringify(DEFAULT_SAVE_DATA));
    this.gameState = 'LOADING';
    this.currentMode = 'SOLO';
    this.selectedSize = 3;
    this.selectedBotDiff = 'medium';
    this.pendingMode = 'SOLO';
    this.flipP2 = false;

    this.elapsedMs = 0;
    this.isPaused = false;
    this.rafId = null;
    this.lastTime = 0;

    this.renderer = null;
    this.scenes = [];
    this.cameras = [];
    this.rearCameras = [];
    this.viewports = [];
    this.cube1 = null;
    this.cube2 = null;
    this.botPlayer = null;
    this.hintVisual = new SolverHintVisual();
    this.hintActive = false;
    this.cheatsheetVisible = false;

    this.input = new InputController(this.canvas, {
      onUserAction: () => audio.unlock(),
      onKeyboardSelectionChange: (idx, layer, total, role) => this._updateKeyLabel(idx, layer, total, role),
      onShortcutAction: (action) => this._handleShortcut(action),
    });

    this._cacheDom();
    this._bindEvents();
    this._initWebGL();
  }

  _cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      loading: $('loading-screen'), loadingStatus: $('loading-status'), menu: $('main-menu'),
      menuHigh: $('menu-high-score'), menuBotWins: $('menu-bot-wins'),
      guideModal: $('guide-modal'),
      setupModal: $('setup-modal'), setupTitle: $('setup-title'),
      botDiffSec: $('bot-difficulty-section'), setupNote: $('setup-controls-note'),
      settingsModal: $('settings-modal'), btnMute: $('btn-toggle-mute'),
      slMaster: $('slider-master'), slBgm: $('slider-bgm'), slSfx: $('slider-sfx'),
      valMaster: $('val-master'), valBgm: $('val-bgm'), valSfx: $('val-sfx'),
      lbModal: $('leaderboard-modal'), lbHigh: $('lb-high-score'), lbWins: $('lb-bot-wins'), lbBody: $('leaderboard-tbody'),
      hud: $('game-hud'), divider: $('split-divider'), modeLabel: $('hud-mode-label'), timer: $('hud-timer'),
      btnHint: $('btn-hint'), hintBanner: $('hint-banner'), hintText: $('hint-banner-text'),
      pip1: $('pip-frame-1'), pip2: $('pip-frame-2'),
      p1Panel: $('player1-panel'), p1Name: $('p1-name'), p1Steps: $('p1-steps'), p1Key: $('p1-key-info'),
      p2Panel: $('player2-panel'), p2Name: $('p2-name'), p2Steps: $('p2-steps'), p2Key: $('p2-key-info'),
      btnUndo: $('btn-undo'), btnScramble: $('btn-scramble'), btnResetCam: $('btn-reset-cam'),
      btnKeys: $('btn-toggle-keys'), keySheet: $('keyboard-cheatsheet'), keyBody: $('cheatsheet-body'),
      btnFlipP2: $('btn-flip-p2'),
      resModal: $('result-modal'), resBadge: $('result-badge'), resTitle: $('result-title'), resSub: $('result-subtitle'),
      resRec: $('result-record-tag'), resTime: $('res-time'), resSteps: $('res-steps'), resScoreBox: $('res-score-box'), resScore: $('res-score'),
      pauseOverlay: $('pause-overlay'),
    };
  }

  _initWebGL() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setScissorTest(true);
    this.renderer.autoClear = false;

    for (let i = 0; i < 2; i++) {
      const scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xffffff, 0.4));
      scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.05));
      const dFront = new THREE.DirectionalLight(0xffffff, 1.25); dFront.position.set(6, 9, 8);
      const dBack = new THREE.DirectionalLight(0xf8fafc, 1.15); dBack.position.set(-7, -6, -8);
      scene.add(dFront, dBack);

      const mainCam = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      const rearCam = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
      scene.add(mainCam, rearCam);
      this.scenes.push(scene);
      this.cameras.push(mainCam);
      this.rearCameras.push(rearCam);
    }

    this.cube1 = new RubikCube(3);
    this.scenes[0].add(this.cube1.rootGroup);
    this._resetCamera(0, false);
    this._updateLayoutAndResize();
    window.addEventListener('resize', () => this._updateLayoutAndResize());
  }

  async bootstrap() {
    try {
      sdk.init({ onPause: () => this._onPause(), onResume: () => this._onResume() });

      this._render();
      sdk.notifyFirstFrameReady();

      this.saveData = await sdk.loadGameData(DEFAULT_SAVE_DATA);
      audio.applySettings(this.saveData.settings);
      this._syncSettingsUI();
      this._refreshMenuSummary();

      this.dom.loading.classList.add('hidden');
      this.dom.menu.classList.remove('hidden');

      // Mở bảng hướng dẫn ngay lần đầu tiên vào game
      if (!this.saveData.seenGuide) {
        this.dom.guideModal.classList.remove('hidden');
      }

      this.gameState = 'MENU';
      this._updateLayoutAndResize();
      this._startLoop();

      requestAnimationFrame(() => sdk.notifyGameReady());
    } catch (err) {
      if (this.dom.loadingStatus) {
        this.dom.loadingStatus.style.color = '#fca5a5';
        this.dom.loadingStatus.textContent = `Lỗi khởi chạy: ${err?.message || err}`;
      }
      console.error(err);
    }
  }

  _onPause() {
    this.isPaused = true;
    this.input.setLocked(true);
    this.botPlayer?.setPaused(true);
    audio.suspend();
    this.dom.pauseOverlay.classList.remove('hidden');
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null; }
  }

  _onResume() {
    this.isPaused = false;
    this.dom.pauseOverlay.classList.add('hidden');
    audio.resume();
    this.input.setLocked(false);
    this.botPlayer?.setPaused(false);
    if (this.rafId === null) this._startLoop();
  }

  _startLoop() {
    if (this.isPaused) return;
    this.lastTime = performance.now();
    const tick = (now) => {
      if (this.isPaused) { this.rafId = null; return; }
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this._update(dt);
      this._render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _update(dt) {
    audio.update(dt, this.gameState === 'PLAYING' || this.gameState === 'MENU');

    if (this.gameState === 'MENU' && this.cube1) {
      this.cube1.rootGroup.rotation.y += dt * 0.42;
      this.cube1.rootGroup.rotation.x = Math.sin(performance.now() * 0.0007) * 0.22;
      return;
    }

    if (this.gameState === 'PLAYING') {
      this.elapsedMs += dt * 1000;
      this.dom.timer.textContent = formatTime(this.elapsedMs);
      this.cube1?.update(dt);
      this.cube2?.update(dt);
      this.botPlayer?.update(dt);
      if (this.hintActive) this.hintVisual.update(dt);
    }
  }

  _syncRearCamera(index) {
    const mainCam = this.cameras[index];
    const rearCam = this.rearCameras[index];
    if (!mainCam || !rearCam) return;
    rearCam.position.copy(mainCam.position).negate();
    rearCam.up.copy(mainCam.up);
    rearCam.lookAt(0, 0, 0);
  }

  _render() {
    this.renderer.setScissorTest(false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, true, false);
    this.renderer.setScissorTest(true);

    for (const vp of this.viewports) {
      const r = vp.glRect;
      if (r.w <= 0 || r.h <= 0) continue;

      if (vp.isPip) {
        this._syncRearCamera(vp.id);
        this.renderer.setClearColor(0x0b1222, 1);
      } else {
        this.renderer.setClearColor(0x000000, 0);
      }

      this.renderer.setViewport(r.x, r.y, r.w, r.h);
      this.renderer.setScissor(r.x, r.y, r.w, r.h);
      this.renderer.clear(true, true, false);
      this.renderer.render(vp.scene, vp.camera);
    }
  }

  _bindEvents() {
    const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);

    on('btn-mode-pvb', () => { audio.unlock(); audio.playClick(); this._openSetup('PVB'); });
    on('btn-mode-pvp', () => { audio.unlock(); audio.playClick(); this._openSetup('PVP'); });
    on('btn-mode-solo', () => { audio.unlock(); audio.playClick(); this._openSetup('SOLO'); });
    on('btn-open-guide', () => { audio.unlock(); audio.playClick(); this.dom.guideModal.classList.remove('hidden'); });
    on('btn-open-settings', () => { audio.unlock(); audio.playClick(); this._syncSettingsUI(); this.dom.settingsModal.classList.remove('hidden'); });
    on('btn-open-leaderboard', () => { audio.unlock(); audio.playClick(); this._renderLeaderboard(); this.dom.lbModal.classList.remove('hidden'); });

    const closeGuide = () => {
      audio.unlock();
      audio.playClick();
      this.dom.guideModal.classList.add('hidden');
      if (!this.saveData.seenGuide) {
        this.saveData.seenGuide = true;
        sdk.saveGameData(this.saveData);
      }
    };
    on('btn-close-guide', closeGuide);
    on('btn-guide-ok', closeGuide);

    on('btn-close-setup', () => { audio.playClick(); this.dom.setupModal.classList.add('hidden'); });

    document.querySelectorAll('#size-selector .choice-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        document.querySelectorAll('#size-selector .choice-chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedSize = parseInt(btn.dataset.size, 10);
      });
    });

    document.querySelectorAll('#difficulty-selector .choice-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.playClick();
        document.querySelectorAll('#difficulty-selector .choice-chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedBotDiff = btn.dataset.diff;
      });
    });

    on('btn-start-match', () => {
      audio.unlock(); audio.playStart();
      this.dom.setupModal.classList.add('hidden');
      this.dom.menu.classList.add('hidden');
      this.startMatch(this.pendingMode, this.selectedSize, this.selectedBotDiff);
    });

    const closeSettings = () => { audio.playClick(); this.dom.settingsModal.classList.add('hidden'); sdk.saveGameData(this.saveData); };
    on('btn-close-settings', closeSettings);
    on('btn-save-close-settings', closeSettings);
    on('btn-close-leaderboard', () => { audio.playClick(); this.dom.lbModal.classList.add('hidden'); });

    this.dom.btnMute.addEventListener('click', () => {
      audio.unlock();
      this.saveData.settings.muted = !this.saveData.settings.muted;
      audio.applySettings(this.saveData.settings);
      this._syncSettingsUI();
      if (!this.saveData.settings.muted) audio.playClick();
      sdk.saveGameData(this.saveData);
    });

    const bindSlider = (el, key) => {
      el.addEventListener('input', () => {
        audio.unlock();
        this.saveData.settings[key] = parseInt(el.value, 10) / 100;
        audio.applySettings(this.saveData.settings);
        this._syncSettingsUI();
      });
      el.addEventListener('change', () => sdk.saveGameData(this.saveData));
    };
    bindSlider(this.dom.slMaster, 'master');
    bindSlider(this.dom.slBgm, 'bgm');
    bindSlider(this.dom.slSfx, 'sfx');

    on('btn-back-menu', () => { audio.playClick(); this.returnToMainMenu(); });
    on('btn-hint', () => { audio.unlock(); this._toggleHint(); });
    on('btn-dismiss-hint', () => { audio.playClick(); this._clearHint(); });

    on('btn-undo', () => this._triggerUndo());

    on('btn-scramble', () => {
      audio.unlock(); audio.playStart();
      this.startMatch(this.currentMode, this.selectedSize, this.selectedBotDiff);
    });

    on('btn-reset-cam', () => {
      audio.playClick();
      this._resetAllCameras();
    });

    on('btn-swap-pip-1', () => { audio.playClick(); this._swapMainAndRear(0); });
    on('btn-swap-pip-2', () => { audio.playClick(); this._swapMainAndRear(1); });

    on('btn-toggle-keys', () => {
      audio.playClick();
      this.cheatsheetVisible = !this.cheatsheetVisible;
      this.dom.keySheet.classList.toggle('hidden', !this.cheatsheetVisible);
      this.dom.btnKeys.classList.toggle('active', this.cheatsheetVisible);
    });
    on('btn-close-keys', () => {
      audio.playClick();
      this.cheatsheetVisible = false;
      this.dom.keySheet.classList.add('hidden');
      this.dom.btnKeys.classList.remove('active');
    });

    on('btn-flip-p2', () => {
      audio.playClick();
      this.flipP2 = !this.flipP2;
      this._applyP2Flip();
    });

    on('btn-play-again', () => {
      audio.playStart();
      this.dom.resModal.classList.add('hidden');
      this.startMatch(this.currentMode, this.selectedSize, this.selectedBotDiff);
    });

    on('btn-result-menu', () => {
      audio.playClick();
      this.dom.resModal.classList.add('hidden');
      this.returnToMainMenu();
    });
  }

  _handleShortcut(action) {
    if (this.gameState !== 'PLAYING') return;
    if (action === 'undo') this._triggerUndo();
    else if (action === 'hint') this._toggleHint();
    else if (action === 'swap1') { audio.playClick(); this._swapMainAndRear(0); }
  }

  _triggerUndo() {
    audio.unlock();
    if (this.gameState !== 'PLAYING' || this.currentMode !== 'SOLO' || !this.cube1) return;
    if (this.cube1.undoLastUserMove()) {
      audio.playClick();
      if (this.hintActive) this._showNextHint();
    }
  }

  _swapMainAndRear(index) {
    const cam = this.cameras[index];
    if (!cam) return;
    cam.position.negate();
    cam.lookAt(0, 0, 0);
    this.input.refreshAllHighlights();
  }

  _openSetup(mode) {
    this.pendingMode = mode;
    this.dom.botDiffSec.classList.toggle('hidden', mode !== 'PVB');
    if (mode === 'PVB') {
      this.dom.setupTitle.textContent = 'Đấu với Bot';
      this.dom.setupNote.innerHTML =
        'Có sẵn <b>Gương Mặt Sau</b> góc trên để xem đủ 6 mặt.<br>' +
        'Phím nhanh: <b>Q/E</b> (Trước), <b>B/N</b> (Sau), <b>T/G</b> (Trên), <b>C/V</b> (Dưới), <b>Z/X</b> (Trái), <b>R/F</b> (Phải), <b>M</b> (Giữa), <b>WASD + 1-7/Tab</b>.';
    } else if (mode === 'PVP') {
      this.dom.setupTitle.textContent = 'Người chơi với Người chơi (PvP)';
      this.dom.setupNote.innerHTML =
        '<b>PC:</b> P1 dùng <b>WASD / QE / ZX / CV / Tab</b> • P2 dùng <b>IJKL / UO / [/] / ,/. / Enter / N-M</b>.<br>' +
        '<b>Mobile:</b> Hỗ trợ chạm đa điểm cả 2 khối + gương mặt sau &amp; lật 180°.';
    } else {
      this.dom.setupTitle.textContent = 'Tự luyện tập';
      this.dom.setupNote.innerHTML =
        'Vuốt trực tiếp trên <b>Khối chính</b> hoặc <b>Gương mặt sau</b> để xoay.<br>' +
        'Bàn phím: <b>Q/E, B/N, T/G, C/V, Z/X, R/F, M</b> &amp; <b>WASD + 1-7/Tab</b>.';
    }
    this.dom.setupModal.classList.remove('hidden');
  }

  _disposeMatchObjects() {
    this._clearHint();
    this.botPlayer?.stop();
    this.botPlayer = null;
    if (this.cube1) { this.scenes[0].remove(this.cube1.rootGroup); this.cube1.dispose(); this.cube1 = null; }
    if (this.cube2) { this.scenes[1].remove(this.cube2.rootGroup); this.cube2.dispose(); this.cube2 = null; }
  }

  startMatch(mode, size, botDiff) {
    this._disposeMatchObjects();
    this.currentMode = mode;
    this.selectedSize = size;
    this.selectedBotDiff = botDiff;
    this.elapsedMs = 0;
    this.gameState = 'PLAYING';
    this.flipP2 = mode === 'PVP' && window.innerHeight > window.innerWidth;

    const scramble = generateScrambleMoves(size);

    this.cube1 = new RubikCube(size, {
      onMoveComplete: (executed) => {
        audio.playRotate(1.0);
        this.dom.p1Steps.textContent = `${this.cube1.userStepCount} bước`;
        this.dom.btnUndo.disabled = !this.cube1.canUndo();
        if (this.hintActive) {
          if (this.hintVisual.matchesMove(executed)) this._clearHint();
          else this._showNextHint();
        }
      },
      onWin: () => this._handleWin(1),
    });
    this.scenes[0].add(this.cube1.rootGroup);
    this.cube1.applyScramble(scramble);

    if (mode === 'PVB' || mode === 'PVP') {
      this.cube2 = new RubikCube(size, {
        onMoveComplete: () => {
          audio.playRotate(mode === 'PVB' ? 0.84 : 1.08);
          const steps = mode === 'PVB' ? (this.botPlayer?.stepCount || 0) : this.cube2.userStepCount;
          this.dom.p2Steps.textContent = `${steps} bước`;
        },
        onWin: () => this._handleWin(2),
      });
      this.scenes[1].add(this.cube2.rootGroup);
      this.cube2.applyScramble(scramble);

      if (mode === 'PVB') {
        this.botPlayer = new BotPlayer(this.cube2, botDiff, (steps) => {
          this.dom.p2Steps.textContent = `${steps} bước`;
        });
        this.botPlayer.start();
      }
    }

    this.dom.hud.classList.remove('hidden');
    this.dom.resModal.classList.add('hidden');
    this.dom.timer.textContent = '00:00.0';
    this.dom.p1Steps.textContent = '0 bước';
    this.dom.p2Steps.textContent = '0 bước';

    const modeName = mode === 'PVB' ? `Đấu Bot (${BOT_DIFFICULTY[botDiff].label})` : mode === 'PVP' ? 'PvP 2 Người' : 'Tự luyện';
    this.dom.modeLabel.textContent = `${modeName} • ${size}×${size}`;

    this.dom.btnHint.classList.toggle('hidden', mode === 'PVP');
    this.dom.btnUndo.classList.toggle('hidden', mode !== 'SOLO');
    this.dom.btnUndo.disabled = true;
    this.dom.btnFlipP2.classList.toggle('hidden', mode !== 'PVP');
    this.dom.p2Panel.classList.toggle('hidden', mode === 'SOLO');
    this.dom.divider.classList.toggle('hidden', mode === 'SOLO');

    this.dom.p1Name.textContent = mode === 'PVP' ? 'NGƯỜI CHƠI 1' : 'BẠN';
    this.dom.p2Name.textContent = mode === 'PVB' ? `BOT (${BOT_DIFFICULTY[botDiff].label})` : 'NGƯỜI CHƠI 2';
    if (mode === 'PVB') this.dom.p2Key.textContent = 'Bot tự động giải...';

    this._renderCheatsheet(mode);
    this._resetAllCameras();
    this._updateLayoutAndResize();
    this.input.resetKeyboardSelection();
    this.input.setLocked(this.isPaused);
  }

  _renderCheatsheet(mode) {
    if (mode === 'PVP') {
      this.dom.keyBody.innerHTML = `
        <div><span class="key-chip">P1</span> W/S, A/D, Q/E (Tầng chọn)</div>
        <div><span class="key-chip">P1</span> Z/X (Trái) • C/V (Dưới) • Tab/1-7</div>
        <div><span class="key-chip">P2</span> I/K, J/L, U/O (Tầng chọn)</div>
        <div><span class="key-chip">P2</span> [/] (Trái) • ,/. (Dưới) • Enter/N-M</div>
      `;
    } else {
      this.dom.keyBody.innerHTML = `
        <div><span class="key-chip">Q/E</span> Mặt Trước (F)</div>
        <div><span class="key-chip">B/N</span> Mặt Sau (B)</div>
        <div><span class="key-chip">T/G</span> Tầng Trên (U)</div>
        <div><span class="key-chip">C/V</span> Tầng Dưới (D)</div>
        <div><span class="key-chip">Z/X</span> Cột Trái (L)</div>
        <div><span class="key-chip">R/F</span> Cột Phải (R)</div>
        <div><span class="key-chip">M</span> Giữa (Shift+M ngược)</div>
        <div><span class="key-chip">I/K J/L U/O</span> Các tầng giữa</div>
        <div><span class="key-chip">WASD</span> Tầng chọn (<span class="key-chip">1-7/Tab</span>)</div>
        <div><span class="key-chip">←↑↓→</span> Xoay Cam • <span class="key-chip">\`</span> Đảo mặt</div>
      `;
    }
  }

  returnToMainMenu() {
    this._disposeMatchObjects();
    this.gameState = 'MENU';
    this.cheatsheetVisible = false;
    this.dom.keySheet.classList.add('hidden');
    this.dom.btnKeys.classList.remove('active');
    this.dom.hud.classList.add('hidden');
    this.dom.resModal.classList.add('hidden');
    this.dom.menu.classList.remove('hidden');

    this.cube1 = new RubikCube(3);
    this.scenes[0].add(this.cube1.rootGroup);
    this._resetCamera(0, false);
    this._updateLayoutAndResize();
    this._refreshMenuSummary();
  }

  async _handleWin(winnerIndex) {
    if (this.gameState !== 'PLAYING') return;
    this.gameState = 'FINISHED';
    this._clearHint();
    this.botPlayer?.stop();
    this.input.setLocked(true);

    const timeText = formatTime(this.elapsedMs);
    this.dom.resTime.textContent = timeText;
    this.dom.resRec.classList.add('hidden');
    this.dom.resBadge.classList.remove('lose');

    if (this.currentMode === 'PVP') {
      audio.playWin();
      this.dom.resBadge.textContent = 'KẾT THÚC PVP';
      this.dom.resTitle.textContent = winnerIndex === 1 ? 'Người chơi 1 thắng!' : 'Người chơi 2 thắng!';
      this.dom.resSub.textContent = `Hoàn thành khối ${this.selectedSize}×${this.selectedSize} trong ${timeText}`;
      this.dom.resSteps.textContent = `${winnerIndex === 1 ? this.cube1.userStepCount : this.cube2.userStepCount}`;
      this.dom.resScoreBox.classList.add('hidden');
      this.dom.resModal.classList.remove('hidden');
      return;
    }

    if (this.currentMode === 'PVB' && winnerIndex === 2) {
      audio.playLose();
      this.dom.resBadge.textContent = 'THẤT BẠI';
      this.dom.resBadge.classList.add('lose');
      this.dom.resTitle.textContent = 'Bot đã giải xong trước!';
      this.dom.resSub.textContent = `Cố gắng ở lượt sau trên khối ${this.selectedSize}×${this.selectedSize}`;
      this.dom.resSteps.textContent = `${this.cube1.userStepCount}`;
      this.dom.resScoreBox.classList.remove('hidden');
      this.dom.resScore.textContent = '0';
      this.dom.resModal.classList.remove('hidden');
      return;
    }

    audio.playWin();
    const score = calculateIntegerScore(this.selectedSize, this.elapsedMs, this.currentMode, this.selectedBotDiff);
    const rec = this.saveData.records[String(this.selectedSize)];
    let isNewRecord = false;

    rec.solves += 1;
    if (rec.bestTimeMs === null || this.elapsedMs < rec.bestTimeMs) {
      rec.bestTimeMs = Math.round(this.elapsedMs);
      isNewRecord = true;
    }
    if (score > rec.bestScore) rec.bestScore = score;
    if (this.currentMode === 'PVB') this.saveData.botWins += 1;

    let beatGlobalHigh = false;
    if (score > this.saveData.highScore) {
      this.saveData.highScore = Math.floor(score);
      beatGlobalHigh = true;
      isNewRecord = true;
    }

    await sdk.saveGameData(this.saveData);
    if (beatGlobalHigh) await sdk.sendHighScore(this.saveData.highScore);

    this.dom.resBadge.textContent = 'CHIẾN THẮNG!';
    this.dom.resTitle.textContent = this.currentMode === 'PVB' ? 'Bạn đã đánh bại Bot!' : 'Giải Rubik thành công!';
    this.dom.resSub.textContent = `Kích thước ${this.selectedSize}×${this.selectedSize} • Tốc độ ấn tượng`;
    this.dom.resSteps.textContent = `${this.cube1.userStepCount}`;
    this.dom.resScoreBox.classList.remove('hidden');
    this.dom.resScore.textContent = score.toLocaleString('vi-VN');
    if (isNewRecord) this.dom.resRec.classList.remove('hidden');
    this.dom.resModal.classList.remove('hidden');
  }

  _toggleHint() {
    if (this.gameState !== 'PLAYING' || this.currentMode === 'PVP' || !this.cube1) return;
    if (this.hintActive) {
      audio.playClick();
      this._clearHint();
    } else {
      audio.playHint();
      this._showNextHint();
    }
  }

  _showNextHint() {
    const move = this.cube1?.getNextSolutionMove();
    if (!move) { this._clearHint(); return; }
    const text = this.hintVisual.showHint(this.cube1, move, this.cameras[0]);
    this.hintActive = true;
    this.dom.btnHint.classList.add('active');
    this.dom.hintText.textContent = text;
    this.dom.hintBanner.classList.remove('hidden');
  }

  _clearHint() {
    this.hintActive = false;
    this.hintVisual.clearHint();
    this.dom.btnHint.classList.remove('active');
    this.dom.hintBanner.classList.add('hidden');
  }

  _resetCamera(index, flip180) {
    const cam = this.cameras[index];
    const mainVp = this.viewports.find((v) => !v.isPip && v.id === index);
    const aspect = mainVp ? mainVp.domRect.w / Math.max(1, mainVp.domRect.h) : window.innerWidth / Math.max(1, window.innerHeight);
    const dist = aspect < 1 ? 7.1 / Math.max(0.56, aspect) : 7.1;

    cam.position.set(0.68, 0.54, 1.0).normalize().multiplyScalar(dist);
    cam.up.set(0, flip180 ? -1 : 1, 0);
    cam.lookAt(0, 0, 0);
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    this._syncRearCamera(index);
  }

  _resetAllCameras() {
    this._resetCamera(0, false);
    if (this.currentMode === 'PVB' || this.currentMode === 'PVP') {
      this._resetCamera(1, this.currentMode === 'PVP' && this.flipP2);
    }
    this.input.refreshAllHighlights();
  }

  _applyP2Flip() {
    if (this.currentMode !== 'PVP') return;
    const cam = this.cameras[1];
    cam.up.negate();
    cam.lookAt(0, 0, 0);
    this._syncRearCamera(1);
    for (const vp of this.viewports) {
      if (vp.id === 1) vp.isFlipped180 = this.flipP2;
    }
    this.dom.p2Panel.classList.toggle('flipped-180', this.flipP2);
    this.dom.pip2.classList.toggle('flipped-180', this.flipP2);
    this.dom.btnFlipP2.textContent = this.flipP2 ? '🔄 Đã lật 180° P2' : '🔄 Lật 180° P2';
    this.input.refreshAllHighlights();
  }

  _positionPipElement(el, domRect) {
    el.style.left = `${domRect.x}px`;
    el.style.top = `${domRect.y}px`;
    el.style.width = `${domRect.w}px`;
    el.style.height = `${domRect.h}px`;
  }

  _updateLayoutAndResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);

    const isPlaying = this.gameState === 'PLAYING';
    const isSplit = isPlaying && (this.currentMode === 'PVB' || this.currentMode === 'PVP');
    const isLandscape = w >= h;

    document.body.classList.remove('layout-single', 'layout-split-h', 'layout-split-v');

    const mainViewports = [];
    const pipViewports = [];

    if (!isSplit) {
      document.body.classList.add('layout-single');
      mainViewports.push({
        id: 0, isPip: false, scene: this.scenes[0], camera: this.cameras[0], rubik: this.cube1,
        canRotateCube: isPlaying, isFlipped180: false,
        domRect: { x: 0, y: 0, w, h }, glRect: { x: 0, y: 0, w, h },
      });

      if (isPlaying) {
        const pipSize = Math.round(Math.min(148, Math.max(94, Math.min(w, h) * 0.22)));
        const domRect = { x: 12, y: 60, w: pipSize, h: pipSize };
        const glRect = { x: domRect.x, y: h - (domRect.y + domRect.h), w: pipSize, h: pipSize };
        pipViewports.push({
          id: 0, isPip: true, scene: this.scenes[0], camera: this.rearCameras[0], orbitCamera: this.cameras[0],
          rubik: this.cube1, canRotateCube: true, isFlipped180: false, domRect, glRect,
        });
        this.dom.pip1.classList.remove('hidden');
        this._positionPipElement(this.dom.pip1, domRect);
      } else {
        this.dom.pip1.classList.add('hidden');
      }
      this.dom.pip2.classList.add('hidden');
    } else if (isLandscape) {
      document.body.classList.add('layout-split-h');
      const hw = Math.floor(w / 2);
      mainViewports.push(
        {
          id: 0, isPip: false, scene: this.scenes[0], camera: this.cameras[0], rubik: this.cube1,
          canRotateCube: true, isFlipped180: false,
          domRect: { x: 0, y: 0, w: hw, h }, glRect: { x: 0, y: 0, w: hw, h },
        },
        {
          id: 1, isPip: false, scene: this.scenes[1], camera: this.cameras[1], rubik: this.cube2,
          canRotateCube: this.currentMode === 'PVP', isFlipped180: this.currentMode === 'PVP' && this.flipP2,
          domRect: { x: hw, y: 0, w: w - hw, h }, glRect: { x: hw, y: 0, w: w - hw, h },
        }
      );

      const pipSize = Math.round(Math.min(134, Math.max(86, Math.min(hw, h) * 0.23)));
      const p1Dom = { x: hw - pipSize - 10, y: 58, w: pipSize, h: pipSize };
      const p2Dom = { x: w - pipSize - 10, y: 58, w: pipSize, h: pipSize };

      pipViewports.push(
        {
          id: 0, isPip: true, scene: this.scenes[0], camera: this.rearCameras[0], orbitCamera: this.cameras[0],
          rubik: this.cube1, canRotateCube: true, isFlipped180: false,
          domRect: p1Dom, glRect: { x: p1Dom.x, y: h - (p1Dom.y + p1Dom.h), w: pipSize, h: pipSize },
        },
        {
          id: 1, isPip: true, scene: this.scenes[1], camera: this.rearCameras[1], orbitCamera: this.cameras[1],
          rubik: this.cube2, canRotateCube: this.currentMode === 'PVP', isFlipped180: this.currentMode === 'PVP' && this.flipP2,
          domRect: p2Dom, glRect: { x: p2Dom.x, y: h - (p2Dom.y + p2Dom.h), w: pipSize, h: pipSize },
        }
      );

      this.dom.pip1.classList.remove('hidden');
      this.dom.pip2.classList.remove('hidden');
      this._positionPipElement(this.dom.pip1, p1Dom);
      this._positionPipElement(this.dom.pip2, p2Dom);
    } else {
      document.body.classList.add('layout-split-v');
      const hh = Math.floor(h / 2);
      mainViewports.push(
        {
          id: 0, isPip: false, scene: this.scenes[0], camera: this.cameras[0], rubik: this.cube1,
          canRotateCube: true, isFlipped180: false,
          domRect: { x: 0, y: hh, w, h: h - hh }, glRect: { x: 0, y: 0, w, h: h - hh },
        },
        {
          id: 1, isPip: false, scene: this.scenes[1], camera: this.cameras[1], rubik: this.cube2,
          canRotateCube: this.currentMode === 'PVP', isFlipped180: this.currentMode === 'PVP' && this.flipP2,
          domRect: { x: 0, y: 0, w, h: hh }, glRect: { x: 0, y: h - hh, w, h: hh },
        }
      );

      const pipSize = Math.round(Math.min(108, Math.max(76, Math.min(w, hh) * 0.24)));
      const p2Dom = { x: w - pipSize - 10, y: 54, w: pipSize, h: pipSize };
      const p1Dom = { x: w - pipSize - 10, y: hh + 8, w: pipSize, h: pipSize };

      pipViewports.push(
        {
          id: 0, isPip: true, scene: this.scenes[0], camera: this.rearCameras[0], orbitCamera: this.cameras[0],
          rubik: this.cube1, canRotateCube: true, isFlipped180: false,
          domRect: p1Dom, glRect: { x: p1Dom.x, y: h - (p1Dom.y + p1Dom.h), w: pipSize, h: pipSize },
        },
        {
          id: 1, isPip: true, scene: this.scenes[1], camera: this.rearCameras[1], orbitCamera: this.cameras[1],
          rubik: this.cube2, canRotateCube: this.currentMode === 'PVP', isFlipped180: this.currentMode === 'PVP' && this.flipP2,
          domRect: p2Dom, glRect: { x: p2Dom.x, y: h - (p2Dom.y + p2Dom.h), w: pipSize, h: pipSize },
        }
      );

      this.dom.pip1.classList.remove('hidden');
      this.dom.pip2.classList.remove('hidden');
      this._positionPipElement(this.dom.pip1, p1Dom);
      this._positionPipElement(this.dom.pip2, p2Dom);
    }

    this.viewports = [...mainViewports, ...pipViewports];

    for (const vp of this.viewports) {
      vp.camera.aspect = vp.domRect.w / Math.max(1, vp.domRect.h);
      vp.camera.updateProjectionMatrix();
      if (vp.isPip) {
        vp.camera.fov = 44;
        vp.camera.updateProjectionMatrix();
      }
    }

    const p2Flipped = this.currentMode === 'PVP' && this.flipP2;
    this.dom.p2Panel.classList.toggle('flipped-180', p2Flipped);
    this.dom.pip2.classList.toggle('flipped-180', p2Flipped);
    this.dom.btnFlipP2.textContent = this.flipP2 ? '🔄 Đã lật 180° P2' : '🔄 Lật 180° P2';

    const showKb = isPlaying && this.currentMode === 'PVP' && isLandscape;
    this.input.setViewports(this.viewports, {
      defaultShowKbHighlight: showKb,
      isPvpMode: this.currentMode === 'PVP',
    });
  }

  _updateKeyLabel(idx, layer, total, role) {
    const roleLabel = role === 'col' ? 'Cột' : role === 'face' ? 'Mặt' : 'Hàng';
    if (idx === 0) {
      this.dom.p1Key.textContent = `WASD / QE • ${roleLabel} ${layer}/${total}`;
    } else if (idx === 1 && this.currentMode === 'PVP') {
      this.dom.p2Key.textContent = `IJKL / UO • ${roleLabel} ${layer}/${total}`;
    }
  }

  _syncSettingsUI() {
    const s = this.saveData.settings;
    this.dom.slMaster.value = Math.round(s.master * 100);
    this.dom.slBgm.value = Math.round(s.bgm * 100);
    this.dom.slSfx.value = Math.round(s.sfx * 100);
    this.dom.valMaster.textContent = `${this.dom.slMaster.value}%`;
    this.dom.valBgm.textContent = `${this.dom.slBgm.value}%`;
    this.dom.valSfx.textContent = `${this.dom.slSfx.value}%`;
    this.dom.btnMute.textContent = s.muted ? 'Đang tắt tiếng' : 'Đang bật';
    this.dom.btnMute.classList.toggle('muted', s.muted);
  }

  _refreshMenuSummary() {
    this.dom.menuHigh.textContent = this.saveData.highScore.toLocaleString('vi-VN');
    this.dom.menuBotWins.textContent = String(this.saveData.botWins);
  }

  _renderLeaderboard() {
    this.dom.lbHigh.textContent = this.saveData.highScore.toLocaleString('vi-VN');
    this.dom.lbWins.textContent = String(this.saveData.botWins);
    this.dom.lbBody.innerHTML = '';

    for (const size of [3, 4, 5, 6, 7]) {
      const rec = this.saveData.records[String(size)];
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${size}×${size}</strong></td>
        <td>${rec.bestTimeMs ? formatTime(rec.bestTimeMs) : '--:--.-'}</td>
        <td>${rec.bestScore > 0 ? rec.bestScore.toLocaleString('vi-VN') : '0'}</td>
        <td>${rec.solves}</td>
      `;
      this.dom.lbBody.appendChild(tr);
    }
  }
}

const app = new RubikGameApp();
app.bootstrap();