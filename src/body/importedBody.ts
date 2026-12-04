import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { BodyParams } from './params';
import { bodyJoints } from './createBody';
import { createToonMaterial } from '../scene/toon';
import { createOutlineMaterial } from '../scene/outline';

export interface ImportedBody {
  group: THREE.Group;
  dispose(): void;
}

/**
 * 持ち込みモデル（Quaternius「Universal Base Characters」の Superhero Male、CC0）の置き場所。
 * 出典とライセンスは public/models/QUATERNIUS-LICENSE.txt と README を参照。
 */
export const IMPORTED_BODY_URL = `${import.meta.env.BASE_URL}models/superhero-male.glb`;

/** 体のメッシュの名前（目と眉は別のメッシュになっている） */
const BODY_MESH_NAME = 'SuperHero_Male';

const worldPos = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

/**
 * bone の向きを、child の位置が target（ワールド座標）を向くように回す。
 * 関節の位置そのものは骨の長さで決まるので、target は「狙う先」として使う。
 */
export function aimBoneAt(
  root: THREE.Object3D,
  bone: THREE.Bone,
  child: THREE.Object3D,
  target: THREE.Vector3,
): void {
  root.updateMatrixWorld(true);
  const bp = worldPos(bone);
  const cur = worldPos(child).sub(bp);
  if (cur.lengthSq() < 1e-10) return;
  cur.normalize();
  const want = target.clone().sub(bp);
  if (want.lengthSq() < 1e-10) return;
  want.normalize();
  const rot = new THREE.Quaternion().setFromUnitVectors(cur, want);
  const boneWorldQ = bone.getWorldQuaternion(new THREE.Quaternion());
  const parentWorldQ = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(parentWorldQ.invert().multiply(rot.multiply(boneWorldQ)));
  bone.updateMatrixWorld(true);
}

/** bone をワールド座標の軸まわりに回す */
export function rotateBoneAroundWorldAxis(
  root: THREE.Object3D,
  bone: THREE.Bone,
  axisWorld: THREE.Vector3,
  angle: number,
): void {
  root.updateMatrixWorld(true);
  const rot = new THREE.Quaternion().setFromAxisAngle(axisWorld.clone().normalize(), angle);
  const boneWorldQ = bone.getWorldQuaternion(new THREE.Quaternion());
  const parentWorldQ = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(parentWorldQ.invert().multiply(rot.multiply(boneWorldQ)));
  bone.updateMatrixWorld(true);
}

/**
 * 持ち込みモデルに腰掛けた姿勢を付けて、ゲームの座標系（座面中央が原点、正面 -Z）に置く。
 * 必要な骨が見つからなければ null を返す。
 * 頭は一人称カメラの中に入るので、骨ごと潰して見せない（鏡の頭は従来の抽象的な頭が担う）。
 */
export function poseSeatedBody(model: THREE.Object3D, params: BodyParams): THREE.Group | null {
  const bones = new Map<string, THREE.Bone>();
  model.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone);
  });
  const required = [
    'pelvis', 'spine_01', 'neck_01', 'Head',
    'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r',
    'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'middle_01_l', 'middle_01_r',
  ];
  for (const name of required) if (!bones.has(name)) return null;
  const bone = (name: string) => bones.get(name)!;

  const group = new THREE.Group();
  group.name = 'imported-body';
  group.add(model);
  // モデルは +Z が正面。ゲームの正面（-Z）へ向ける（モデルの左手はゲームでも左側に来る）
  group.rotation.y = Math.PI;
  group.updateMatrixWorld(true);

  // 大きさは太ももの長さで手続き体の関節に合わせる
  const jointsL = bodyJoints(params, -1);
  const jointsR = bodyJoints(params, 1);
  const thighLen = worldPos(bone('thigh_l')).distanceTo(worldPos(bone('calf_l')));
  if (thighLen < 1e-6) return null;
  group.scale.setScalar(jointsL.hip.distanceTo(jointsL.knee) / thighLen);
  group.updateMatrixWorld(true);

  // 腰を手続き体の腰の位置へ。ただし前後は 7cm 後ろにずらす。
  // このモデルは手続き体より胴が厚く、そのまま置くと胸の前面が当たり判定より
  // 約 8cm 前に出て、泡やスポンジが胸に埋まってしまう。ずらすことで
  // 胸・腹・尻の前面が当たり判定の胴とほぼ重なる（関節は後段の狙い付けで合わせ直す）。
  const pelvisTarget = new THREE.Vector3(0, jointsL.hip.y, jointsL.hip.z + 0.07);
  group.position.add(pelvisTarget.sub(worldPos(bone('pelvis'))));
  group.updateMatrixWorld(true);

  // 背骨を少し前傾させる（手続き体の胴の傾きに合わせ、一人称で膝の上が見えるように）
  rotateBoneAroundWorldAxis(group, bone('spine_01'), new THREE.Vector3(1, 0, 0), -0.1);

  for (const [suffix, joints] of [
    ['l', jointsL],
    ['r', jointsR],
  ] as const) {
    // 脚: 膝・足首を手続き体の関節へ向け、足はつま先を前下へ
    aimBoneAt(group, bone(`thigh_${suffix}`), bone(`calf_${suffix}`), joints.knee);
    aimBoneAt(group, bone(`calf_${suffix}`), bone(`foot_${suffix}`), joints.ankle);
    const toeTarget = worldPos(bone(`foot_${suffix}`)).add(new THREE.Vector3(0, -0.05, -0.12));
    aimBoneAt(group, bone(`foot_${suffix}`), bone(`ball_${suffix}`), toeTarget);

    // 腕: 肘・手首を手続き体の関節へ向け、手は指先を前下へ（膝の上に置く手）
    aimBoneAt(group, bone(`upperarm_${suffix}`), bone(`lowerarm_${suffix}`), joints.elbow);
    aimBoneAt(group, bone(`lowerarm_${suffix}`), bone(`hand_${suffix}`), joints.wrist);
    const gameSide = suffix === 'l' ? -1 : 1;
    const fingerDir = new THREE.Vector3(-gameSide * 0.06, -0.3, -1).normalize();
    const handTarget = worldPos(bone(`hand_${suffix}`)).addScaledVector(fingerDir, 0.1);
    aimBoneAt(group, bone(`hand_${suffix}`), bone(`middle_01_${suffix}`), handTarget);

    curlFingers(group, bones, suffix);
  }

  // 頭は一人称カメラの中にあるので見せない（鏡には従来の抽象的な頭が映る）。
  // 潰す位置は首の付け根の内側にする。付け根で潰すと皺寄った頭皮がカメラの目の前に
  // 来て顔のように見え、深く沈めると首の皮が膜のように伸びてしまうため。
  const head = bone('Head');
  group.updateMatrixWorld(true);
  const sinkTarget = worldPos(bone('neck_01')).add(new THREE.Vector3(0, -0.04, 0.01));
  const parentInv = head.parent!.matrixWorld.clone().invert();
  head.position.copy(sinkTarget.applyMatrix4(parentInv));
  head.scale.setScalar(0.001);

  group.updateMatrixWorld(true);
  return group;
}

/** 指を軽く曲げる。手のひら側は親指の付け根の位置から判定する */
function curlFingers(
  root: THREE.Object3D,
  bones: Map<string, THREE.Bone>,
  suffix: 'l' | 'r',
): void {
  const bone = (name: string) => bones.get(name);
  const hand = bone(`hand_${suffix}`);
  const index = bone(`index_01_${suffix}`);
  const pinky = bone(`pinky_01_${suffix}`);
  const middle = bone(`middle_01_${suffix}`);
  const thumbBase = bone(`thumb_01_${suffix}`);
  if (!hand || !index || !pinky || !middle || !thumbBase) return;

  const handPos = worldPos(hand);
  const fingerDir = worldPos(middle).sub(handPos).normalize();
  const lateral = worldPos(index).sub(worldPos(pinky)).normalize();
  // 手のひら側を向く法線（親指の付け根は手のひら側に付いている）
  const palm = new THREE.Vector3().crossVectors(lateral, fingerDir).normalize();
  if (palm.dot(worldPos(thumbBase).sub(handPos)) < 0) palm.negate();

  const curl = (prefix: string, angles: number[]) => {
    for (let seg = 1; seg <= 3; seg++) {
      const b = bone(`${prefix}_0${seg}_${suffix}`);
      const child = bone(`${prefix}_0${seg + 1}_${suffix}`) ?? bone(`${prefix}_04_leaf_${suffix}`);
      if (!b || !child) continue;
      const segDir = worldPos(child).sub(worldPos(b)).normalize();
      const axis = new THREE.Vector3().crossVectors(segDir, palm);
      if (axis.lengthSq() < 1e-6) continue;
      rotateBoneAroundWorldAxis(root, b, axis.normalize(), angles[seg - 1]);
    }
  };
  for (const finger of ['index', 'middle', 'ring', 'pinky']) curl(finger, [0.3, 0.4, 0.35]);
  curl('thumb', [0.2, 0.25, 0.2]);
}

/**
 * 読み込んだモデルに、ゲームの肌マテリアル（トゥーン＋輪郭線）を着せる。
 * 体のメッシュが見つからなければ null を返す。
 * 目・眉などの小物メッシュは隠す（頭そのものはポーズ付けで潰す）。
 */
export function dressImportedModel(
  model: THREE.Object3D,
  params: BodyParams,
): { body: THREE.SkinnedMesh; dispose(): void } | null {
  const skin = createToonMaterial({
    color: params.skinColor,
    rimColor: 0xd6ecff,
    rimStrength: 0.42,
  });
  const outlineMaterial = createOutlineMaterial(params.outlineColor, 0.0035);

  let bodyMesh: THREE.SkinnedMesh | null = null;
  model.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    if (mesh.name === BODY_MESH_NAME) bodyMesh = mesh;
    else mesh.visible = false; // 目・眉などの小物は出さない
  });
  if (!bodyMesh) {
    skin.dispose();
    outlineMaterial.dispose();
    return null;
  }
  const body: THREE.SkinnedMesh = bodyMesh;
  body.material = skin;
  body.frustumCulled = false;
  body.raycast = () => {};

  // 輪郭線は同じ骨で動くスキンメッシュとして重ねる
  const outline = new THREE.SkinnedMesh(body.geometry, outlineMaterial);
  outline.bind(body.skeleton, body.bindMatrix);
  outline.frustumCulled = false;
  outline.raycast = () => {};
  body.parent?.add(outline);

  return {
    body,
    dispose() {
      body.skeleton?.dispose();
      skin.dispose();
      outlineMaterial.dispose();
    },
  };
}

/**
 * 読み込んだモデル本体が持つ資源（ジオメトリ・元のマテリアルとそのテクスチャ・骨格）の控え。
 * 着せ替え（dressImportedModel）で差し替えたマテリアルは含まないので、
 * これを解放しても dressed.dispose() と二重解放にならない（骨格だけは body's skeleton が
 * dressed.dispose() の担当なので、呼び出し側が skipSkeleton で除く）。
 * 失敗経路だけでなく成功経路の dispose でも使い、差し替えで孤児になった元の体マテリアルや
 * 目・眉メッシュの元のマテリアルまで解放する。
 */
function collectModelResources(model: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const skeletons = new Set<THREE.Skeleton>();
  model.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isMesh && !mesh.isSkinnedMesh) return;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if ((value as THREE.Texture | null)?.isTexture) textures.add(value as THREE.Texture);
      }
    }
    if (mesh.isSkinnedMesh && mesh.skeleton) skeletons.add(mesh.skeleton);
  });
  return {
    /** skipSkeleton は dressed.dispose() が解放済みの骨格（二重解放を避ける） */
    dispose(skipSkeleton?: THREE.Skeleton) {
      geometries.forEach((g) => g.dispose());
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
      skeletons.forEach((s) => {
        if (s !== skipSkeleton) s.dispose();
      });
    },
  };
}

/**
 * 持ち込みモデルを読み込み、ゲームの肌マテリアル（トゥーン＋輪郭線）を着せて姿勢を付ける。
 * 想定内の失敗（読み込みの失敗・体のメッシュが無い・必要な骨が無い）では null を返し、
 * 呼び出し側は手続き体のまま続ける。
 * それ以外の想定外の例外は reject として伝播させる（バグを「読み込めなかった」で
 * 覆い隠さないため）。呼び出し側（main.ts）は .catch で受け、手続き体のまま続ける。
 * 失敗経路では、読み込んだモデル本体の資源も解放してから返す／投げる。
 * 成功経路でも控えは保持し、返した ImportedBody の dispose でモデル本体の資源
 * （差し替えで孤児になった元のマテリアルやそのテクスチャを含む）を解放する。
 */
export async function createImportedBody(
  params: BodyParams,
  url: string = IMPORTED_BODY_URL,
): Promise<ImportedBody | null> {
  let model: THREE.Object3D;
  try {
    model = (await new GLTFLoader().loadAsync(url)).scene;
  } catch {
    return null;
  }

  let resources: ReturnType<typeof collectModelResources> | null = null;
  let dressed: ReturnType<typeof dressImportedModel> = null;
  try {
    resources = collectModelResources(model);
    dressed = dressImportedModel(model, params);
    if (!dressed) {
      resources.dispose();
      return null;
    }
    const group = poseSeatedBody(model, params);
    if (!group) {
      dressed.dispose();
      resources.dispose(dressed.body.skeleton ?? undefined);
      return null;
    }
    const dressedBody = dressed;
    const modelResources = resources;

    const result: ImportedBody = {
      group,
      dispose() {
        // 解放対象の重複整理: ジオメトリ・元のマテリアル／テクスチャ・目眉の骨格は
        // modelResources が、体の骨格・肌・輪郭マテリアルは dressedBody が担当する。
        // 輪郭メッシュは体のジオメトリを共有するが、modelResources 側は Set で
        // 一意化済みなので二重解放にならない。体の骨格は skipSkeleton で除く。
        // 片方の解放が投げてももう一方は必ず走らせ、最初に投げられた例外は
        // 握りつぶさずに両方の解放を終えてから再スローする（2つ目が投げても
        // 最初の例外を保持し、バグを覆い隠さない）。
        // なお「もう一方は必ず走らせる」保証は dressedBody.dispose() と
        // modelResources.dispose() の2つの呼び出しの間に限る。各 dispose の内部
        // （例：dressedBody 内で肌マテリアルの解放が投げた場合に輪郭マテリアルが
        // 解放されるかどうか）については、three.js 側の dispose の振る舞いに委ねる。
        // skeleton は try の前に確保する：dressedBody.dispose() が体の骨格を
        // 解放した後でも、同一の骨格参照を modelResources.dispose() の
        // skipSkeleton として渡せるよう、解放前に参照を控えておくため。
        const skeleton = dressedBody.body.skeleton ?? undefined;
        let firstError: unknown;
        let hasError = false;
        try {
          dressedBody.dispose();
        } catch (e) {
          firstError = e;
          hasError = true;
        }
        try {
          modelResources.dispose(skeleton);
        } catch (e) {
          if (!hasError) {
            firstError = e;
            hasError = true;
          }
        }
        if (hasError) throw firstError;
      },
    };
    return result;
  } catch (e) {
    // 想定外の例外でも読み込んだ資源は残さない。各 dispose が投げても残りの解放は
    // 走らせ、元の例外は覆わずにそのまま伝播させる
    try {
      dressed?.dispose();
    } catch {
      // 解放の失敗で元の例外を覆わない
    }
    try {
      resources?.dispose(dressed?.body.skeleton ?? undefined);
    } catch {
      // 解放の失敗で元の例外を覆わない
    }
    throw e;
  }
}
