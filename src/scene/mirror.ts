import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { MIRROR_SURFACE } from '../input/pointer';
import { CLEAR_RATE, FogMask, createUpdateThrottle, mirrorUv } from '../fx/mirror-fog';
import { createToonMaterial } from './toon';
import { setupReflectionLayers } from './layers';


/** 鏡の枠の色。曇った鏡・明るい壁と見分けられるよう、壁より一段暗い、くすんだ青灰色にする */
export const MIRROR_FRAME_COLOR = 0x8aa1a9;
/** 曇りの色。壁のタイルより少し青みのある灰色にして、曇った鏡の面を壁と見分けられるようにする */
export const MIRROR_FOG_COLOR = 0xdbe6ea;

/** 曇りの見た目の更新間隔（秒）。マスクは小さいので、毎フレームでなくても滑らかに見える */
const FOG_UPLOAD_INTERVAL = 1 / 15;

export interface MirrorOptions {
  /** 鏡の中心（鏡は +Z を向く） */
  center: THREE.Vector3;
  width: number;
  height: number;
  /** 反射を描く解像度の長辺（px）。512 以下にする */
  textureSize: number;
  /** 反射を何フレームに 1 回描き直すか（重い端末で間引く） */
  updateEvery: number;
  /** 反射のアンチエイリアス（0 で無効） */
  multisample: number;
}

/**
 * 正面の壁の鏡。低解像度の反射の上に、曇りのマスク（FogMask）を重ねる。
 * 鏡の面（surface）は当たり判定の対象で、userData.surface に MIRROR_SURFACE が付いている。
 */
export class Mirror {
  readonly group = new THREE.Group();
  /** 反射する面。当たり判定（シャワーの当て先）の対象 */
  readonly surface: Reflector;
  readonly fog: FogMask;
  readonly width: number;
  readonly height: number;
  readonly center: THREE.Vector3;
  private readonly fogTexture: THREE.CanvasTexture | null;
  private readonly fogGradientTexture: THREE.DataTexture;
  private readonly dropletTexture: THREE.CanvasTexture | null;
  private readonly dropletMat: THREE.MeshBasicMaterial | null;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly image: ImageData | null;
  private fogDirty = true;
  private sinceUpload = Infinity;

  constructor(opts: MirrorOptions) {
    this.width = opts.width;
    this.height = opts.height;
    this.center = opts.center.clone();
    const size = Math.min(512, opts.textureSize);
    const long = Math.max(opts.width, opts.height);
    this.surface = new Reflector(new THREE.PlaneGeometry(opts.width, opts.height), {
      textureWidth: Math.round((size * opts.width) / long),
      textureHeight: Math.round((size * opts.height) / long),
      color: 0xccd6d9,
      clipBias: 0.003,
      multisample: opts.multisample,
    });
    // トゥーン調で HDR は要らないので、反射の描画先は端末の互換性が高い 8bit にする（既定は HalfFloat）。
    // 描画先の実体は最初に描くときに作られるので、ここで型を変えれば足りる
    this.surface.getRenderTarget().texture.type = THREE.UnsignedByteType;
    this.surface.userData.surface = MIRROR_SURFACE;
    this.surface.position.copy(this.center);
    this.group.add(this.surface);

    // 反射用のカメラは、鏡に映る抽象的な頭（MIRROR_LAYER）を描き、湯気・水しぶき（VIEW_ONLY_LAYER）は描かない
    const getReflectionCamera = this.surface.getReflectionCamera;
    this.surface.getReflectionCamera = (camera) => {
      const reflection = getReflectionCamera.call(this.surface, camera);
      setupReflectionLayers(reflection);
      return reflection;
    };

    // 重い端末では反射の描き直しを間引く（描かないフレームは前の反射をそのまま使う）
    const render = this.surface.onBeforeRender;
    const due = createUpdateThrottle(opts.updateEvery);
    this.surface.onBeforeRender = (...args) => {
      if (due()) render.apply(this.surface, args);
    };

    // 鏡の後ろの柔らかい影（壁から少し浮いて見えるようにする）
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(opts.width + 0.14, opts.height + 0.14),
      new THREE.MeshBasicMaterial({ color: 0x51707c, transparent: true, opacity: 0.18, depthWrite: false }),
    );
    shadow.position.copy(this.center).add(new THREE.Vector3(0.012, -0.014, -0.0035));
    shadow.raycast = () => {};
    this.group.add(shadow);

    // 曇り: 小さなキャンバスに濃さを灰色で書き、鏡の手前の面の alphaMap にする（縁はテクスチャの補間でやわらかく）
    const cols = 96;
    const rows = Math.max(8, Math.round((cols * opts.height) / opts.width));
    this.fog = new FogMask(cols, rows, opts.height / opts.width);
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    this.ctx = canvas.getContext('2d');
    this.image = this.ctx ? this.ctx.createImageData(cols, rows) : null;
    this.fogTexture = this.ctx ? new THREE.CanvasTexture(canvas) : null;
    this.fogGradientTexture = createFogGradient();
    const fogMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(opts.width, opts.height),
      new THREE.MeshBasicMaterial({
        color: MIRROR_FOG_COLOR,
        map: this.fogGradientTexture,
        transparent: true,
        opacity: 0.8,
        alphaMap: this.fogTexture,
        depthWrite: false,
      }),
    );
    fogMesh.position.copy(this.center).add(new THREE.Vector3(0, 0, 0.002));
    fogMesh.raycast = () => {};
    this.group.add(fogMesh);

    // 曇りの質感: 結露の水滴の粒々を重ねる。濃さは全体の曇り具合に追従させる（update で決める）
    this.dropletTexture = this.ctx ? createDropletTexture() : null;
    this.dropletMat = this.dropletTexture
      ? new THREE.MeshBasicMaterial({
          map: this.dropletTexture,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      : null;
    if (this.dropletMat) {
      const droplets = new THREE.Mesh(new THREE.PlaneGeometry(opts.width, opts.height), this.dropletMat);
      droplets.position.copy(this.center).add(new THREE.Vector3(0, 0, 0.0035));
      droplets.raycast = () => {};
      this.group.add(droplets);
    }

    // 枠: 外側の太い枠＋内側の細い明るい見切りで、二重の額縁にする
    const frameMat = createToonMaterial({ color: MIRROR_FRAME_COLOR, rimStrength: 0.15 });
    const t = 0.025;
    const bars: [number, number, number, number][] = [
      [0, opts.height / 2 + t / 2, opts.width + t * 2, t],
      [0, -opts.height / 2 - t / 2, opts.width + t * 2, t],
      [opts.width / 2 + t / 2, 0, t, opts.height],
      [-opts.width / 2 - t / 2, 0, t, opts.height],
    ];
    for (const [x, y, w, h] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.012), frameMat);
      bar.position.set(this.center.x + x, this.center.y + y, this.center.z + 0.004);
      bar.raycast = () => {};
      this.group.add(bar);
    }
    const trimMat = createToonMaterial({ color: 0xd9e6ea, rimStrength: 0.45 });
    const u = 0.007;
    const trims: [number, number, number, number][] = [
      [0, opts.height / 2 - u / 2, opts.width, u],
      [0, -opts.height / 2 + u / 2, opts.width, u],
      [opts.width / 2 - u / 2, 0, u, opts.height - u * 2],
      [-opts.width / 2 + u / 2, 0, u, opts.height - u * 2],
    ];
    for (const [x, y, w, h] of trims) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.006), trimMat);
      trim.position.set(this.center.x + x, this.center.y + y, this.center.z + 0.005);
      trim.raycast = () => {};
      this.group.add(trim);
    }
    this.upload();
  }

  /**
   * 鏡の上の点（ワールド座標）に水が当たった。radius（m）の範囲の曇りを、水の出方と時間に応じて取る。
   * 鏡の外なら何もしない。
   */
  clearAt(point: THREE.Vector3, radius: number, flow: number, dt: number): void {
    const uv = mirrorUv(point, this);
    if (!uv) return;
    if (this.fog.clear(uv.u, uv.v, radius / this.width, CLEAR_RATE * flow * dt)) this.fogDirty = true;
  }

  /** 毎フレーム呼ぶ。時間で再び曇らせ、見た目を間隔をおいて更新する */
  update(dt: number): void {
    if (this.fog.update(dt)) this.fogDirty = true;
    this.sinceUpload += dt;
    if (this.fogDirty && this.sinceUpload >= FOG_UPLOAD_INTERVAL) this.upload();
    // 結露の水滴は、曇りが濃いほどはっきり見える
    if (this.dropletMat) this.dropletMat.opacity = 0.38 * this.fog.coverage();
  }

  /**
   * 反射の描画先・曇りのテクスチャ・ジオメトリ・マテリアルを解放する。
   * シーンからは外さないので、呼び出し側が先に group をシーンから外す（解放後に描くと壊れたテクスチャを使ってしまう）
   */
  dispose(): void {
    this.surface.dispose(); // 反射の描画先と反射のマテリアル
    this.fogTexture?.dispose();
    this.fogGradientTexture.dispose(); // material.dispose() ではテクスチャは解放されない
    this.dropletTexture?.dispose();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      if (mesh !== this.surface) (mesh.material as THREE.Material).dispose();
    });
  }

  private upload(): void {
    this.sinceUpload = 0;
    this.fogDirty = false;
    if (!this.ctx || !this.image || !this.fogTexture) return;
    this.fog.writeTo(this.image.data);
    this.applyDrips(this.image.data);
    this.ctx.putImageData(this.image, 0, 0);
    this.fogTexture.needsUpdate = true;
  }

  /**
   * 曇りが取れた所から下へ、水が垂れた跡を描く（見た目だけ。曇りのデータ自体は変えない）。
   * 晴れた部分の下にある曇りに、細い筋状の薄れを残す。画素は上から並ぶので、下方向 = 行が増える向き。
   */
  private applyDrips(data: Uint8ClampedArray): void {
    const { cols, rows } = this.fog;
    for (let i = 0; i < cols; i++) {
      let carry = 0;
      for (let r = 0; r < rows; r++) {
        const p = (r * cols + i) * 4;
        const g = data[p + 1] / 255;
        if (g < 0.6) {
          carry = Math.max(carry, (0.6 - g) * 0.55);
          continue;
        }
        carry *= 0.86;
        if (carry > 0.03) {
          const ng = Math.round(Math.max(0.3, g - carry) * 255);
          data[p] = ng;
          data[p + 1] = ng;
          data[p + 2] = ng;
        }
      }
    }
  }
}

/**
 * 曇りの色の縦グラデーション（上がやや青く薄く、下が乳白く濃い）。
 * alphaMap の濃さではなく色味だけを変えるので、曇りのデータには影響しない。
 */
function createFogGradient(): THREE.DataTexture {
  const h = 32;
  const data = new Uint8Array(h * 4);
  for (let j = 0; j < h; j++) {
    const t = j / (h - 1); // 0 = 下端（v=0）, 1 = 上端。下端は乳白く、上端はやや青い
    data[j * 4] = Math.round(255 - t * 26);
    data[j * 4 + 1] = Math.round(255 - t * 12);
    data[j * 4 + 2] = 255;
    data[j * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, 1, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 結露の水滴テクスチャ。小さな粒と、ところどころ垂れた跡を、透明な地に白で描く。
 * 描画 API が無い環境（テスト等）では null を返し、水滴の重ね自体を省く。
 */
function createDropletTexture(): THREE.CanvasTexture | null {
  const w = 192;
  const h = 144;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.arc !== 'function' || typeof ctx.fillRect !== 'function') return null;
  // 粒
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = 0.4 + Math.random() * Math.random() * 1.8;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.1 + Math.random() * 0.3})`;
    ctx.fill();
    if (r > 1.1) {
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.35, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fill();
    }
  }
  // 垂れた跡
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h * 0.6;
    const len = 6 + Math.random() * 22;
    ctx.fillStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.1})`;
    ctx.fillRect(x, y, 1.1, len);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
