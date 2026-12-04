import * as THREE from 'three';
// @ts-expect-error テスト専用にモデルファイルを直読みする（アプリ本体は fetch で読み込む）
import { readFileSync } from 'node:fs';
// @ts-expect-error 同上
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  aimBoneAt,
  createImportedBody,
  dressImportedModel,
  poseSeatedBody,
  rotateBoneAroundWorldAxis,
} from './importedBody';
import { bodyJoints, createBody } from './createBody';
import { DEFAULT_BODY, type BodyParams } from './params';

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

describe('持ち込みモデルのポーズ付け（右側と異常系）', () => {
  it('右側の膝・足首・手首も joints（side=+1）の近くに来る', async () => {
    const model = await loadModelScene();
    const group = poseSeatedBody(model, DEFAULT_BODY);
    expect(group).not.toBeNull();
    group!.updateMatrixWorld(true);
    const joints = bodyJoints(DEFAULT_BODY, 1);
    expect(pos(group!, 'calf_r').distanceTo(joints.knee)).toBeLessThan(0.08);
    expect(pos(group!, 'foot_r').distanceTo(joints.ankle)).toBeLessThan(0.08);
    expect(pos(group!, 'hand_r').distanceTo(joints.wrist)).toBeLessThan(0.12);
  }, 30000);

  const REQUIRED_BONES = [
    'pelvis', 'spine_01', 'Head',
    'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r',
    'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'middle_01_l', 'middle_01_r',
  ];
  for (const name of REQUIRED_BONES) {
    it(`必須骨 ${name} が欠けたら null を返す`, async () => {
      const model = await loadModelScene();
      const target = bone(model, name);
      target.parent?.remove(target);
      expect(poseSeatedBody(model, DEFAULT_BODY)).toBeNull();
    }, 30000);
  }

  it('neck_01 だけ欠けたモデルでは、例外でなく null が返る', async () => {
    const model = await loadModelScene();
    const neck = bone(model, 'neck_01');
    const parent = neck.parent!;
    // neck_01 の子（Head など）を親へ付け替え、必須骨は全て残したまま neck_01 だけを取り除く
    while (neck.children.length > 0) parent.add(neck.children[0]);
    parent.remove(neck);
    expect(poseSeatedBody(model, DEFAULT_BODY)).toBeNull();
  }, 30000);

  it('潰した頭は首の付け根の内側にあり、首より上には残らない', async () => {
    const model = await loadModelScene();
    const group = poseSeatedBody(model, DEFAULT_BODY);
    expect(group).not.toBeNull();
    group!.updateMatrixWorld(true);
    const headPos = pos(group!, 'Head');
    const neckPos = pos(group!, 'neck_01');
    expect(headPos.distanceTo(neckPos)).toBeLessThan(0.06);
    expect(headPos.y).toBeLessThan(neckPos.y);
  }, 30000);

  it('同じモデルにポーズを 2 回かけても、関節位置が発散・累積回転しない', async () => {
    const onceModel = await loadModelScene();
    const once = poseSeatedBody(onceModel, DEFAULT_BODY)!;
    once.updateMatrixWorld(true);
    const twiceModel = await loadModelScene();
    poseSeatedBody(twiceModel, DEFAULT_BODY);
    const twice = poseSeatedBody(twiceModel, DEFAULT_BODY)!;
    twice.updateMatrixWorld(true);
    for (const name of ['calf_l', 'foot_l', 'hand_l']) {
      expect(pos(twice, name).distanceTo(pos(once, name))).toBeLessThan(0.01);
    }
  }, 30000);
});

/**
 * 骨格だけの合成モデル。太ももの長さを厳密に作れるので、退化ガードの境界確認に使う。
 * pelvis は原点に置き（y=0）、太ももは真下へ伸ばす。
 */
function syntheticModel(thighLen: number): THREE.Object3D {
  const root = new THREE.Group();
  const mk = (
    name: string,
    parent: THREE.Object3D,
    x = 0,
    y = 0,
    z = 0,
  ): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const pelvis = mk('pelvis', root, 0, 0, 0);
  const spine = mk('spine_01', pelvis, 0, 0.2, 0);
  const neck = mk('neck_01', spine, 0, 0.4, 0);
  mk('Head', neck, 0, 0.15, 0);
  for (const s of ['l', 'r'] as const) {
    const thigh = mk(`thigh_${s}`, pelvis, 0.1, 0, 0);
    const calf = mk(`calf_${s}`, thigh, 0, -thighLen, 0);
    const foot = mk(`foot_${s}`, calf, 0, -0.4, 0);
    mk(`ball_${s}`, foot, 0, 0, -0.1);
    const upper = mk(`upperarm_${s}`, spine, 0.2, 0.3, 0);
    const lower = mk(`lowerarm_${s}`, upper, 0, -0.3, 0);
    const hand = mk(`hand_${s}`, lower, 0, -0.3, 0);
    mk(`middle_01_${s}`, hand, 0, -0.08, 0);
  }
  return root;
}

describe('太もも長の退化ガード', () => {
  it('太もも長が 0 の骨配置は null を返す', () => {
    expect(poseSeatedBody(syntheticModel(0), DEFAULT_BODY)).toBeNull();
  });

  it('太もも長が 1e-6 未満（5e-7）の骨配置は null を返す', () => {
    expect(poseSeatedBody(syntheticModel(5e-7), DEFAULT_BODY)).toBeNull();
  });

  it('太もも長がちょうど 1e-6 の骨配置はガードを通る', () => {
    expect(poseSeatedBody(syntheticModel(1e-6), DEFAULT_BODY)).not.toBeNull();
  });
});

describe('体型の両端と非有限値でのポーズ付け', () => {
  const allScales = (v: number): BodyParams => ({
    ...DEFAULT_BODY,
    shoulderWidth: v,
    torsoGirth: v,
    limbLength: v,
  });
  // 許容値の較正: 残差には2つの成分がある。
  // (1) モデル自体の骨長は体型パラメータでは変わらないため、体型を小さくしても
  //     縮まらない下限がある（実測: wrist 残差は体型 1 で 0.073、0.5 でも 0.104）。
  // (2) 目標関節（joints）の配置は体型スケール s 倍に広がるため、大きな体型では
  //     幾何学的な残差も比例して伸びる（実測: 体型 2.0 の wrist 残差は 0.206）。
  // よって許容値は「基準許容値 × max(1, s)」とする。小さい体型では基準値が下限として効き、
  // 大きな体型ではスケールに連動して広がる。単に大きな固定値へ広げる較正ではない。
  // NaN はパラメータ正規化で 1 に clamp される（実測でも体型 1 と同一の残差になる）ため実効スケールは 1。
  for (const [label, params, s] of [
    ['0.5', allScales(0.5), 0.5],
    ['2.0', allScales(2.0), 2.0],
    ['NaN', allScales(NaN), 1],
  ] as const) {
    it(`体型 ${label} でもポーズが付き、関節が joints の近くに来る（許容値はスケール連動）`, async () => {
      const model = await loadModelScene();
      const group = poseSeatedBody(model, params);
      expect(group).not.toBeNull();
      group!.updateMatrixWorld(true);
      const joints = bodyJoints(params, -1);
      const k = Math.max(1, s);
      expect(pos(group!, 'calf_l').distanceTo(joints.knee)).toBeLessThan(0.08 * k);
      expect(pos(group!, 'foot_l').distanceTo(joints.ankle)).toBeLessThan(0.08 * k);
      expect(pos(group!, 'hand_l').distanceTo(joints.wrist)).toBeLessThan(0.12 * k);
    }, 30000);
  }
});

describe('aimBoneAt と rotateBoneAroundWorldAxis の退化ガード', () => {
  function bonePair(childOffset: THREE.Vector3) {
    const root = new THREE.Group();
    const parent = new THREE.Bone();
    parent.name = 'parent';
    const child = new THREE.Bone();
    child.name = 'child';
    child.position.copy(childOffset);
    parent.add(child);
    root.add(parent);
    root.updateMatrixWorld(true);
    return { root, parent, child };
  }

  it('aimBoneAt: 子の現在方向が零ベクトルの骨は回転せず、NaN にもならない', () => {
    const { root, parent, child } = bonePair(new THREE.Vector3(0, 0, 0));
    aimBoneAt(root, parent, child, new THREE.Vector3(1, 2, 3));
    expect(parent.quaternion.equals(new THREE.Quaternion())).toBe(true);
    const p = child.getWorldPosition(new THREE.Vector3());
    expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
  });

  it('aimBoneAt: 目標が骨の位置そのもの（零ベクトル）なら回転しない', () => {
    const { root, parent, child } = bonePair(new THREE.Vector3(0, -0.3, 0));
    aimBoneAt(root, parent, child, new THREE.Vector3(0, 0, 0));
    expect(parent.quaternion.equals(new THREE.Quaternion())).toBe(true);
  });

  it('rotateBoneAroundWorldAxis: angle=0 なら骨の姿勢は不変', () => {
    const { root, parent } = bonePair(new THREE.Vector3(0, -0.3, 0));
    parent.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.4);
    const before = parent.quaternion.clone();
    rotateBoneAroundWorldAxis(root, parent, new THREE.Vector3(1, 0, 0), 0);
    expect(parent.quaternion.x).toBeCloseTo(before.x, 10);
    expect(parent.quaternion.y).toBeCloseTo(before.y, 10);
    expect(parent.quaternion.z).toBeCloseTo(before.z, 10);
    expect(parent.quaternion.w).toBeCloseTo(before.w, 10);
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

describe('dressImportedModel の識別子一致と解放', () => {
  it('体メッシュ以外の通常 Mesh は隠されず、マテリアルもそのまま残る', async () => {
    const model = await loadModelScene();
    const propMat = new THREE.MeshBasicMaterial({ color: 0x123456 });
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), propMat);
    prop.name = 'Prop';
    model.add(prop);
    const dressed = dressImportedModel(model, DEFAULT_BODY);
    expect(dressed).not.toBeNull();
    expect(prop.visible).toBe(true);
    expect(prop.material).toBe(propMat);
    dressed!.dispose();
  }, 30000);

  it('メッシュ名の大文字小文字が違うと体のメッシュとみなさず null を返す', async () => {
    const model = await loadModelScene();
    model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.name === 'SuperHero_Male') {
        o.name = 'superhero_male';
      }
    });
    expect(dressImportedModel(model, DEFAULT_BODY)).toBeNull();
  }, 30000);

  it('メッシュ名の末尾に空白があると体のメッシュとみなさず null を返す', async () => {
    const model = await loadModelScene();
    model.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.name === 'SuperHero_Male') {
        o.name = 'SuperHero_Male ';
      }
    });
    expect(dressImportedModel(model, DEFAULT_BODY)).toBeNull();
  }, 30000);

  it('dispose で skeleton・肌・輪郭マテリアルの dispose が各 1 回ずつ呼ばれる', async () => {
    const model = await loadModelScene();
    const dressed = dressImportedModel(model, DEFAULT_BODY);
    expect(dressed).not.toBeNull();
    let outlineMat: THREE.Material | null = null;
    model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh && (mesh.material as THREE.Material).side === THREE.BackSide) {
        outlineMat = mesh.material as THREE.Material;
      }
    });
    expect(outlineMat).not.toBeNull();
    const skeletonSpy = vi.spyOn(dressed!.body.skeleton!, 'dispose');
    const skinSpy = vi.spyOn(dressed!.body.material as THREE.Material, 'dispose');
    const outlineSpy = vi.spyOn(outlineMat!, 'dispose');
    dressed!.dispose();
    expect(skeletonSpy).toHaveBeenCalledTimes(1);
    expect(skinSpy).toHaveBeenCalledTimes(1);
    expect(outlineSpy).toHaveBeenCalledTimes(1);
  }, 30000);
});

/** GLTFLoader（FileLoader）が使う fetch と ProgressEvent の代わり */
function stubFetch(handler: () => Promise<Response>) {
  vi.stubGlobal(
    'ProgressEvent',
    class extends Event {
      lengthComputable = false;
      loaded = 0;
      total = 0;
      constructor(type: string, init?: Record<string, unknown>) {
        super(type);
        Object.assign(this, init);
      }
    },
  );
  vi.stubGlobal('fetch', vi.fn(handler));
}

function glbResponse(): Response {
  const buf = readFileSync(GLB_PATH);
  return new Response(new Uint8Array(buf), { status: 200 });
}

describe('createImportedBody とフォールバック', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('存在しない URL（404）では例外を投げず null が返る', async () => {
    stubFetch(async () => new Response('not found', { status: 404 }));
    await expect(
      createImportedBody(DEFAULT_BODY, 'https://example.test/nope.glb'),
    ).resolves.toBeNull();
  }, 30000);

  it('読込が失敗しても console.error は出ない', async () => {
    stubFetch(async () => {
      throw new TypeError('fetch failed');
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      createImportedBody(DEFAULT_BODY, 'https://example.test/nope.glb'),
    ).resolves.toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
  }, 30000);

  it('dispose を 2 回呼んでも例外にならない', async () => {
    stubFetch(async () => glbResponse());
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    imported!.dispose();
    expect(() => imported!.dispose()).not.toThrow();
  }, 30000);

  it('並行して 2 回呼んでも、独立した group とマテリアルが返り干渉しない', async () => {
    stubFetch(async () => glbResponse());
    const [a, b] = await Promise.all([
      createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb'),
      createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb'),
    ]);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.group).not.toBe(b!.group);
    const bodyMat = (g: THREE.Object3D) => {
      let mat: THREE.Material | null = null;
      g.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (mesh.isSkinnedMesh && mesh.name === 'SuperHero_Male') {
          mat = mesh.material as THREE.Material;
        }
      });
      return mat;
    };
    expect(bodyMat(a!.group)).not.toBeNull();
    expect(bodyMat(a!.group)).not.toBe(bodyMat(b!.group));
    a!.dispose();
    b!.dispose();
  }, 30000);

  it('dispose で体と輪郭線が共有するジオメトリが二重に dispose されない', async () => {
    stubFetch(async () => glbResponse());
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    const counts = new Map<THREE.BufferGeometry, number>();
    imported!.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        if (!counts.has(mesh.geometry)) {
          counts.set(mesh.geometry, 0);
          mesh.geometry.addEventListener('dispose', () =>
            counts.set(mesh.geometry, counts.get(mesh.geometry)! + 1),
          );
        }
      }
    });
    expect(counts.size).toBeGreaterThan(0);
    imported!.dispose();
    for (const n of counts.values()) expect(n).toBe(1);
  }, 30000);

  it('成功経路の dispose で、差し替えで孤児になった元のマテリアルも含めモデル本体の資源が解放され、二重解放もない', async () => {
    stubFetch(async () => glbResponse());
    const geoDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const matDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
    const skelDispose = vi.spyOn(THREE.Skeleton.prototype, 'dispose');
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    geoDispose.mockClear();
    matDispose.mockClear();
    skelDispose.mockClear();
    imported!.dispose();
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
    // 肌・輪郭（dressed.dispose）の 2 件に加え、元の体・目・眉のマテリアルも解放される
    expect(matDispose.mock.calls.length).toBeGreaterThan(2);
    // 骨格も解放され、体の骨格が dressed とモデル資源の両方から二重に解放されない
    expect(skelDispose.mock.calls.length).toBeGreaterThan(0);
    const skelInstances = skelDispose.mock.instances;
    expect(new Set(skelInstances).size).toBe(skelInstances.length);
    const matInstances = matDispose.mock.instances;
    expect(new Set(matInstances).size).toBe(matInstances.length);
  }, 30000);

  it('成功経路の dispose は、肌マテリアルの dispose が投げてもモデル資源の解放を走らせ、その例外をそのまま投げる', async () => {
    stubFetch(async () => glbResponse());
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    const eFirst = new Error('肌マテリアルの dispose が投げた例外');
    const toonDispose = vi
      .spyOn(THREE.MeshToonMaterial.prototype, 'dispose')
      .mockImplementation(() => {
        throw eFirst;
      });
    const geoDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    // 投げられた例外オブジェクトそのものを捕捉し、同一性（toBe）で固定する。
    // 投げなかった場合は thrown が undefined のままになり toBe が失敗する。
    let thrown: unknown;
    try {
      imported!.dispose();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBe(eFirst);
    expect(toonDispose).toHaveBeenCalled();
    // dressed の解放が投げても modelResources.dispose が走った証拠
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
  }, 30000);

  it('成功経路の dispose は、肌とジオメトリの両方の dispose が投げても最初に投げられた例外を保持する', async () => {
    stubFetch(async () => glbResponse());
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    const eFirst = new Error('肌マテリアルの dispose が投げた例外（先）');
    const eSecond = new Error('ジオメトリの dispose が投げた例外（後）');
    const toonDispose = vi
      .spyOn(THREE.MeshToonMaterial.prototype, 'dispose')
      .mockImplementation(() => {
        throw eFirst;
      });
    const geoDispose = vi
      .spyOn(THREE.BufferGeometry.prototype, 'dispose')
      .mockImplementation(() => {
        throw eSecond;
      });
    // 投げられた例外オブジェクトそのものを捕捉し、同一性（toBe）で固定する。
    // 投げなかった場合は thrown が undefined のままになり toBe が失敗する。
    let thrown: unknown;
    try {
      imported!.dispose();
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBe(eFirst);
    expect(toonDispose).toHaveBeenCalled();
    expect(geoDispose).toHaveBeenCalled();
  }, 30000);

  it('採用したモデルの group は既定レイヤー 0 にあり、一人称・反射の両カメラで描画対象になる', async () => {
    stubFetch(async () => glbResponse());
    const imported = await createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb');
    expect(imported).not.toBeNull();
    imported!.group.traverse((o) => {
      expect(o.layers.mask).toBe(1); // レイヤー 0 のみ
    });
    const { createFirstPersonCamera } = await import('../scene/stage');
    const { setupReflectionLayers } = await import('../scene/layers');
    const firstPerson = createFirstPersonCamera();
    const reflection = new THREE.PerspectiveCamera();
    setupReflectionLayers(reflection);
    let sawMesh = false;
    imported!.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) {
        sawMesh = true;
        expect(o.layers.test(firstPerson.layers)).toBe(true);
        expect(o.layers.test(reflection.layers)).toBe(true);
      }
    });
    expect(sawMesh).toBe(true);
    // 潰した頭は反射でも視認サイズを持たない
    imported!.group.updateMatrixWorld(true);
    const headScale = bone(imported!.group, 'Head').getWorldScale(new THREE.Vector3());
    expect(headScale.x).toBeLessThan(0.01);
    expect(headScale.y).toBeLessThan(0.01);
    expect(headScale.z).toBeLessThan(0.01);
    imported!.dispose();
  }, 30000);
});

describe('createImportedBody の失敗経路での資源解放', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** 指定したキーの読み取りで例外を投げる getter を仕込んだ params のコピー */
  const throwingParams = (key: 'skinColor' | 'shoulderWidth', error: Error): BodyParams => {
    const params: BodyParams = { ...DEFAULT_BODY };
    Object.defineProperty(params, key, {
      enumerable: true,
      configurable: true,
      get() {
        throw error;
      },
    });
    return params;
  };

  /** GLB の JSON チャンク内の名前を同長の別名に書き換えた応答（長さが変わらないので構造は壊れない） */
  function renamedGlbResponse(from: string, to: string): Response {
    const buf = readFileSync(GLB_PATH);
    const idx = buf.indexOf(from);
    if (idx < 0) throw new Error(`GLB 内に ${from} が見つからない`);
    buf.write(to, idx, 'ascii');
    return new Response(new Uint8Array(buf), { status: 200 });
  }

  it('体のメッシュが見つからない（dress が null）場合、モデル本体のジオメトリとマテリアルを解放して null を返す', async () => {
    stubFetch(async () => renamedGlbResponse('SuperHero_Male', 'SuperHero_MalX'));
    const geoDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const matDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
    await expect(
      createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb'),
    ).resolves.toBeNull();
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
    expect(matDispose.mock.calls.length).toBeGreaterThan(0);
  }, 30000);

  it('必要な骨が無い（pose が null）場合も、モデル本体のジオメトリと元のマテリアルを解放して null を返す', async () => {
    stubFetch(async () => renamedGlbResponse('thigh_l', 'thigh_X'));
    const geoDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const matDispose = vi.spyOn(THREE.Material.prototype, 'dispose');
    await expect(
      createImportedBody(DEFAULT_BODY, 'https://example.test/model.glb'),
    ).resolves.toBeNull();
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
    // 着せ替えた肌・輪郭（dressed.dispose）に加え、元のマテリアルも解放される
    expect(matDispose.mock.calls.length).toBeGreaterThan(2);
  }, 30000);

  it('skinColor の getter が投げた元の例外は、資源解放のジオメトリ dispose が投げても覆われずにそのまま伝播する', async () => {
    stubFetch(async () => glbResponse());
    const eOrig = new Error('skinColor の getter が投げた元の例外');
    const eRes = new Error('資源解放のジオメトリ dispose が投げた例外');
    const geoDispose = vi
      .spyOn(THREE.BufferGeometry.prototype, 'dispose')
      .mockImplementation(() => {
        throw eRes;
      });
    await expect(
      createImportedBody(throwingParams('skinColor', eOrig), 'https://example.test/model.glb'),
    ).rejects.toBe(eOrig);
    // 例外時点で resources は生成済みで、その解放が実際に試みられた証拠
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
  }, 30000);

  it('shoulderWidth の getter が投げた元の例外は、dressed の dispose が投げても覆われず、資源解放も続けて実行される', async () => {
    stubFetch(async () => glbResponse());
    const eOrig = new Error('shoulderWidth の getter が投げた元の例外');
    const eDressed = new Error('dressed の肌マテリアル dispose が投げた例外');
    const toonDispose = vi
      .spyOn(THREE.MeshToonMaterial.prototype, 'dispose')
      .mockImplementation(() => {
        throw eDressed;
      });
    const geoDispose = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    await expect(
      createImportedBody(
        throwingParams('shoulderWidth', eOrig),
        'https://example.test/model.glb',
      ),
    ).rejects.toBe(eOrig);
    expect(toonDispose).toHaveBeenCalled();
    // dressed の解放が投げた後も resources.dispose が実行された証拠
    expect(geoDispose.mock.calls.length).toBeGreaterThan(0);
  }, 30000);

  it('shoulderWidth の getter が投げた元の例外は、dressed と資源解放の両方の dispose が投げても覆われずにそのまま伝播する', async () => {
    stubFetch(async () => glbResponse());
    const eOrig = new Error('shoulderWidth の getter が投げた元の例外（両 dispose 失敗時）');
    const eDressed = new Error('dressed の肌マテリアル dispose が投げた例外（両 dispose 失敗時）');
    const eRes = new Error('資源解放のジオメトリ dispose が投げた例外（両 dispose 失敗時）');
    const toonDispose = vi
      .spyOn(THREE.MeshToonMaterial.prototype, 'dispose')
      .mockImplementation(() => {
        throw eDressed;
      });
    const geoDispose = vi
      .spyOn(THREE.BufferGeometry.prototype, 'dispose')
      .mockImplementation(() => {
        throw eRes;
      });
    await expect(
      createImportedBody(
        throwingParams('shoulderWidth', eOrig),
        'https://example.test/model.glb',
      ),
    ).rejects.toBe(eOrig);
    expect(toonDispose).toHaveBeenCalled();
    expect(geoDispose).toHaveBeenCalled();
  }, 30000);
});

describe('手続き体へのレイキャスト（モデル採用後の当たり判定）', () => {
  it('見た目を消した（visible=false）手続き体でも surfaces へのレイキャストは従来通り当たる', () => {
    const body = createBody(DEFAULT_BODY);
    expect(body.surfaces).toHaveLength(21);
    // main.ts の差し替えと同じく、group 以下の見た目を全部消す
    body.group.traverse((o) => {
      o.visible = false;
    });
    body.group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(
      new THREE.Vector3(0, 2, 0.03),
      new THREE.Vector3(0, -1, 0),
    );
    const hits = ray.intersectObjects(body.surfaces, false);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(body.surfaces).toContain(h.object);
    body.dispose();
  });
});
