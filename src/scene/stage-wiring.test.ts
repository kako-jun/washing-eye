// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MIRROR_LAYER, VIEW_ONLY_LAYER } from './layers';

// createStage の配線（実際に使うカメラ）を確かめるため、WebGL を使う描画器だけ差し替える
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    outputColorSpace = '';
    setPixelRatio() {}
    setSize() {}
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});

describe('浴室の組み立て（createStage）', () => {
  it('組み立てたカメラは一人称のレイヤー設定になっている（湯気・しぶきを描き、鏡だけの頭は描かない）', async () => {
    // タイルのテクスチャ用のキャンバスは、描く操作だけ持つ代わりにする
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: () => {},
      strokeRect: () => {},
    } as any);
    const { createStage, EYE_POSITION } = await import('./stage');
    const { camera } = createStage(document.createElement('canvas'));
    expect(camera).toBeInstanceOf(THREE.PerspectiveCamera);
    expect(camera.layers.isEnabled(VIEW_ONLY_LAYER)).toBe(true);
    expect(camera.layers.isEnabled(MIRROR_LAYER)).toBe(false);
    expect(camera.position.equals(EYE_POSITION)).toBe(true);
  });
});

describe('浴室の追加物（側壁・後壁・天井・窓・棚・手桶）', () => {
  async function buildStage() {
    // 床テクスチャ生成を含め、fillRect／strokeRect だけの ctx でも組み立てられる
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: () => {},
      strokeRect: () => {},
    } as any);
    const { createStage } = await import('./stage');
    const stage = createStage(document.createElement('canvas'));
    stage.scene.updateMatrixWorld(true);
    return stage;
  }

  function worldPositions(stage: { scene: THREE.Scene }) {
    const meshes: { obj: THREE.Object3D; pos: THREE.Vector3 }[] = [];
    stage.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        meshes.push({ obj: o, pos: o.getWorldPosition(new THREE.Vector3()) });
      }
    });
    return meshes;
  }

  it('側壁・後壁・天井・窓・棚・手桶が scene に含まれ、背面は void でない', async () => {
    const stage = await buildStage();
    expect(stage.scene.background).not.toBeNull();
    const meshes = worldPositions(stage);
    const near = (x: number, y: number, z: number, tol = 0.05) =>
      meshes.some(
        ({ pos }) =>
          Math.abs(pos.x - x) < tol && Math.abs(pos.y - y) < tol && Math.abs(pos.z - z) < tol,
      );
    expect(near(-2.0, 1.2, 0.2)).toBe(true); // 左の側壁
    expect(near(2.3, 1.2, 0.2)).toBe(true); // 右の側壁
    expect(near(0, 1.2, 2.2)).toBe(true); // 後ろの壁
    expect(near(0, 2.4, 0)).toBe(true); // 天井
    expect(near(0.68, 0.52, -1.08)).toBe(true); // 鏡の脇の棚
    // 窓（左壁のガラスと枠のグループ）と手桶（円柱＋トーラスのグループ）がグループとしてある
    const groups = stage.scene.children.filter((o) => (o as THREE.Group).isGroup);
    const hasGroupAt = (x: number, y: number, z: number) =>
      groups.some((g) => g.position.equals(new THREE.Vector3(x, y, z)));
    expect(hasGroupAt(-1.98, 1.55, -0.5)).toBe(true); // 窓
    expect(hasGroupAt(-0.55, -0.365, -0.52)).toBe(true); // 手桶
    let hasTorus = false;
    stage.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.geometry as THREE.TorusGeometry).type === 'TorusGeometry') {
        hasTorus = true;
      }
    });
    expect(hasTorus).toBe(true); // 手桶の縁
  });

  it('追加物はすべてレイヤー 0 にあり、鏡の反射用カメラにも描かれる対象である', async () => {
    const stage = await buildStage();
    const { setupReflectionLayers } = await import('./layers');
    const reflection = new THREE.PerspectiveCamera();
    setupReflectionLayers(reflection);
    let count = 0;
    stage.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        count++;
        expect(o.layers.mask).toBe(1);
        expect(o.layers.test(reflection.layers)).toBe(true);
      }
    });
    expect(count).toBeGreaterThan(0);
  });

  it('手桶は壁だけが両面（DoubleSide）で、底・縁は単面（FrontSide）のままである', async () => {
    const stage = await buildStage();
    const bucket = stage.scene.children.find(
      (o) =>
        (o as THREE.Group).isGroup &&
        o.position.equals(new THREE.Vector3(-0.55, -0.365, -0.52)),
    );
    expect(bucket).toBeDefined();
    const byGeometryType = (type: string) =>
      bucket!.children.find(
        (c) => ((c as THREE.Mesh).geometry as THREE.BufferGeometry).type === type,
      ) as THREE.Mesh | undefined;
    const wall = byGeometryType('CylinderGeometry');
    const bottom = byGeometryType('CircleGeometry');
    const rim = byGeometryType('TorusGeometry');
    expect(wall).toBeDefined();
    expect(bottom).toBeDefined();
    expect(rim).toBeDefined();
    // 開いた円柱の壁は内側も見えるので両面。底・縁は単面のまま
    expect((wall!.material as THREE.Material).side).toBe(THREE.DoubleSide);
    expect((bottom!.material as THREE.Material).side).toBe(THREE.FrontSide);
    expect((rim!.material as THREE.Material).side).toBe(THREE.FrontSide);
    // 壁と底・縁でマテリアルが分かれている（共有すると side の設定が漏れる）
    expect(wall!.material).not.toBe(bottom!.material);
    expect(wall!.material).not.toBe(rim!.material);
  });

  it('床テクスチャ生成を含め、ctx のモックが fillRect／strokeRect のみでも createStage が例外なく完走する', async () => {
    await expect(buildStage()).resolves.toBeDefined();
  });
});
