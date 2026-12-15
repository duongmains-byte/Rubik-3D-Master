import * as THREE from 'three';

export const CUBE_COLORS = {
  U: { hex: '#f8fafc', normal: new THREE.Vector3(0, 1, 0) },
  D: { hex: '#facc15', normal: new THREE.Vector3(0, -1, 0) },
  F: { hex: '#16a34a', normal: new THREE.Vector3(0, 0, 1) },
  B: { hex: '#2563eb', normal: new THREE.Vector3(0, 0, -1) },
  R: { hex: '#dc2626', normal: new THREE.Vector3(1, 0, 0) },
  L: { hex: '#ea580c', normal: new THREE.Vector3(-1, 0, 0) },
};

export const AXIS_NAMES = ['x', 'y', 'z'];

const shared = { ready: false, bodyGeom: null, stickerGeom: null, bodyMat: null, stickerMats: {} };

function createStickerTex(hex) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 128, 128);

  const p = 7, r = 18, w = 114;
  ctx.beginPath();
  ctx.moveTo(p + r, p);
  ctx.lineTo(p + w - r, p); ctx.quadraticCurveTo(p + w, p, p + w, p + r);
  ctx.lineTo(p + w, p + w - r); ctx.quadraticCurveTo(p + w, p + w, p + w - r, p + w);
  ctx.lineTo(p + r, p + w); ctx.quadraticCurveTo(p, p + w, p, p + w - r);
  ctx.lineTo(p, p + r); ctx.quadraticCurveTo(p, p, p + r, p);
  ctx.closePath();
  ctx.fillStyle = hex;
  ctx.fill();

  const grad = ctx.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.fillStyle = grad;
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function ensureShared() {
  if (shared.ready) return;
  shared.ready = true;
  shared.bodyGeom = new THREE.BoxGeometry(0.95, 0.95, 0.95);
  shared.stickerGeom = new THREE.PlaneGeometry(0.86, 0.86);
  shared.bodyMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.1 });
  for (const [k, info] of Object.entries(CUBE_COLORS)) {
    shared.stickerMats[k] = new THREE.MeshStandardMaterial({
      map: createStickerTex(info.hex),
      roughness: 0.25,
      metalness: 0.05,
    });
  }
}

/**
 * Rút gọn lịch sử nước đi:
 * - Triệt tiêu 2 bước ngược chiều (kể cả các tầng giao hoán cùng trục liên tiếp)
 * - Gộp 3 bước cùng chiều thành 1 bước ngược lại
 */
export function simplifyMoveHistory(history) {
  const result = [];
  let i = 0;

  while (i < history.length) {
    const axis = history[i].axis;
    const turns = new Map();
    let j = i;
    while (j < history.length && history[j].axis === axis) {
      turns.set(history[j].layer, (turns.get(history[j].layer) || 0) + history[j].dir);
      j++;
    }

    const layers = Array.from(turns.keys()).sort((a, b) => a - b);
    for (const layer of layers) {
      const mod = ((turns.get(layer) % 4) + 4) % 4;
      if (mod === 1) result.push({ axis, layer, dir: 1 });
      else if (mod === 3) result.push({ axis, layer, dir: -1 });
      else if (mod === 2) {
        result.push({ axis, layer, dir: 1 });
        result.push({ axis, layer, dir: 1 });
      }
    }
    i = j;
  }

  if (result.length < history.length) {
    for (let k = 1; k < result.length; k++) {
      if (result[k].axis === result[k - 1].axis) {
        let p = k - 1;
        while (p >= 0 && result[p].axis === result[k].axis) {
          if (result[p].layer === result[k].layer) {
            return simplifyMoveHistory(result);
          }
          p--;
        }
      }
    }
  }
  return result;
}

export function generateScrambleMoves(size) {
  const total = { 3: 20, 4: 32, 5: 42, 6: 52, 7: 62 }[size] || 20;
  const moves = [];
  let prevAxis = null, prevLayer = -1;
  for (let i = 0; i < total; i++) {
    let axis = AXIS_NAMES[Math.floor(Math.random() * 3)];
    let layer = Math.floor(Math.random() * size);
    while (axis === prevAxis && layer === prevLayer) {
      axis = AXIS_NAMES[Math.floor(Math.random() * 3)];
      layer = Math.floor(Math.random() * size);
    }
    moves.push({ axis, layer, dir: Math.random() < 0.5 ? 1 : -1 });
    prevAxis = axis;
    prevLayer = layer;
  }
  return moves;
}

export class RubikCube {
  constructor(size = 3, { onMoveComplete = null, onWin = null } = {}) {
    ensureShared();
    this.size = Math.min(7, Math.max(3, size));
    this.onMoveComplete = onMoveComplete;
    this.onWin = onWin;

    this.rootGroup = new THREE.Group();
    this.cubeGroup = new THREE.Group();
    this.rootGroup.add(this.cubeGroup);
    this.rootGroup.scale.setScalar(3.15 / this.size);

    this.cubies = [];
    this.raycastTargets = [];
    this.moveQueue = [];
    this.activeAnim = null;
    this.solutionHistory = [];
    this.userMoveStack = [];
    this.userStepCount = 0;
    this.isSolvedState = true;

    this.kbHighlightGroup = null;
    this.kbHighlightEdges = null;
    this.kbHighlightVisible = false;
    this.kbPulse = 0;

    this._tmpVec = new THREE.Vector3();
    this._tmpMat = new THREE.Matrix4();
    this._bx = new THREE.Vector3();
    this._by = new THREE.Vector3();
    this._bz = new THREE.Vector3();

    this._buildCube();
    this._buildKeyboardHighlight();
  }

  _buildCube() {
    const N = this.size;
    const half = (N - 1) / 2;

    for (let ix = 0; ix < N; ix++) {
      for (let iy = 0; iy < N; iy++) {
        for (let iz = 0; iz < N; iz++) {
          // Tối ưu 6x6 & 7x7: chỉ tạo lớp vỏ ngoài
          if (ix !== 0 && ix !== N - 1 && iy !== 0 && iy !== N - 1 && iz !== 0 && iz !== N - 1) continue;

          const cubie = new THREE.Group();
          cubie.position.set(ix - half, iy - half, iz - half);
          cubie.userData.grid = { x: ix, y: iy, z: iz };
          cubie.userData.stickers = [];

          const body = new THREE.Mesh(shared.bodyGeom, shared.bodyMat);
          body.userData.cubie = cubie;
          cubie.add(body);
          this.raycastTargets.push(body);

          if (iy === N - 1) this._addSticker(cubie, 'U', 0, 0.48, 0, -Math.PI / 2, 0);
          if (iy === 0) this._addSticker(cubie, 'D', 0, -0.48, 0, Math.PI / 2, 0);
          if (iz === N - 1) this._addSticker(cubie, 'F', 0, 0, 0.48, 0, 0);
          if (iz === 0) this._addSticker(cubie, 'B', 0, 0, -0.48, 0, Math.PI);
          if (ix === N - 1) this._addSticker(cubie, 'R', 0.48, 0, 0, 0, Math.PI / 2);
          if (ix === 0) this._addSticker(cubie, 'L', -0.48, 0, 0, 0, -Math.PI / 2);

          this.cubeGroup.add(cubie);
          this.cubies.push(cubie);
        }
      }
    }
  }

  _addSticker(cubie, colorKey, x, y, z, rx, ry) {
    const s = new THREE.Mesh(shared.stickerGeom, shared.stickerMats[colorKey]);
    s.position.set(x, y, z);
    s.rotation.set(rx, ry, 0);
    s.userData.cubie = cubie;
    s.userData.colorKey = colorKey;
    s.userData.localNormal = CUBE_COLORS[colorKey].normal.clone();
    cubie.add(s);
    cubie.userData.stickers.push(s);
    this.raycastTargets.push(s);
  }

  _buildKeyboardHighlight() {
    this.kbHighlightGroup = new THREE.Group();
    this.kbHighlightGroup.visible = false;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const box = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14, depthWrite: false }));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.9 }));
    this.kbHighlightBox = box;
    this.kbHighlightEdges = edges;
    this.kbHighlightGroup.add(box, edges);
    this.rootGroup.add(this.kbHighlightGroup);
  }

  setKeyboardHighlight(axis, layer, visible) {
    this.kbHighlightVisible = visible;
    this.kbHighlightGroup.visible = visible;
    if (!visible) return;
    const half = (this.size - 1) / 2;
    const span = this.size + 0.14;
    const offset = layer - half;
    this.kbHighlightGroup.position.set(0, 0, 0);
    if (axis === 'x') { this.kbHighlightGroup.position.x = offset; this.kbHighlightGroup.scale.set(1.04, span, span); }
    else if (axis === 'y') { this.kbHighlightGroup.position.y = offset; this.kbHighlightGroup.scale.set(span, 1.04, span); }
    else { this.kbHighlightGroup.position.z = offset; this.kbHighlightGroup.scale.set(span, span, 1.04); }
  }

  resetToSolved() {
    this.cancelActiveAndQueue();
    for (const c of this.cubies) this.cubeGroup.remove(c);
    this.cubies = [];
    this.raycastTargets = [];
    this._buildCube();
    this.solutionHistory = [];
    this.userMoveStack = [];
    this.userStepCount = 0;
    this.isSolvedState = true;
  }

  cancelActiveAndQueue() {
    if (this.activeAnim) {
      const { pivot, cubies } = this.activeAnim;
      for (const c of cubies) this.cubeGroup.attach(c);
      this.cubeGroup.remove(pivot);
      this.activeAnim = null;
    }
    this.moveQueue = [];
  }

  applyScramble(moves) {
    this.resetToSolved();
    for (const m of moves) {
      this._applyInstantMove(m);
      this._recordHistoryMove(m);
    }
    if (this.checkSolved()) {
      const extra = { axis: 'y', layer: 0, dir: 1 };
      this._applyInstantMove(extra);
      this._recordHistoryMove(extra);
    }
    this.userMoveStack = [];
    this.userStepCount = 0;
    this.isSolvedState = false;
  }

  _applyInstantMove(move) {
    const pivot = new THREE.Group();
    this.cubeGroup.add(pivot);
    const group = this.cubies.filter((c) => c.userData.grid[move.axis] === move.layer);
    for (const c of group) pivot.attach(c);
    pivot.rotation[move.axis] = move.dir * (Math.PI / 2);
    pivot.updateMatrixWorld(true);
    for (const c of group) {
      this.cubeGroup.attach(c);
      this._snapCubieTransform(c);
    }
    this.cubeGroup.remove(pivot);
  }

  enqueueMove(move, { durationMs = 175, recordUser = true, isUndo = false } = {}) {
    if (this.moveQueue.length >= 3 && recordUser && !isUndo) return false;
    this.moveQueue.push({ move: { ...move }, durationMs, recordUser, isUndo });
    return true;
  }

  undoLastUserMove(durationMs = 150) {
    if (!this.canUndo()) return false;
    const last = this.userMoveStack.pop();
    return this.enqueueMove({ axis: last.axis, layer: last.layer, dir: -last.dir }, { durationMs, recordUser: false, isUndo: true });
  }

  canUndo() {
    return this.userMoveStack.length > 0 && !this.activeAnim && this.moveQueue.length === 0 && !this.isSolvedState;
  }

  isBusy() {
    return Boolean(this.activeAnim) || this.moveQueue.length > 0;
  }

  getNextSolutionMove() {
    if (this.solutionHistory.length === 0) return null;
    const last = this.solutionHistory[this.solutionHistory.length - 1];
    return { axis: last.axis, layer: last.layer, dir: -last.dir };
  }

  _recordHistoryMove(move) {
    this.solutionHistory.push({ ...move });
    this.solutionHistory = simplifyMoveHistory(this.solutionHistory);
  }

  update(dt) {
    if (this.kbHighlightVisible && this.kbHighlightEdges) {
      this.kbPulse += dt * 4.5;
      this.kbHighlightEdges.material.opacity = 0.55 + 0.35 * Math.sin(this.kbPulse);
    }
    if (!this.activeAnim && this.moveQueue.length > 0) this._startNextMove();
    if (!this.activeAnim) return false;

    this.activeAnim.elapsedMs += dt * 1000;
    const t = Math.min(1, this.activeAnim.elapsedMs / this.activeAnim.durationMs);
    const eased = 1 - Math.pow(1 - t, 3);
    this.activeAnim.pivot.rotation[this.activeAnim.axis] = this.activeAnim.targetAngle * eased;

    if (t >= 1) {
      this._finishActiveMove();
      return true;
    }
    return false;
  }

  _startNextMove() {
    const item = this.moveQueue.shift();
    const { axis, layer, dir } = item.move;
    const pivot = new THREE.Group();
    this.cubeGroup.add(pivot);
    const cubies = this.cubies.filter((c) => c.userData.grid[axis] === layer);
    for (const c of cubies) pivot.attach(c);
    this.activeAnim = { item, pivot, axis, targetAngle: dir * (Math.PI / 2), cubies, elapsedMs: 0, durationMs: Math.max(40, item.durationMs) };
  }

  _finishActiveMove() {
    const { item, pivot, axis, targetAngle, cubies } = this.activeAnim;
    pivot.rotation[axis] = targetAngle;
    pivot.updateMatrixWorld(true);
    for (const c of cubies) {
      this.cubeGroup.attach(c);
      this._snapCubieTransform(c);
    }
    this.cubeGroup.remove(pivot);
    this.activeAnim = null;

    const executed = item.move;
    this._recordHistoryMove(executed);
    if (item.recordUser) {
      this.userMoveStack.push(executed);
      this.userStepCount += 1;
    } else if (item.isUndo) {
      this.userStepCount += 1;
    }

    const solved = this.checkSolved();
    this.isSolvedState = solved;
    if (solved) this.solutionHistory = [];

    if (this.onMoveComplete) this.onMoveComplete(executed, item);
    if (solved && this.onWin) {
      this.moveQueue = [];
      this.onWin();
    }
  }

  _snapCubieTransform(cubie) {
    const N = this.size;
    const half = (N - 1) / 2;
    const gx = Math.min(N - 1, Math.max(0, Math.round(cubie.position.x + half)));
    const gy = Math.min(N - 1, Math.max(0, Math.round(cubie.position.y + half)));
    const gz = Math.min(N - 1, Math.max(0, Math.round(cubie.position.z + half)));
    cubie.position.set(gx - half, gy - half, gz - half);
    cubie.userData.grid = { x: gx, y: gy, z: gz };

    this._tmpMat.makeRotationFromQuaternion(cubie.quaternion);
    this._tmpMat.extractBasis(this._bx, this._by, this._bz);
    this._snapAxis(this._bx);
    this._snapAxis(this._by);
    this._bz.crossVectors(this._bx, this._by);
    this._snapAxis(this._bz);
    this._tmpMat.makeBasis(this._bx, this._by, this._bz);
    cubie.quaternion.setFromRotationMatrix(this._tmpMat).normalize();
  }

  _snapAxis(v) {
    const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
    if (ax >= ay && ax >= az) v.set(v.x >= 0 ? 1 : -1, 0, 0);
    else if (ay >= ax && ay >= az) v.set(0, v.y >= 0 ? 1 : -1, 0);
    else v.set(0, 0, v.z >= 0 ? 1 : -1);
  }

  checkSolved() {
    const N = this.size;
    const faces = [
      { axis: 'y', val: N - 1, dir: new THREE.Vector3(0, 1, 0) },
      { axis: 'y', val: 0, dir: new THREE.Vector3(0, -1, 0) },
      { axis: 'z', val: N - 1, dir: new THREE.Vector3(0, 0, 1) },
      { axis: 'z', val: 0, dir: new THREE.Vector3(0, 0, -1) },
      { axis: 'x', val: N - 1, dir: new THREE.Vector3(1, 0, 0) },
      { axis: 'x', val: 0, dir: new THREE.Vector3(-1, 0, 0) },
    ];
    for (const f of faces) {
      let color = null, count = 0;
      for (const c of this.cubies) {
        if (c.userData.grid[f.axis] !== f.val) continue;
        let found = null;
        for (const s of c.userData.stickers) {
          this._tmpVec.copy(s.userData.localNormal).applyQuaternion(c.quaternion);
          if (this._tmpVec.dot(f.dir) > 0.9) { found = s.userData.colorKey; break; }
        }
        if (!found) return false;
        if (color === null) color = found;
        else if (found !== color) return false;
        count++;
      }
      if (count !== N * N) return false;
    }
    return true;
  }

  dispose() {
    this.cancelActiveAndQueue();
    if (this.kbHighlightBox) { this.kbHighlightBox.geometry.dispose(); this.kbHighlightBox.material.dispose(); }
    if (this.kbHighlightEdges) { this.kbHighlightEdges.geometry.dispose(); this.kbHighlightEdges.material.dispose(); }
  }
}