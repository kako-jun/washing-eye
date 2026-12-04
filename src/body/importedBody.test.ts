import * as THREE from 'three';
// @ts-expect-error テスト専用にモデルファイルを直読みする（アプリ本体は fetch で読み込む）
import { readFileSync } from 'node:fs';
// @ts-expect-error 同上
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { dressImportedModel, poseSeatedBody } from './importedBody';
import { bodyJoints } from './createBody';
import { DEFAULT_BODY } from './params';

const GLB_PATH = fileURLToPath(new URL('../../public/models/superhero-male.glb', import.meta.url));

function loadModelScene(): Promise<THREE.Object3D> {
  const buf = readFileSync(GLB_PATH);
  const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return new GLTFLoader().parseAsync(data, '').then((gltf) => gltf.scene);
}

function bone(root: THREE.Object3D, name: string): THREE.Bone {
  let found: THREE.Bone | null = null;
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && o.name === name) found = o as THREE.Bone;
  });
  if (!found) throw new Error(`骨が見つからない: ${name}`);
  return found;
}

const pos = (root: THREE.Object3D, name: string) =>
  bone(root, name).getWorldPosition(new THREE.Vector3());

describe('持ち込みモデルのポーズ付け', () => {
  it('腰掛けた姿勢になり、関節が手続き体の関節の近くに来る', async () => {
    const model = await loadModelScene();
    const group = poseSeatedBody(model, DEFAULT_BODY);
    expect(group).not.toBeNull();
    group!.updateMatrixWorld(true);

    // 腰は手続き体の腰の位置（前後は胴の厚みの分だけ 7cm 後ろ）
    const pelvis = pos(group!, 'pelvis');
    expect(pelvis.x).toBeCloseTo(0, 1);
    expect(pelvis.y).toBeCloseTo(0.12, 1);
    expect(pelvis.z).toBeCloseTo(0.06, 1);

    const joints = bodyJoints(DEFAULT_BODY, -1);
    // 膝は腰の前方（-Z）、足首は膝の下
    const knee = pos(group!, 'calf_l');
    expect(knee.z).toBeLessThan(-0.3);
    expect(knee.distanceTo(joints.knee)).toBeLessThan(0.08);
    const ankle = pos(group!, 'foot_l');
    expect(ankle.y).toBeLessThan(knee.y - 0.3);
    expect(ankle.distanceTo(joints.ankle)).toBeLessThan(0.08);
    // 手首は膝の近く（膝の上に手を置く姿勢）
    const wrist = pos(group!, 'hand_l');
    expect(wrist.distanceTo(joints.wrist)).toBeLessThan(0.12);
    // 指先は前下を向く
    const fingerDir = pos(group!, 'middle_01_l').sub(wrist).normalize();
    expect(fingerDir.z).toBeLessThan(-0.5);
    expect(fingerDir.y).toBeLessThan(0);
  }, 30000);

  it('頭の骨は潰して見せない（一人称カメラの中にあるため）', async () => {
    const model = await loadModelScene();
    const group = poseSeatedBody(model, DEFAULT_BODY);
    expect(group).not.toBeNull();
    expect(bone(group!, 'Head').scale.x).toBeLessThan(0.01);
    // 潰れる位置は首の付け根の内側（目の位置 (0, 0.8, -0.03) から十分離れている）
    const headPos = pos(group!, 'Head');
    expect(headPos.distanceTo(new THREE.Vector3(0, 0.8, -0.03))).toBeGreaterThan(0.1);
    expect(headPos.y).toBeLessThan(0.7);
  }, 30000);

  it('骨が足りないモデルは null を返して諦める', () => {
    const empty = new THREE.Group();
    expect(poseSeatedBody(empty, DEFAULT_BODY)).toBeNull();
  });
});

describe('dressImportedModel', () => {
  it('肌マテリアルを着せ、目と眉を隠し、輪郭線を足す', async () => {
    const model = await loadModelScene();
    const dressed = dressImportedModel(model, DEFAULT_BODY);
    expect(dressed).not.toBeNull();

    let outlineCount = 0;
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      if (mesh.name === 'Eyes' || mesh.name === 'Eyebrows') expect(mesh.visible).toBe(false);
      if ((mesh.material as THREE.Material).side === THREE.BackSide) outlineCount++;
    });
    const mat = dressed!.body.material as THREE.MeshToonMaterial;
    expect(mat.color.equals(new THREE.Color(DEFAULT_BODY.skinColor))).toBe(true);
    expect(outlineCount).toBe(1);
    dressed!.dispose();
  }, 30000);

  it('体のメッシュが無いモデルは null を返す', () => {
    expect(dressImportedModel(new THREE.Group(), DEFAULT_BODY)).toBeNull();
  });
});
