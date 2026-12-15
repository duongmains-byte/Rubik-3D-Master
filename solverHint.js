import * as THREE from 'three';

function snapToCardinal(vec) {
  const ax = Math.abs(vec.x), ay = Math.abs(vec.y), az = Math.abs(vec.z);
  if (ax >= ay && ax >= az) return { axis: 'x', sign: vec.x >= 0 ? 1 : -1, vec: new THREE.Vector3(vec.x >= 0 ? 1 : -1, 0, 0) };
  if (ay >= ax && ay >= az) return { axis: 'y', sign: vec.y >= 0 ? 1 : -1, vec: new THREE.Vector3(0, vec.y >= 0 ? 1 : -1, 0) };
  return { axis: 'z', sign: vec.z >= 0 ? 1 : -1, vec: new THREE.Vector3(0, 0, vec.z >= 0 ? 1 : -1) };
}

export function getCameraBasisCardinal(camera) {
  const front = snapToCardinal(camera.position.clone().negate().normalize());
  const upRaw = camera.up.clone();
  upRaw[front.axis] = 0;
  if (upRaw.lengthSq() < 1e-4) upRaw.set(front.axis === 'y' ? 1 : 0, front.axis === 'y' ? 0 : 1, 0);
  const up = snapToCardinal(upRaw.normalize());
  const right = snapToCardinal(new THREE.Vector3().crossVectors(front.vec, up.vec));
  return { front, up, right };
}

export function describeMoveRelativeToCamera(move, size, camera) {
  const { axis, layer, dir } = move;
  const { front, up, right } = getCameraBasisCardinal(camera);
  const depth = (c) => (c.sign > 0 ? size - 1 - layer : layer);

  if (axis === up.axis) {
    const d = depth(up);
    const name = d === 0 ? 'tầng trên' : d === size - 1 ? 'tầng dưới' : `tầng ngang #${d + 1}`;
    return `Xoay ${name} sang ${dir === up.sign ? 'phải' : 'trái'}`;
  }
  if (axis === right.axis) {
    const d = depth(right);
    const name = d === 0 ? 'cột phải' : d === size - 1 ? 'cột trái' : `cột dọc #${d + 1}`;
    return `Xoay ${name} ${dir === -right.sign ? 'lên trên' : 'xuống dưới'}`;
  }
  const d = depth({ axis: front.axis, sign: -front.sign });
  const name = d === 0 ? 'mặt trước' : d === size - 1 ? 'mặt sau' : `lớp #${d + 1}`;
  return `Xoay ${name} ${dir === front.sign ? 'cùng chiều KĐH' : 'ngược chiều KĐH'}`;
}

export class SolverHintVisual {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.activeMove = null;
    this.hintText = '';
    this._time = 0;
    this._disposables = [];
    this._pulseMats = [];
  }

  showHint(rubikCube, move, camera) {
    this.clearHint();
    if (!move) return null;

    if (this.group.parent !== rubikCube.rootGroup) {
      if (this.group.parent) this.group.parent.remove(this.group);
      rubikCube.rootGroup.add(this.group);
    }

    this.activeMove = { ...move };
    this.hintText = describeMoveRelativeToCamera(move, rubikCube.size, camera);
    this.group.visible = true;
    this._time = 0;

    const N = rubikCube.size;
    const offset = move.layer - (N - 1) / 2;
    const span = N + 0.22;

    const sliceGeo = new THREE.BoxGeometry(1, 1, 1);
    const sliceMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.16, depthWrite: false });
    const edgesGeo = new THREE.EdgesGeometry(sliceGeo);
    const edgesMat = new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 });

    const holder = new THREE.Group();
    holder.add(new THREE.Mesh(sliceGeo, sliceMat), new THREE.LineSegments(edgesGeo, edgesMat));
    if (move.axis === 'x') { holder.position.set(offset, 0, 0); holder.scale.set(1.06, span, span); }
    else if (move.axis === 'y') { holder.position.set(0, offset, 0); holder.scale.set(span, 1.06, span); }
    else { holder.position.set(0, 0, offset); holder.scale.set(span, span, 1.06); }

    this.group.add(holder);
    this._disposables.push(sliceGeo, sliceMat, edgesGeo, edgesMat);
    this._pulseMats.push(sliceMat, edgesMat);

    const radius = N * 0.66 + 0.36;
    this._addCurvedArrow(move.axis, offset, move.dir, radius, 0);
    this._addCurvedArrow(move.axis, offset, move.dir, radius, Math.PI);
    return this.hintText;
  }

  _addCurvedArrow(axis, offset, dir, radius, phase) {
    const sweep = Math.PI * 0.58;
    const start = phase - (dir * sweep) * 0.5;
    const pts = [];
    for (let i = 0; i <= 20; i++) {
      const a = start + (i / 20) * sweep * dir;
      const c = Math.cos(a) * radius, s = Math.sin(a) * radius;
      if (axis === 'y') pts.push(new THREE.Vector3(s, offset, c));
      else if (axis === 'x') pts.push(new THREE.Vector3(offset, c, s));
      else pts.push(new THREE.Vector3(c, s, offset));
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.085, 10, false);
    const arrowMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.95 });
    const coneGeo = new THREE.ConeGeometry(0.22, 0.44, 14);
    const cone = new THREE.Mesh(coneGeo, arrowMat);
    cone.position.copy(curve.getPoint(1));
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangent(1).normalize());

    const haloGeo = new THREE.TubeGeometry(curve, 24, 0.135, 10, false);
    const haloMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.32, depthWrite: false });

    this.group.add(new THREE.Mesh(tubeGeo, arrowMat), cone, new THREE.Mesh(haloGeo, haloMat));
    this._disposables.push(tubeGeo, arrowMat, coneGeo, haloGeo, haloMat);
    this._pulseMats.push(arrowMat, haloMat);
  }

  matchesMove(m) {
    return Boolean(this.activeMove && m && this.activeMove.axis === m.axis && this.activeMove.layer === m.layer && this.activeMove.dir === m.dir);
  }

  update(dt) {
    if (!this.group.visible) return;
    this._time += dt;
    const s = Math.sin(this._time * 6.0);
    for (const m of this._pulseMats) {
      m.opacity = m.color.getHex() === 0x22d3ee ? 0.14 + 0.12 * s : 0.72 + 0.28 * s;
    }
  }

  clearHint() {
    this.group.visible = false;
    this.activeMove = null;
    this.hintText = '';
    while (this.group.children.length > 0) this.group.remove(this.group.children[0]);
    for (const d of this._disposables) d?.dispose?.();
    this._disposables = [];
    this._pulseMats = [];
  }
}