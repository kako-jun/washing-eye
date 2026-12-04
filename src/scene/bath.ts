import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createToonMaterial } from './toon';
import type { SteamEmitter } from '../fx/steam';

/** 浴槽の中心（洗い場の右隣）。床は y = -0.42 */
export const BATH_CENTER = new THREE.Vector3(1.08, 0, -0.3);
/** 湯面の高さ */
export const BATH_WATER_Y = 0.08;
/** 浴槽の内寸（湯面の広さ） */
const WATER_W = 0.6;
const WATER_D = 1.08;

/** 湯の上から立ちのぼる湯気の発生源（Steam へ渡す） */
export const BATH_STEAM_EMITTER: SteamEmitter = {
  x: BATH_CENTER.x,
  z: BATH_CENTER.z,
  y: BATH_WATER_Y + 0.04,
  radiusX: WATER_W * 0.42,
  radiusZ: WATER_D * 0.42,
  share: 0.45,
};

/**
 * 湯面の波の高さ（描画シェーダーと泡の浮き沈みで同じ式を使う）。
 * 引数は湯面（PlaneGeometry）のローカル座標: x はそのままローカル x、
 * localY はローカル y で、世界座標では奥行きの符号反転（-z）に対応する。
 */
export function bathWaveHeight(x: number, localY: number, t: number): number {
  return (
    Math.sin(x * 21.0 + t * 1.7) * 0.0055 +
    Math.sin(localY * 16.0 - t * 1.25) * 0.0045 +
    Math.sin((x + localY) * 9.0 + t * 0.6) * 0.003
  );
}

export interface Bath {
  group: THREE.Group;
  update(dt: number): void;
}

/**
 * 浴槽まわり一式。丸みのある浴槽、ゆらぐ湯面（シェーダー）、湯面の泡、蛇口、湯の上の明かり。
 * ゲームの状態は持たない（見た目だけ）。湯面の泡は時間で生まれては消える。
 */
export function createBath(): Bath {
  const group = new THREE.Group();
  const cx = BATH_CENTER.x;
  const cz = BATH_CENTER.z;

  // 浴槽本体（角を丸めた箱）。湯面より下で止め、上は内壁で受ける（中身の詰まった箱にすると上面が湯を隠すため）
  const tubMat = createToonMaterial({ color: 0xe3f0f3, rimStrength: 0.18 });
  const tub = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.44, 1.2, 3, 0.055), tubMat);
  tub.position.set(cx, -0.42 + 0.22, cz);
  group.add(tub);

  // 内壁（湯面の縁から本体の天面までをつなぐ 4 枚）
  const innerWallMat = createToonMaterial({ color: 0xdceef2, rimStrength: 0.05 });
  const sideWallGeo = new THREE.BoxGeometry(0.04, 0.16, WATER_D + 0.02);
  for (const sx of [-1, 1]) {
    const w = new THREE.Mesh(sideWallGeo, innerWallMat);
    w.position.set(cx + sx * (WATER_W / 2 + 0.02), 0.09, cz);
    group.add(w);
  }
  const endWallGeo = new THREE.BoxGeometry(WATER_W, 0.16, 0.04);
  for (const sz of [-1, 1]) {
    const w = new THREE.Mesh(endWallGeo, innerWallMat);
    w.position.set(cx, 0.09, cz + sz * (WATER_D / 2 + 0.02));
    group.add(w);
  }

  // 側面の帯（白い側面がのっぺりしないよう、上部に細い水色の帯を回す）
  const band = new THREE.Mesh(
    new RoundedBoxGeometry(0.735, 0.05, 1.215, 2, 0.02),
    createToonMaterial({ color: 0xa9ccd8, rimStrength: 0.1 }),
  );
  band.position.set(cx, -0.06, cz);
  group.add(band);

  // 内側の深み（湯面の下に沈む濃い水色。湯の深さに見せる）
  const inner = new THREE.Mesh(
    new THREE.BoxGeometry(WATER_W + 0.02, 0.3, WATER_D + 0.02),
    createToonMaterial({ color: 0x35748c, rimStrength: 0 }),
  );
  inner.position.set(cx, 0.03 - 0.15, cz);
  group.add(inner);

  // 縁（桧っぽい明るい木の框）。4 本の丸角バー
  const rimMat = createToonMaterial({ color: 0xdcbc8f, rimStrength: 0.22 });
  const rimY = 0.165;
  const sideGeo = new RoundedBoxGeometry(0.07, 0.04, 1.27, 2, 0.015);
  for (const sx of [-1, 1]) {
    const bar = new THREE.Mesh(sideGeo, rimMat);
    bar.position.set(cx + sx * 0.345, rimY, cz);
    group.add(bar);
  }
  const endGeo = new RoundedBoxGeometry(0.76, 0.04, 0.07, 2, 0.015);
  for (const sz of [-1, 1]) {
    const bar = new THREE.Mesh(endGeo, rimMat);
    bar.position.set(cx, rimY, cz + sz * 0.6);
    group.add(bar);
  }

  // 蛇口（湯を張る側の端に、縦管＋吐水口＋ハンドル）
  const fixtureMat = createToonMaterial({ color: 0x9fb4bd, rimStrength: 0.3 });
  const faucet = new THREE.Group();
  const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 10), fixtureMat);
  riser.position.set(0, 0.12, 0);
  faucet.add(riser);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.17, 10), fixtureMat);
  spout.rotation.x = Math.PI / 2;
  spout.position.set(0, 0.235, 0.075);
  faucet.add(spout);
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.014, 0.035, 10), fixtureMat);
  tip.position.set(0, 0.22, 0.155);
  faucet.add(tip);
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.018, 12), fixtureMat);
  knob.position.set(0, 0.26, -0.03);
  faucet.add(knob);
  faucet.position.set(cx, rimY, cz - 0.6);
  group.add(faucet);

  // 湯面
  const waterUniforms = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color(0x2f7f9d) },
    uShallow: { value: new THREE.Color(0xa8ddef) },
  };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vLocal;
      varying float vWave;
      float waveH(vec2 p, float t) {
        return sin(p.x * 21.0 + t * 1.7) * 0.0055
             + sin(p.y * 16.0 - t * 1.25) * 0.0045
             + sin((p.x + p.y) * 9.0 + t * 0.6) * 0.003;
      }
      void main() {
        vLocal = position.xy;
        vec3 pos = position;
        float h = waveH(position.xy, uTime);
        // 蛇口の下の滴り波紋
        vec2 drip = vec2(0.0, 0.44);
        float d = length(position.xy - drip);
        h += sin(d * 55.0 - uTime * 3.2) * exp(-d * 4.5) * 0.0035;
        pos.z += h;
        vWave = h;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      varying vec2 vLocal;
      varying float vWave;
      void main() {
        // 波の高さをトゥーンの段にする
        float band = smoothstep(-0.004, 0.009, vWave);
        vec3 col = mix(uDeep, uShallow, 0.35 + band * 0.5);
        // ゆらぐ光の縞（湯の表面のきらめき）
        float ca = sin((vLocal.x + vLocal.y) * 85.0 + uTime * 1.9)
                 * sin((vLocal.x - vLocal.y) * 64.0 - uTime * 1.4);
        col += vec3(1.0, 0.98, 0.92) * pow(max(ca, 0.0), 3.0) * 0.16;
        // ゆっくり広がる輪（湯の揺れ）
        float ring = sin(length(vLocal) * 34.0 - uTime * 1.1);
        col += vec3(0.9, 0.97, 1.0) * smoothstep(0.92, 1.0, ring) * 0.10;
        // 縁に寄せる白み（泡だまりの下地）
        vec2 e = abs(vLocal) / vec2(${WATER_W / 2}, ${WATER_D / 2});
        float edge = smoothstep(0.86, 1.0, max(e.x, e.y));
        col = mix(col, vec3(0.96, 0.99, 1.0), edge * 0.35);
        gl_FragColor = vec4(col, 0.9);
      }
    `,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WATER_W, WATER_D, 26, 44), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(cx, BATH_WATER_Y, cz);
  group.add(water);

  // 湯の上の明かり（湯面と湯気をほんのり暖かく照らす）
  const glow = new THREE.PointLight(0xffe2b0, 0.4, 3.2, 1.6);
  glow.position.set(cx, 1.35, cz);
  group.add(glow);

  // 湯面の泡
  const foam = createBathFoam();
  group.add(foam.mesh);

  let t = 0;
  return {
    group,
    update(dt: number) {
      t += dt;
      waterUniforms.uTime.value = t;
      foam.update(t, dt);
    },
  };
}

interface FoamBit {
  x: number;
  z: number;
  scale: number;
  phase: number;
  age: number;
  life: number;
}

/** 湯面に浮かぶ泡。縁と数か所の塊に集まり、波に揺れながら生まれては消える */
function createBathFoam(count = 110) {
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const mat = createToonMaterial({ color: 0xf6fcff, rimColor: 0xffffff, rimStrength: 0.5 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.raycast = () => {};

  const bits: FoamBit[] = [];
  const dummy = new THREE.Object3D();
  const spawn = (b: FoamBit) => {
    const r = Math.random();
    if (r < 0.55) {
      // 縁寄り
      const side = Math.floor(Math.random() * 4);
      const along = (Math.random() * 2 - 1) * 0.92;
      if (side === 0) { b.x = -WATER_W / 2 + 0.02 + Math.random() * 0.05; b.z = along * WATER_D / 2; }
      else if (side === 1) { b.x = WATER_W / 2 - 0.02 - Math.random() * 0.05; b.z = along * WATER_D / 2; }
      else if (side === 2) { b.z = -WATER_D / 2 + 0.02 + Math.random() * 0.05; b.x = along * WATER_W / 2; }
      else { b.z = WATER_D / 2 - 0.02 - Math.random() * 0.05; b.x = along * WATER_W / 2; }
    } else {
      // 塊（2〜3 か所の中心のまわり）
      const patch = PATCHES[Math.floor(Math.random() * PATCHES.length)];
      b.x = patch[0] + (Math.random() * 2 - 1) * 0.09;
      b.z = patch[1] + (Math.random() * 2 - 1) * 0.16;
    }
    b.scale = 0.008 + Math.random() * 0.02;
    b.phase = Math.random() * Math.PI * 2;
    b.life = 7 + Math.random() * 9;
    b.age = Math.random() * b.life; // 最初から散らしておく
  };
  for (let i = 0; i < count; i++) {
    const b: FoamBit = { x: 0, z: 0, scale: 0.01, phase: 0, age: 0, life: 10 };
    spawn(b);
    bits.push(b);
  }

  return {
    mesh,
    update(t: number, dt: number) {
      for (let i = 0; i < bits.length; i++) {
        const b = bits[i];
        b.age += dt;
        if (b.age >= b.life) {
          spawn(b);
          b.age = 0;
        }
        const grow = Math.min(1, b.age * 1.5) * Math.min(1, (b.life - b.age) * 0.8 + 0.15);
        const s = b.scale * grow * (1 + Math.sin(t * 0.9 + b.phase) * 0.07);
        const wx = BATH_CENTER.x + b.x;
        const wz = BATH_CENTER.z + b.z;
        dummy.position.set(
          wx + Math.sin(t * 0.12 + b.phase) * 0.008,
          // 波シェーダーの局所座標（y が奥行きの逆向き）に合わせて泡を浮き沈みさせる
          BATH_WATER_Y + bathWaveHeight(b.x, -b.z, t) * 0.8 + s * 0.35,
          wz + Math.cos(t * 0.1 + b.phase * 1.3) * 0.008,
        );
        dummy.rotation.set(0, b.phase, 0);
        dummy.scale.set(s, s * 0.62, s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

const PATCHES: [number, number][] = [
  [-0.12, -0.25],
  [0.14, 0.1],
  [-0.05, 0.35],
];
