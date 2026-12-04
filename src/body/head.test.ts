import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createMirrorHead } from './head';
import { MIRROR_LAYER } from '../scene/layers';
import { DEFAULT_BODY } from './params';

describe('鏡用頭の寸法', () => {
  it('頭のバウンディングボックスが新輪郭の寸法（x 半径≈0.088、y −0.105〜+0.12、z 半径≈0.091、中心 y=0.86）に一致する', () => {
    const head = createMirrorHead(DEFAULT_BODY, MIRROR_LAYER);
    head.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(head);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x / 2).toBeCloseTo(0.088, 3);
    expect(size.z / 2).toBeCloseTo(0.091, 3);
    expect(box.min.y).toBeCloseTo(0.86 - 0.105, 3);
    expect(box.max.y).toBeCloseTo(0.86 + 0.12, 3);
    const center = box.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 3);
    expect(center.z).toBeCloseTo(0, 3);
  });

  it('頭ジオメトリの全頂点・法線が有限値である', () => {
    const head = createMirrorHead(DEFAULT_BODY, MIRROR_LAYER);
    let meshes = 0;
    head.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes++;
      for (const name of ['position', 'normal'] as const) {
        const arr = mesh.geometry.getAttribute(name).array;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) throw new Error(`${name}[${i}] が有限値でない`);
        }
      }
    });
    expect(meshes).toBeGreaterThan(0);
  });
});
