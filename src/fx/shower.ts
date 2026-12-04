import * as THREE from 'three';
import { VIEW_ONLY_LAYER } from '../scene/layers';

/** 水筋の色。明るい壁の前でも見えるよう、少し深い水色 */
export const WATER_STREAK_COLOR = 0x8ec7e0;

/**
 * シャワーの水。シャワーヘッドから狙った点へ向かう細い水筋（線分）と、当たった所のしぶき。
 * ヘッドの位置と狙い点は外から与える（固定シャワーはヘッド固定・視線の先、手持ちシャワーはどちらも手の動きに追従）。
 */
export class Shower {
  readonly group = new THREE.Group();
  private readonly n: number;
  private readonly head: THREE.Vector3;
  private readonly target = new THREE.Vector3();
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  /** 水滴ごとの到達距離（ここを越えたら当たったとみなす） */
  private readonly reach: Float32Array;
  private readonly lines: Float32Array;
  private readonly lineGeo: THREE.BufferGeometry;
  private readonly lineMat: THREE.LineBasicMaterial;
  private readonly splash: THREE.Points;
  private readonly splashPos: Float32Array;
  private readonly splashVel: Float32Array;
  private readonly splashLife: Float32Array;
  /** 粒の大きさ（m）と濃さの元。しぶきの水滴と、跳ね返りの霧で変える */
  private readonly splashSize: Float32Array;
  private readonly splashBaseAlpha: Float32Array;
  private readonly splashAlpha: Float32Array;
  /** 重力の効き具合（霧は弱く、水滴はそのまま） */
  private readonly splashGrav: Float32Array;
  private readonly splashMat: THREE.ShaderMaterial;
  /** 着水点に広がる波紋の輪（使い回し） */
  private readonly rings: { mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; age: number; life: number }[] = [];
  private ringTimer = 0;
  private on = false;
  private respawnPending = false;
  /** 0〜1。出始め・止め際をなめらかにする */
  private flow = 0;
  private readonly tmp = new THREE.Vector3();

  constructor(head: THREE.Vector3, count = 260) {
    this.head = head.clone();
    this.n = count;
    this.p = new Float32Array(count * 3);
    this.v = new Float32Array(count * 3);
    this.reach = new Float32Array(count);
    this.lines = new Float32Array(count * 6);
    this.lineGeo = new THREE.BufferGeometry();
    this.lineGeo.setAttribute('position', new THREE.BufferAttribute(this.lines, 3));
    this.lineMat = new THREE.LineBasicMaterial({
      color: WATER_STREAK_COLOR,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const streaks = new THREE.LineSegments(this.lineGeo, this.lineMat);
    streaks.frustumCulled = false;
    this.group.add(streaks);

    const sn = 150;
    this.splashPos = new Float32Array(sn * 3);
    this.splashVel = new Float32Array(sn * 3);
    this.splashLife = new Float32Array(sn);
    this.splashSize = new Float32Array(sn);
    this.splashBaseAlpha = new Float32Array(sn);
    this.splashAlpha = new Float32Array(sn);
    this.splashGrav = new Float32Array(sn).fill(1);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.splashPos, 3));
    sg.setAttribute('aSize', new THREE.BufferAttribute(this.splashSize, 1));
    sg.setAttribute('aAlpha', new THREE.BufferAttribute(this.splashAlpha, 1));
    this.splashMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color(0xd8f2fd) },
        uScale: { value: 900 },
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.05, -mv.z);
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          float a = smoothstep(1.0, 0.3, d);
          gl_FragColor = vec4(uColor, a * vAlpha * uOpacity);
        }
      `,
    });
    this.splash = new THREE.Points(sg, this.splashMat);
    this.splash.frustumCulled = false;
    // しぶきの粒の大きさは画面の高さ基準なので、小さな描画先の鏡の反射には描かない
    this.splash.layers.set(VIEW_ONLY_LAYER);
    this.group.add(this.splash);

    // 着水点の波紋（輪を使い回す）
    const ringGeo = new THREE.RingGeometry(0.4, 0.5, 40);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xdff4ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.raycast = () => {};
      mesh.renderOrder = 2;
      this.rings.push({ mesh, age: 1, life: 0.55 });
      this.group.add(mesh);
    }

    for (let i = 0; i < count; i++) this.spawn(i, Math.random());
  }

  /** 画面の高さ（ピクセル）に合わせてしぶきの粒の大きさを決める */
  setViewportHeight(h: number, fovDeg: number): void {
    this.splashMat.uniforms.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  setOn(on: boolean): void {
    // 止まっていた状態から出すときは、前の位置へ向かっていた古い水滴を今のヘッド・狙い点から出し直す
    if (on && !this.on && this.flow < 0.05) this.respawnPending = true;
    // 出し直す前に止めたら、出し直しの予約も取り消す（止まったまま次に出すときに改めて予約する）
    if (!on) this.respawnPending = false;
    this.on = on;
  }

  get flowLevel(): number {
    return this.flow;
  }

  /** 水の当たる点 */
  aim(point: THREE.Vector3): void {
    this.target.copy(point);
  }

  /** シャワーヘッドの位置（手持ちシャワーで、手の動きに合わせて動かす） */
  setHead(point: THREE.Vector3): void {
    this.head.copy(point);
  }

  update(dt: number, hitNormal: THREE.Vector3 | null): void {
    const k = 1 - Math.exp(-dt * (this.on ? 6 : 4));
    this.flow += ((this.on ? 1 : 0) - this.flow) * k;
    this.lineMat.opacity = 0.55 * this.flow;
    this.splashMat.uniforms.uOpacity.value = this.flow;
    this.group.visible = this.flow > 0.01;
    if (!this.group.visible) return;
    if (this.respawnPending) {
      this.respawnPending = false;
      for (let i = 0; i < this.n; i++) this.spawn(i, Math.random());
    }

    const g = -4.5;
    for (let i = 0; i < this.n; i++) {
      const o = i * 3;
      this.v[o + 1] += g * dt;
      this.p[o] += this.v[o] * dt;
      this.p[o + 1] += this.v[o + 1] * dt;
      this.p[o + 2] += this.v[o + 2] * dt;
      // 狙い点を越えたら新しい水滴にする
      this.tmp.set(this.p[o], this.p[o + 1], this.p[o + 2]);
      if (this.tmp.distanceTo(this.head) > this.reach[i] || this.p[o + 1] < -0.42) {
        this.emitSplash(this.tmp, hitNormal);
        this.spawn(i, 0);
      }
      const l = i * 6;
      const len = 0.012;
      this.lines[l] = this.p[o];
      this.lines[l + 1] = this.p[o + 1];
      this.lines[l + 2] = this.p[o + 2];
      this.lines[l + 3] = this.p[o] - this.v[o] * len;
      this.lines[l + 4] = this.p[o + 1] - this.v[o + 1] * len;
      this.lines[l + 5] = this.p[o + 2] - this.v[o + 2] * len;
    }
    this.lineGeo.attributes.position.needsUpdate = true;

    for (let i = 0; i < this.splashLife.length; i++) {
      if (this.splashLife[i] <= 0) {
        this.splashPos[i * 3 + 1] = -100;
        this.splashAlpha[i] = 0;
        continue;
      }
      // 霧はゆっくり、水滴は速く消える
      this.splashLife[i] -= dt * (this.splashGrav[i] < 0.5 ? 1.1 : 2.5);
      this.splashVel[i * 3 + 1] += g * this.splashGrav[i] * dt;
      for (let a = 0; a < 3; a++) this.splashPos[i * 3 + a] += this.splashVel[i * 3 + a] * dt;
      const life = Math.max(0, this.splashLife[i]);
      // 出た直後にふわっと現れ、消え際は薄くなる
      this.splashAlpha[i] =
        this.splashBaseAlpha[i] * Math.min(1, (1 - life) * 6 + 0.2) * Math.pow(life, 0.7);
    }
    this.splash.geometry.attributes.position.needsUpdate = true;
    this.splash.geometry.attributes.aAlpha.needsUpdate = true;
    this.splash.geometry.attributes.aSize.needsUpdate = true;

    // 着水点に波紋を広げる（当てている間だけ、間隔をあけて）
    if (this.flow > 0.25 && hitNormal) {
      this.ringTimer -= dt;
      if (this.ringTimer <= 0) {
        this.ringTimer = 0.09;
        const ring = this.rings.find((r) => r.age >= r.life) ?? this.rings[0];
        ring.age = 0;
        ring.mesh.visible = true;
        ring.mesh.position.copy(this.target).addScaledVector(hitNormal, 0.006);
        ring.mesh.quaternion.setFromUnitVectors(Z_AXIS, hitNormal);
      }
    }
    for (const ring of this.rings) {
      if (ring.age >= ring.life) {
        ring.mesh.visible = false;
        continue;
      }
      ring.age += dt;
      const kk = Math.min(1, ring.age / ring.life);
      const s = 0.03 + 0.14 * (1 - Math.pow(1 - kk, 2));
      ring.mesh.scale.setScalar(s);
      ring.mesh.material.opacity = 0.45 * (1 - kk) * this.flow;
    }
  }

  private spawn(i: number, progress: number): void {
    // 散水板から少しずつ角度をばらして狙い点へ放つ
    const dir = this.tmp.subVectors(this.target, this.head);
    const dist = dir.length();
    dir.normalize();
    const spread = 0.09;
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();
    const speed = 3.2 + Math.random() * 0.6;
    // 重力で落ちる分を少し上向きに補正する
    const tFlight = dist / speed;
    const o = i * 3;
    this.v[o] = dir.x * speed;
    this.v[o + 1] = dir.y * speed + 0.5 * 4.5 * tFlight;
    this.v[o + 2] = dir.z * speed;
    const t = progress * tFlight;
    this.p[o] = this.head.x + this.v[o] * t;
    this.p[o + 1] = this.head.y + this.v[o + 1] * t - 2.25 * t * t;
    this.p[o + 2] = this.head.z + this.v[o + 2] * t;
    this.reach[i] = dist * (0.97 + Math.random() * 0.06);
  }

  private splashCursor = 0;
  private emitSplash(at: THREE.Vector3, normal: THREE.Vector3 | null): void {
    if (Math.random() > 0.35 * this.flow) return;
    const i = this.splashCursor;
    this.splashCursor = (this.splashCursor + 1) % this.splashLife.length;
    this.splashPos.set([at.x, at.y, at.z], i * 3);
    const nx = normal?.x ?? 0;
    const ny = normal?.y ?? 1;
    const nz = normal?.z ?? 0;
    if (Math.random() < 0.22) {
      // 跳ね返りの霧: 大きく薄い粒が、法線方向へゆっくり広がる
      this.splashSize[i] = 0.05 + Math.random() * 0.05;
      this.splashBaseAlpha[i] = 0.13;
      this.splashGrav[i] = 0.12;
      this.splashVel[i * 3] = nx * 0.16 + (Math.random() - 0.5) * 0.12;
      this.splashVel[i * 3 + 1] = ny * 0.16 + Math.random() * 0.08;
      this.splashVel[i * 3 + 2] = nz * 0.16 + (Math.random() - 0.5) * 0.12;
    } else {
      // 水滴: 小さく濃い粒が、法線方向へ跳ねて落ちる
      this.splashSize[i] = 0.008 + Math.random() * 0.009;
      this.splashBaseAlpha[i] = 0.85;
      this.splashGrav[i] = 1;
      this.splashVel[i * 3] = nx * 0.5 + (Math.random() - 0.5) * 0.6;
      this.splashVel[i * 3 + 1] = ny * 0.5 + Math.random() * 0.5;
      this.splashVel[i * 3 + 2] = nz * 0.5 + (Math.random() - 0.5) * 0.6;
    }
    this.splashLife[i] = 1;
  }
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);
