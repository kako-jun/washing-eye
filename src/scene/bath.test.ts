import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BATH_CENTER, BATH_STEAM_EMITTER, BATH_WATER_Y, bathWaveHeight, createBath } from './bath';

describe('bathWaveHeight', () => {
  it('原点・時刻 0 では 0 で、任意の点で有限かつ |h| ≤ 0.013', () => {
    expect(bathWaveHeight(0, 0, 0)).toBe(0);
    for (let i = 0; i < 200; i++) {
      const x = Math.sin(i * 12.9898) * 3;
      const z = Math.cos(i * 78.233) * 3;
      const t = i * 0.37;
      const h = bathWaveHeight(x, z, t);
      expect(Number.isFinite(h)).toBe(true);
      expect(Math.abs(h)).toBeLessThanOrEqual(0.013 + 1e-12);
    }
  });
});

describe('createBath', () => {
  function waterMesh(group: THREE.Group): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
    let found: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
    group.traverse((o) => {
      const mesh = o as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
      if (mesh.isMesh && mesh.material.isShaderMaterial) found = mesh;
    });
    if (!found) throw new Error('湯面メッシュが見つからない');
    return found;
  }

  it('湯面メッシュが浴槽中心・湯面の高さに 1 つだけ入り、update で uTime が単調増加する', () => {
    const bath = createBath();
    const waters: THREE.Object3D[] = [];
    bath.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (
        mesh.isMesh &&
        (mesh.material as THREE.ShaderMaterial).isShaderMaterial &&
        mesh.position.equals(new THREE.Vector3(BATH_CENTER.x, BATH_WATER_Y, BATH_CENTER.z))
      ) {
        waters.push(mesh);
      }
    });
    expect(waters).toHaveLength(1);
    const water = waterMesh(bath.group);
    const uTime = () => water.material.uniforms.uTime.value as number;
    expect(uTime()).toBe(0);
    bath.update(0.5);
    expect(uTime()).toBeCloseTo(0.5, 10);
    bath.update(0.25);
    expect(uTime()).toBeCloseTo(0.75, 10);
  });

  it('湯面の泡は 110 個の InstancedMesh で、長時間 update 後も全インスタンス行列が有限値', () => {
    const bath = createBath();
    let foam: THREE.InstancedMesh | null = null;
    bath.group.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) foam = o as THREE.InstancedMesh;
    });
    expect(foam).not.toBeNull();
    expect(foam!.count).toBe(110);
    for (let i = 0; i < 40; i++) bath.update(0.5); // 20 秒分
    const arr = foam!.instanceMatrix.array;
    for (let i = 0; i < arr.length; i++) {
      if (!Number.isFinite(arr[i])) throw new Error(`instanceMatrix[${i}] が有限値でない`);
    }
  });

  it('湯面の泡の y は bathWaveHeight(x, −z, t) と連動する', () => {
    // 乱数を固定し、生まれた直後（スケール 0 で行列から大きさを復元できない）泡を避ける
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const bath = createBath();
    spy.mockRestore();
    let foam: THREE.InstancedMesh | null = null;
    bath.group.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) foam = o as THREE.InstancedMesh;
    });
    const t = 0.3;
    bath.update(t);
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    for (let i = 0; i < foam!.count; i++) {
      foam!.getMatrixAt(i, m);
      m.decompose(pos, quat, scale);
      const localX = pos.x - BATH_CENTER.x;
      const localZ = pos.z - BATH_CENTER.z;
      const expected =
        BATH_WATER_Y + bathWaveHeight(localX, -localZ, t) * 0.8 + scale.x * 0.35;
      expect(Math.abs(pos.y - expected)).toBeLessThan(0.004);
    }
  });
});

describe('BATH_STEAM_EMITTER', () => {
  it('share=0.45、中心は浴槽中心、半径は湯面内寸の 0.42 倍、y は湯面 +0.04', () => {
    expect(BATH_STEAM_EMITTER.share).toBe(0.45);
    expect(BATH_STEAM_EMITTER.x).toBe(BATH_CENTER.x);
    expect(BATH_STEAM_EMITTER.z).toBe(BATH_CENTER.z);
    expect(BATH_STEAM_EMITTER.radiusX).toBeCloseTo(0.6 * 0.42, 10);
    expect(BATH_STEAM_EMITTER.radiusZ).toBeCloseTo(1.08 * 0.42, 10);
    expect(BATH_STEAM_EMITTER.y).toBeCloseTo(BATH_WATER_Y + 0.04, 10);
  });
});
