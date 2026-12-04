import * as THREE from 'three';
import { BODY_SCALE_MAX, BODY_SCALE_MIN, type BodyParams } from './params';
import { createToonMaterial } from '../scene/toon';
import { createOutlineMaterial, createOutlineMesh } from '../scene/outline';

export interface Body {
  group: THREE.Group;
  /** レイキャスト対象（輪郭線は含まない） */
  surfaces: THREE.Mesh[];
  dispose(): void;
}

const UP = new THREE.Vector3(0, 1, 0);

/** 片側分の関節位置（座面中央が原点、正面は -Z、上は +Y） */
export interface BodyJoints {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  hip: THREE.Vector3;
  knee: THREE.Vector3;
  ankle: THREE.Vector3;
}

/**
 * 体型パラメータから関節位置を求める。
 * 手続き体の組み立てと、持ち込みモデルのポーズ付けで同じ姿勢を共有するために使う。
 */
export function bodyJoints(params: BodyParams, side: -1 | 1): BodyJoints {
  const sw = clampScale(params.shoulderWidth);
  const tg = clampScale(params.torsoGirth);
  const ll = clampScale(params.limbLength);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  return {
    shoulder: v(side * 0.2 * sw, 0.62, 0.03),
    elbow: v(side * 0.25 * sw, 0.62 - 0.27 * ll, -0.05),
    wrist: v(side * 0.16 * sw, 0.31, -0.06 - 0.27 * ll),
    hip: v(side * 0.095 * tg, 0.12, -0.01),
    knee: v(side * 0.12 * tg, 0.15, -0.02 - 0.42 * ll),
    ankle: v(side * 0.13 * tg, 0.15 - 0.43 * ll, -0.06 - 0.42 * ll),
  };
}

/**
 * BodyParams から腰掛けた姿勢の人の体を生成する。
 * 座標系: 腰掛けの座面中央が原点、正面は -Z、上は +Y。
 * 頭は作らない（カメラが頭の中にあるため）。顔・胸部・股間の造形は持たない。
 *
 * 造形は「見た瞬間に人の体だと分かる」ことを目標に、部品ごとに形を作り込む:
 * - 胴は旋盤形状（LatheGeometry）で、腰→くびれ→胸→肩への傾斜を持つ輪郭にする
 * - 腕・脚は旋盤形状で、付け根が太く先が細く、筋肉の膨らみを持つ
 * - 手は手のひら＋3関節の指4本＋親指を一体成形し、軽く握った形にする
 * - 足は甲・踵＋5本の足指を一体成形する
 * 当たり判定の部品数は従来通り21個に保ち、手・足の細部は1つのジオメトリに統合する。
 */
export function createBody(params: BodyParams): Body {
  const group = new THREE.Group();
  group.name = 'body';
  const surfaces: THREE.Mesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  const skin = createToonMaterial({
    color: params.skinColor,
    rimColor: 0xd6ecff,
    rimStrength: 0.42,
  });
  const outline = createOutlineMaterial(params.outlineColor, 0.0035);

  const add = (mesh: THREE.Mesh) => {
    geometries.push(mesh.geometry);
    group.add(mesh);
    group.add(createOutlineMesh(mesh, outline));
    surfaces.push(mesh);
  };

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  /**
   * a→b を結ぶ、先細りで膨らみのある手足。
   * 旋盤の断面半径を長さ方向に変化させ、両端は丸く閉じる。
   * bulgePos は膨らみの中心（0=a側, 1=b側）、bulgeAmp は膨らみの強さ。
   */
  const taperedLimb = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    rStart: number,
    rEnd: number,
    bulgePos = 0.35,
    bulgeAmp = 0.1,
  ) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const samples = 18;
    const points: THREE.Vector2[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const taper = THREE.MathUtils.lerp(rStart, rEnd, t);
      // 両端を丸く閉じる（中央はほぼ等径）
      const cap = Math.sqrt(Math.max(1 - Math.pow(2 * t - 1, 4), 0.0004));
      // 筋肉の膨らみ（ガウス状）
      const bulge = 1 + bulgeAmp * Math.exp(-Math.pow((t - bulgePos) / 0.2, 2));
      points.push(new THREE.Vector2(Math.max(taper * cap * bulge, 0.0001), t * len));
    }
    const geo = new THREE.LatheGeometry(points, 14);
    const mesh = new THREE.Mesh(geo, skin);
    mesh.position.copy(a);
    mesh.quaternion.setFromUnitVectors(UP, dir.clone().normalize());
    add(mesh);
  };

  /** 楕円体（関節・腰） */
  const blob = (pos: THREE.Vector3, scale: THREE.Vector3) => {
    // 輪郭線の太さを揃えるため、スケールはジオメトリに焼き込む
    const geo = new THREE.SphereGeometry(1, 24, 16).scale(scale.x, scale.y, scale.z);
    const mesh = new THREE.Mesh(geo, skin);
    mesh.position.copy(pos);
    add(mesh);
  };

  const sw = clampScale(params.shoulderWidth);
  const tg = clampScale(params.torsoGirth);
  const lg = clampScale(params.limbGirth);

  // 腰（座った尻と腰回り）
  blob(v(0, 0.12, 0.01), v(0.175 * tg, 0.115, 0.14 * tg));
  // 胴: 旋盤で人の輪郭に（腰→くびれ→胸→肩の傾斜→首元）
  {
    const profile: [number, number][] = [
      [0.001, -0.31],
      [0.1, -0.3],
      [0.148, -0.24],
      [0.155, -0.15],
      [0.13, -0.04],
      [0.124, 0.03],
      [0.144, 0.12],
      [0.158, 0.19],
      [0.146, 0.245],
      [0.1, 0.285],
      [0.058, 0.305],
      [0.052, 0.315],
    ];
    const geo = new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      22,
    ).scale(1.16 * tg * sw, 1, 0.8 * tg);
    const torso = new THREE.Mesh(geo, skin);
    torso.position.set(0, 0.42, 0.03);
    torso.rotation.x = -0.06;
    add(torso);
  }
  // 首
  taperedLimb(v(0, 0.6, 0.03), v(0, 0.73, 0.02), 0.058, 0.046, 0.3, 0.05);

  for (const side of [-1, 1] as const) {
    const { shoulder, elbow, wrist, hip, knee, ankle } = bodyJoints(params, side);

    blob(shoulder, v(0.066 * lg, 0.06 * lg, 0.062 * lg));
    taperedLimb(shoulder, elbow, 0.054 * lg, 0.04 * lg, 0.35, 0.12);
    blob(elbow, v(0.04 * lg, 0.04 * lg, 0.04 * lg));
    taperedLimb(elbow, wrist, 0.041 * lg, 0.028 * lg, 0.3, 0.15);
    {
      const hand = new THREE.Mesh(createHandGeometry(side, lg), skin);
      hand.position.copy(wrist);
      add(hand);
    }

    taperedLimb(hip, knee, 0.085 * lg, 0.056 * lg, 0.4, 0.1);
    blob(knee, v(0.055 * lg, 0.055 * lg, 0.055 * lg));
    taperedLimb(knee, ankle, 0.056 * lg, 0.03 * lg, 0.22, 0.22);
    {
      const foot = new THREE.Mesh(createFootGeometry(side, lg), skin);
      foot.position.copy(ankle).add(v(0, -0.01, -0.01));
      add(foot);
    }
  }

  return {
    group,
    surfaces,
    dispose() {
      geometries.forEach((g) => g.dispose());
      skin.dispose();
      outline.dispose();
    },
  };
}

/** 複数のジオメトリを1つに統合する（非インデックス化して属性を連結） */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  let total = 0;
  for (const g of nonIndexed) total += g.getAttribute('position').count;
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let offset = 0;
  for (const g of nonIndexed) {
    const n = g.getAttribute('position').count;
    position.set(g.getAttribute('position').array as Float32Array, offset * 3);
    normal.set(g.getAttribute('normal').array as Float32Array, offset * 3);
    const uvAttr = g.getAttribute('uv');
    if (uvAttr) uv.set(uvAttr.array as Float32Array, offset * 2);
    offset += n;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return merged;
}

/** ジオメトリを X 軸で鏡像化する（法線と面の向きも直す） */
function mirrorX(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
    nor.setX(i, -nor.getX(i));
  }
  // 鏡像で面の表裏が反転するので、各三角形の頂点順を入れ替える
  for (let i = 0; i < pos.count; i += 3) {
    for (const [attr, size] of [
      [pos, 3],
      [nor, 3],
    ] as const) {
      for (let c = 0; c < size; c++) {
        const tmp = attr.getComponent(i + 1, c);
        attr.setComponent(i + 1, c, attr.getComponent(i + 2, c));
        attr.setComponent(i + 2, c, tmp);
      }
    }
    const uvAttr = g.getAttribute('uv');
    if (uvAttr) {
      for (let c = 0; c < 2; c++) {
        const tmp = uvAttr.getComponent(i + 1, c);
        uvAttr.setComponent(i + 1, c, uvAttr.getComponent(i + 2, c));
        uvAttr.setComponent(i + 2, c, tmp);
      }
    }
  }
  return g;
}

/** a→b のカプセルを、行列で配置したジオメトリとして返す */
function capsuleBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geo = new THREE.CapsuleGeometry(radius, Math.max(len - radius * 0.4, 0.001), 4, 10);
  const m = new THREE.Matrix4()
    .makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()))
    .setPosition(a.clone().addScaledVector(dir, 0.5));
  geo.applyMatrix4(m);
  return geo;
}

function ballAt(
  pos: THREE.Vector3,
  scale: THREE.Vector3,
  extra?: THREE.Matrix4,
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 18, 12).scale(scale.x, scale.y, scale.z);
  if (extra) geo.applyMatrix4(extra);
  geo.translate(pos.x, pos.y, pos.z);
  return geo;
}

/**
 * 手のジオメトリ（手首が原点、+Y が指先方向、+Z が手の甲側）。
 * 基準形は右手（親指が -X 側）。左手は鏡像化して作る。
 * 指は3関節で軽く曲げ、手のひらに丸みを持たせる。
 */
function buildHandLocal(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // 手首の付け根と手のひら、親指の付け根の膨らみ
  parts.push(ballAt(v(0, 0.002, 0), v(0.033, 0.028, 0.0145)));
  parts.push(ballAt(v(0, 0.046, -0.001), v(0.04, 0.05, 0.0165)));
  parts.push(ballAt(v(-0.026, 0.026, -0.004), v(0.016, 0.03, 0.013)));

  // 指4本: [x位置, 全長, 太さ, 扇の広がり(rad)]
  const fingers: [number, number, number, number][] = [
    [-0.027, 0.079, 0.0085, -0.07],
    [-0.009, 0.088, 0.0089, -0.02],
    [0.009, 0.081, 0.0085, 0.03],
    [0.026, 0.063, 0.0075, 0.09],
  ];
  const segFrac = [0.42, 0.33, 0.25];
  const segBend = [0.08, 0.27, 0.5]; // 関節ごとの累積の曲げ角(rad)、手のひら側(-Z)へ
  for (const [fx, len, r, spread] of fingers) {
    let p = v(fx, 0.088, 0.0);
    let bend = 0;
    for (let s = 0; s < 3; s++) {
      bend = segBend[s];
      const dir = v(Math.sin(spread), Math.cos(bend) * Math.cos(spread), -Math.sin(bend)).normalize();
      const q = p.clone().addScaledVector(dir, len * segFrac[s]);
      parts.push(capsuleBetween(p, q, r * (1 - s * 0.12)));
      p = q;
    }
  }

  // 親指: 付け根から外・前・手のひら側へ2関節
  {
    const base = v(-0.036, 0.03, -0.002);
    const mid = base.clone().add(v(-0.016, 0.02, -0.009));
    const tip = mid.clone().add(v(-0.011, 0.021, -0.013));
    parts.push(capsuleBetween(base, mid, 0.0098));
    parts.push(capsuleBetween(mid, tip, 0.0086));
  }

  return mergeParts(parts);
}

/**
 * 手首位置に置く手のジオメトリを返す。
 * 指先は前方（-Z）やや下、手の甲は上やや外を向く姿勢にする。
 */
function createHandGeometry(side: -1 | 1, lg: number): THREE.BufferGeometry {
  let geo = buildHandLocal();
  if (side === -1) geo = mirrorX(geo);
  geo.scale(lg, lg, lg);
  const yAxis = new THREE.Vector3(-side * 0.06, -0.3, -1).normalize(); // 指先方向
  const backRaw = new THREE.Vector3(side * 0.3, 1, 0.35);
  const zAxis = backRaw.addScaledVector(yAxis, -backRaw.dot(yAxis)).normalize(); // 手の甲方向
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
  const zFinal = new THREE.Vector3().crossVectors(xAxis, yAxis);
  const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zFinal);
  geo.applyMatrix4(m);
  return geo;
}

/**
 * 足のジオメトリ（足首が原点、+Y が上、-Z がつま先方向）。
 * 基準形は右足（親指が -X＝内側）。左足は鏡像化して作る。
 */
function buildFootLocal(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // 足首の付け根・甲・踵
  parts.push(ballAt(v(0, 0.004, 0.004), v(0.034, 0.034, 0.034)));
  parts.push(ballAt(v(0, -0.028, -0.03), v(0.04, 0.027, 0.088)));
  parts.push(ballAt(v(0, -0.032, 0.02), v(0.036, 0.026, 0.034)));

  // 足指5本: [x位置, 太さ, 長さ, 前への出方]
  const toes: [number, number, number, number][] = [
    [-0.026, 0.0105, 0.021, 0],
    [-0.013, 0.0085, 0.016, -0.002],
    [0.0, 0.008, 0.015, -0.004],
    [0.012, 0.0075, 0.013, -0.006],
    [0.023, 0.0065, 0.011, -0.008],
  ];
  for (const [tx, r, len, back] of toes) {
    const a = v(tx, -0.042, -0.098 + back);
    const b = v(tx, -0.048, -0.098 + back - len);
    parts.push(capsuleBetween(a, b, r));
  }

  return mergeParts(parts);
}

function createFootGeometry(side: -1 | 1, lg: number): THREE.BufferGeometry {
  let geo = buildFootLocal();
  if (side === -1) geo = mirrorX(geo);
  geo.scale(lg, lg, lg);
  return geo;
}

/** 体型の倍率を許容範囲に収める。非有限な値は既定の 1 として扱う */
function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return THREE.MathUtils.clamp(value, BODY_SCALE_MIN, BODY_SCALE_MAX);
}
