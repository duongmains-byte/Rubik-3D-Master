import * as THREE from 'three';
import { getCameraBasisCardinal } from './solverHint.js';

export class InputController {
  constructor(canvas, { onUserAction = null, onKeyboardSelectionChange = null } = {}) {
    this.canvas = canvas;
    this.onUserAction = onUserAction;
    this.onKeyboardSelectionChange = onKeyboardSelectionChange;

    this.viewports = [];
    this.locked = false;
    this.activePointers = new Map();
    this.raycaster = new THREE.Raycaster();
    this.kbStates = [
      { layerDepth: 0, activeRole: 'row', showHighlight: false },
      { layerDepth: 0, activeRole: 'row', showHighlight: false },
    ];

    this._plane = new THREE.Plane();
    this._hitPt = new THREE.Vector3();
    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._camR = new THREE.Vector3();
    this._camF = new THREE.Vector3();

    this.canvas.addEventListener('pointerdown', (e) => this._onDown(e));
    window.addEventListener('pointermove', (e) => this._onMove(e));
    window.addEventListener('pointerup', (e) => this._onUp(e));
    window.addEventListener('pointercancel', (e) => this._onUp(e));
    this.canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this._onKeyDown(e));
  }

  setViewports(viewports, { defaultShowKbHighlight = false } = {}) {
    this.viewports = viewports;
    this.activePointers.clear();
    for (let i = 0; i < 2; i++) {
      const vp = this.viewports[i];
      const maxL = vp?.rubik ? vp.rubik.size - 1 : 2;
      this.kbStates[i].layerDepth = Math.min(this.kbStates[i].layerDepth, maxL);
      this.kbStates[i].showHighlight = Boolean(defaultShowKbHighlight && vp?.canRotateCube);
      if (vp?.rubik) this._syncHighlight(i);
    }
  }

  resetKeyboardSelection(idx = null) {
    for (const i of idx === null ? [0, 1] : [idx]) {
      this.kbStates[i].layerDepth = 0;
      this.kbStates[i].activeRole = 'row';
      this._syncHighlight(i);
    }
  }

  setLocked(locked) {
    this.locked = locked;
    if (locked) this.activePointers.clear();
  }

  refreshAllHighlights() {
    for (let i = 0; i < this.viewports.length; i++) this._syncHighlight(i);
  }

  _findViewport(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    for (let i = 0; i < this.viewports.length; i++) {
      const vp = this.viewports[i], r = vp.domRect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return { vp, index: i, ndcX: ((x - r.x) / r.w) * 2 - 1, ndcY: -(((y - r.y) / r.h) * 2 - 1) };
      }
    }
    return null;
  }

  _getNdc(vp, clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const r = vp.domRect;
    return {
      ndcX: (((clientX - rect.left) - r.x) / r.w) * 2 - 1,
      ndcY: -((((clientY - rect.top) - r.y) / r.h) * 2 - 1),
    };
  }

  _onDown(e) {
    if (this.locked) return;
    this.onUserAction?.();
    const hit = this._findViewport(e.clientX, e.clientY);
    if (!hit || !hit.vp.rubik) return;

    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}

    let dragMode = 'orbit', faceNormal = null, hitPoint = null, hitGrid = null;
    if (hit.vp.canRotateCube && !hit.vp.rubik.isSolvedState) {
      this.raycaster.setFromCamera(new THREE.Vector2(hit.ndcX, hit.ndcY), hit.vp.camera);
      const hits = this.raycaster.intersectObjects(hit.vp.rubik.raycastTargets, false);
      if (hits.length > 0 && hits[0].face && hits[0].object.userData.cubie) {
        dragMode = 'cube';
        hitPoint = hits[0].point.clone();
        const nw = hits[0].face.normal.clone().transformDirection(hits[0].object.matrixWorld).normalize();
        faceNormal = this._snapVec(nw);
        hitGrid = { ...hits[0].object.userData.cubie.userData.grid };
      }
    }

    this.activePointers.set(e.pointerId, {
      vpIndex: hit.index, dragMode, startX: e.clientX, startY: e.clientY,
      lastX: e.clientX, lastY: e.clientY, faceNormal, hitPoint, hitGrid, triggered: false,
    });
  }

  _onMove(e) {
    if (this.locked) return;
    const st = this.activePointers.get(e.pointerId);
    if (!st) return;
    const vp = this.viewports[st.vpIndex];
    if (!vp?.rubik) return;

    if (st.dragMode === 'cube') {
      if (st.triggered || Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 10) return;
      const { ndcX, ndcY } = this._getNdc(vp, e.clientX, e.clientY);
      this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), vp.camera);
      this._plane.setFromNormalAndCoplanarPoint(st.faceNormal, st.hitPoint);
      if (!this.raycaster.ray.intersectPlane(this._plane, this._hitPt)) return;

      const drag = this._vA.subVectors(this._hitPt, st.hitPoint);
      drag.addScaledVector(st.faceNormal, -drag.dot(st.faceNormal));
      if (drag.lengthSq() < 0.002) return;

      const rot = this._vB.crossVectors(st.faceNormal, this._snapVec(drag));
      const move = this._vecToMove(rot, st.hitGrid);
      if (move) {
        vp.rubik.enqueueMove(move, { durationMs: 170, recordUser: true });
        st.triggered = true;
      }
      return;
    }

    const dx = e.clientX - st.lastX, dy = e.clientY - st.lastY;
    st.lastX = e.clientX; st.lastY = e.clientY;
    this._orbit(vp, dx, dy);
  }

  _onUp(e) {
    this.activePointers.delete(e.pointerId);
    try { if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  }

  _onWheel(e) {
    if (this.locked) return;
    const hit = this._findViewport(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    const cam = hit.vp.camera;
    cam.position.setLength(THREE.MathUtils.clamp(cam.position.length() + e.deltaY * 0.005, 5.0, 12.5));
  }

  _orbit(vp, dx, dy) {
    const cam = vp.camera, s = 0.0072 * (vp.isFlipped180 ? -1 : 1);
    this._camF.copy(cam.position).negate().normalize();
    this._camR.crossVectors(this._camF, cam.up).normalize();
    this._quat.setFromAxisAngle(cam.up, -dx * s);
    cam.position.applyQuaternion(this._quat);
    this._quat.setFromAxisAngle(this._camR, -dy * s);
    cam.position.applyQuaternion(this._quat);
    cam.up.applyQuaternion(this._quat).normalize();
    cam.lookAt(0, 0, 0);
  }

  _onKeyDown(e) {
    if (this.locked || e.repeat) return;
    this.onUserAction?.();
    const code = e.code;

    const vp1 = this.viewports[0];
    if (vp1?.canRotateCube && vp1.rubik && !vp1.rubik.isSolvedState) {
      if (this._runKey(0, vp1, code, {
        up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
        ccw: 'KeyQ', cw: 'KeyE', nextLayer: 'Tab', cycleRole: 'ShiftLeft', digits: true,
      })) { e.preventDefault(); return; }
    }

    // Solo / PvB hỗ trợ mũi tên xoay camera P1
    if (vp1 && !(this.viewports[1]?.canRotateCube)) {
      if (code === 'ArrowLeft') { this._orbit(vp1, -28, 0); e.preventDefault(); return; }
      if (code === 'ArrowRight') { this._orbit(vp1, 28, 0); e.preventDefault(); return; }
      if (code === 'ArrowUp') { this._orbit(vp1, 0, -28); e.preventDefault(); return; }
      if (code === 'ArrowDown') { this._orbit(vp1, 0, 28); e.preventDefault(); return; }
    }

    const vp2 = this.viewports[1];
    if (vp2?.canRotateCube && vp2.rubik && !vp2.rubik.isSolvedState) {
      if (this._runKey(1, vp2, code, {
        up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL',
        ccw: 'KeyU', cw: 'KeyO', nextLayer: 'Enter', cycleRole: 'ShiftRight',
        prevAlt: 'KeyN', nextAlt: 'KeyM', digits: false,
      })) { e.preventDefault(); }
    }
  }

  _runKey(idx, vp, code, map) {
    const N = vp.rubik.size, kb = this.kbStates[idx];
    const basis = getCameraBasisCardinal(vp.camera);

    if (map.digits && code.startsWith('Digit')) {
      const n = parseInt(code.slice(5), 10);
      if (n >= 1 && n <= N) {
        kb.layerDepth = n - 1; kb.showHighlight = true; this._syncHighlight(idx);
        return true;
      }
    }
    if (code === map.nextLayer || (map.nextAlt && code === map.nextAlt)) {
      kb.layerDepth = (kb.layerDepth + 1) % N; kb.showHighlight = true; this._syncHighlight(idx);
      return true;
    }
    if (map.prevAlt && code === map.prevAlt) {
      kb.layerDepth = (kb.layerDepth - 1 + N) % N; kb.showHighlight = true; this._syncHighlight(idx);
      return true;
    }
    if (code === map.cycleRole) {
      const roles = ['row', 'col', 'face'];
      kb.activeRole = roles[(roles.indexOf(kb.activeRole) + 1) % 3];
      kb.showHighlight = true; this._syncHighlight(idx);
      return true;
    }

    const toLayer = (c) => (c.sign > 0 ? N - 1 - kb.layerDepth : kb.layerDepth);
    let move = null;
    if (code === map.left || code === map.right) {
      kb.activeRole = 'row';
      move = { axis: basis.up.axis, layer: toLayer(basis.up), dir: code === map.right ? basis.up.sign : -basis.up.sign };
    } else if (code === map.up || code === map.down) {
      kb.activeRole = 'col';
      move = { axis: basis.right.axis, layer: toLayer(basis.right), dir: code === map.up ? -basis.right.sign : basis.right.sign };
    } else if (code === map.cw || code === map.ccw) {
      kb.activeRole = 'face';
      move = { axis: basis.front.axis, layer: toLayer({ axis: basis.front.axis, sign: -basis.front.sign }), dir: code === map.cw ? basis.front.sign : -basis.front.sign };
    }
    if (!move) return false;

    kb.showHighlight = true;
    this._syncHighlight(idx);
    vp.rubik.enqueueMove(move, { durationMs: 165, recordUser: true });
    return true;
  }

  _syncHighlight(idx) {
    const vp = this.viewports[idx], kb = this.kbStates[idx];
    if (!vp?.rubik) return;
    const N = vp.rubik.size;
    if (!kb.showHighlight || !vp.canRotateCube) {
      vp.rubik.setKeyboardHighlight('y', 0, false);
      this.onKeyboardSelectionChange?.(idx, kb.layerDepth + 1, N, kb.activeRole);
      return;
    }
    const basis = getCameraBasisCardinal(vp.camera);
    const dir = kb.activeRole === 'col' ? basis.right : kb.activeRole === 'face' ? { axis: basis.front.axis, sign: -basis.front.sign } : basis.up;
    const layer = dir.sign > 0 ? N - 1 - kb.layerDepth : kb.layerDepth;
    vp.rubik.setKeyboardHighlight(dir.axis, layer, true);
    this.onKeyboardSelectionChange?.(idx, kb.layerDepth + 1, N, kb.activeRole);
  }

  _snapVec(v) {
    const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z);
    if (ax >= ay && ax >= az) return new THREE.Vector3(v.x >= 0 ? 1 : -1, 0, 0);
    if (ay >= ax && ay >= az) return new THREE.Vector3(0, v.y >= 0 ? 1 : -1, 0);
    return new THREE.Vector3(0, 0, v.z >= 0 ? 1 : -1);
  }

  _vecToMove(rot, grid) {
    if (rot.lengthSq() < 0.5) return null;
    if (Math.abs(rot.x) > 0.5) return { axis: 'x', layer: grid.x, dir: rot.x > 0 ? 1 : -1 };
    if (Math.abs(rot.y) > 0.5) return { axis: 'y', layer: grid.y, dir: rot.y > 0 ? 1 : -1 };
    return { axis: 'z', layer: grid.z, dir: rot.z > 0 ? 1 : -1 };
  }
}