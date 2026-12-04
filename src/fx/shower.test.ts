import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { Shower } from './shower';

/** 水筋（線分）の端点のうち、まだ水が出ている粒の位置 */
function streakPoints(shower: Shower): THREE.Vector3[] {
  const lines = shower.group.children[0] as THREE.LineSegments;
  const arr = lines.geometry.getAttribute('position').array as Float32Array;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < arr.length; i += 6) pts.push(new THREE.Vector3(arr[i], arr[i + 1], arr[i + 2]));
  return pts;
}

describe('シャワーの水', () => {
  it('ヘッドの位置と狙い点を外から変えると、水はその間を流れる（固定ヘッドから離れる）', () => {
    const shower = new Shower(new THREE.Vector3(5, 5, 5), 40);
    const head = new THREE.Vector3(0, 0.6, -0.3);
    const target = new THREE.Vector3(0, 0.4, -0.1);
    shower.setHead(head);
    shower.aim(target);
    shower.setOn(true);
    // 古い水滴が入れ替わるまで回す
    for (let i = 0; i < 240; i++) shower.update(1 / 60, null);
    const box = new THREE.Box3().setFromPoints([head, target]).expandByScalar(0.12);
    for (const p of streakPoints(shower)) expect(box.containsPoint(p)).toBe(true);
  });

  it('止めると水の出方（flowLevel）が 0 に向かって下がる', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 20);
    shower.aim(new THREE.Vector3(0, 0, 0));
    shower.setOn(true);
    for (let i = 0; i < 60; i++) shower.update(1 / 60, null);
    const on = shower.flowLevel;
    expect(on).toBeGreaterThan(0.9);
    shower.setOn(false);
    for (let i = 0; i < 120; i++) shower.update(1 / 60, null);
    expect(shower.flowLevel).toBeLessThan(0.01);
    expect(shower.group.visible).toBe(false);
  });

  it('止まっていた水を出し直すと、最初のフレームから今のヘッドと狙い点の間を流れる（前の位置の水滴が残らない）', () => {
    const shower = new Shower(new THREE.Vector3(0, 1.5, -1), 40);
    shower.aim(new THREE.Vector3(0, 0, 0));
    shower.setOn(true);
    for (let i = 0; i < 60; i++) shower.update(1 / 60, null);
    shower.setOn(false);
    for (let i = 0; i < 120; i++) shower.update(1 / 60, null);
    // 別の場所で出し直す
    const head = new THREE.Vector3(0.5, 0.6, 0.3);
    const target = new THREE.Vector3(0.5, 0.4, 0.4);
    shower.setHead(head);
    shower.aim(target);
    shower.setOn(true);
    for (let i = 0; i < 3; i++) shower.update(1 / 60, null);
    const box = new THREE.Box3().setFromPoints([head, target]).expandByScalar(0.12);
    for (const p of streakPoints(shower)) expect(box.containsPoint(p)).toBe(true);
  });

  it('出してすぐ止めたら（次の update より前）、出し直しの予約は残らない', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 10);
    shower.setOn(true);
    shower.setOn(false);
    expect((shower as any).respawnPending).toBe(false);
  });
});

describe('しぶきと波紋', () => {
  function splashPoints(shower: Shower): THREE.Points {
    const found = shower.group.children.find((o) => (o as THREE.Points).isPoints);
    if (!found) throw new Error('しぶきの Points が見つからない');
    return found as THREE.Points;
  }

  it('splash の粒数は 150 で、aSize／aAlpha 属性が粒数分そろっている', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 10);
    const geo = splashPoints(shower).geometry;
    expect(geo.getAttribute('position').count).toBe(150);
    expect(geo.getAttribute('aSize').count).toBe(150);
    expect(geo.getAttribute('aAlpha').count).toBe(150);
  });

  it('setViewportHeight で uScale = h / (2·tan(fov/2)) になる', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 10);
    shower.setViewportHeight(900, 70);
    const mat = splashPoints(shower).material as THREE.ShaderMaterial;
    const expected = 900 / (2 * Math.tan(THREE.MathUtils.degToRad(70) / 2));
    expect(mat.uniforms.uScale.value).toBeCloseTo(expected, 10);
  });

  it('霧化の境界: random=0.219 では霧、0.22／0.221 では水滴になる', () => {
    const cases: [number, boolean][] = [
      [0.219, true],
      [0.22, false],
      [0.221, false],
    ];
    for (const [roll, isMist] of cases) {
      const shower = new Shower(new THREE.Vector3(0, 1, 0), 10);
      const queue = [0, roll]; // 1 回目は発生の可否（flow=0 でも通る 0）、2 回目が霧化の判定
      const spy = vi
        .spyOn(Math, 'random')
        .mockImplementation(() => (queue.length > 0 ? queue.shift()! : 0.5));
      (shower as any).emitSplash(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0));
      spy.mockRestore();
      const any = shower as any;
      if (isMist) {
        expect(any.splashGrav[0]).toBeCloseTo(0.12, 6);
        expect(any.splashSize[0]).toBeGreaterThanOrEqual(0.05);
        expect(any.splashSize[0]).toBeLessThan(0.1);
        expect(any.splashBaseAlpha[0]).toBeCloseTo(0.13, 6);
      } else {
        expect(any.splashGrav[0]).toBe(1);
        expect(any.splashSize[0]).toBeGreaterThanOrEqual(0.008);
        expect(any.splashSize[0]).toBeLessThan(0.017);
        expect(any.splashBaseAlpha[0]).toBeCloseTo(0.85, 6);
      }
    }
  });

  const ringsOf = (shower: Shower) =>
    (shower as any).rings as { mesh: THREE.Mesh; age: number; life: number }[];

  it('波紋: flow>0.25 かつ法線ありで、リングが着水点＋法線方向に置かれて見えるようになる', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 20);
    const target = new THREE.Vector3(0, 0, 0);
    const normal = new THREE.Vector3(0, 1, 0);
    shower.aim(target);
    shower.setOn(true);
    for (let i = 0; i < 4; i++) shower.update(1 / 60, normal);
    const visible = ringsOf(shower).filter((r) => r.mesh.visible);
    expect(visible).toHaveLength(1);
    const ring = visible[0];
    expect(ring.mesh.position.distanceTo(target.clone().addScaledVector(normal, 0.006))).toBeLessThan(1e-9);
    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(ring.mesh.quaternion);
    expect(facing.distanceTo(normal)).toBeLessThan(1e-9);
  });

  it('波紋: flow=0.25 ちょうどでは 1 個も見えるようにならない', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 20);
    shower.aim(new THREE.Vector3(0, 0, 0));
    (shower as any).flow = 0.25;
    for (let i = 0; i < 5; i++) shower.update(0, new THREE.Vector3(0, 1, 0));
    expect(ringsOf(shower).every((r) => !r.mesh.visible)).toBe(true);
  });

  it('波紋: 法線が null では flow が上がっても 1 個も見えるようにならない', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 20);
    shower.aim(new THREE.Vector3(0, 0, 0));
    shower.setOn(true);
    for (let i = 0; i < 60; i++) shower.update(1 / 60, null);
    expect(shower.flowLevel).toBeGreaterThan(0.25);
    expect(ringsOf(shower).every((r) => !r.mesh.visible)).toBe(true);
  });

  it('波紋: age が寿命 0.55 に達すると visible=false になり、opacity は 0 に収束する', () => {
    const shower = new Shower(new THREE.Vector3(0, 1, 0), 20);
    shower.aim(new THREE.Vector3(0, 0, 0));
    const normal = new THREE.Vector3(0, 1, 0);
    shower.setOn(true);
    for (let i = 0; i < 4; i++) shower.update(1 / 60, normal);
    const ring = ringsOf(shower).find((r) => r.mesh.visible)!;
    expect(ring).toBeDefined();
    // 新しい波紋は出さず（法線なし）、既存のリングだけを年取らせる
    for (let i = 0; i < 90 && ring.mesh.visible; i++) shower.update(1 / 60, null);
    expect(ring.mesh.visible).toBe(false);
    expect((ring.mesh.material as THREE.MeshBasicMaterial).opacity).toBeCloseTo(0, 3);
  });
});
