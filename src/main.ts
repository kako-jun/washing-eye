import * as THREE from 'three';
import './ui/style.css';
import { MIRROR_PLACEMENT, createStage, watchPixelRatio } from './scene/stage';
import { BATH_STEAM_EMITTER, createBath } from './scene/bath';
import { Mirror } from './scene/mirror';
import { MIRROR_LAYER } from './scene/layers';
import { createMirrorHead } from './body/head';
import { createBody } from './body/createBody';
import { createImportedBody } from './body/importedBody';
import { DEFAULT_BODY } from './body/params';
import { Foam } from './foam/foam';
import { LookController } from './input/look';
import { PointerInput, type SurfaceHit } from './input/pointer';
import { Sponge } from './input/sponge';
import { AimMarker } from './fx/aim-marker';
import { HandShowerAim, mirrorTargets, rinseTargets, waterLevel, waterSources } from './fx/water';
import { createToolBridge, createToolControl } from './tool-control';
import { Steam } from './fx/steam';
import { Shower } from './fx/shower';
import { SoundBoard, bindAudioResumeOnGesture, bindAudioToVisibility } from './fx/audio';
import { showStartScreen } from './ui/start';
import { createGameStart } from './game-start';
import { createHud, type ControlMode } from './ui/hud';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const uiRoot = document.querySelector<HTMLDivElement>('#ui')!;
const isTouch = window.matchMedia('(pointer: coarse)').matches;
const showFps = new URLSearchParams(location.search).has('fps');

const stage = createStage(canvas);
const { scene, camera, renderer } = stage;

// 体（BodyParams を差し替えれば別の体になる）
const body = createBody(DEFAULT_BODY);
scene.add(body.group);
// 持ち込みモデル（CC0 の全身モデル）が読み込めたら、見た目をそちらに差し替える。
// 手続き体は当たり判定の部品として残し、見た目だけ消す（レイは不可視のメッシュにも当たる）。
// 読み込めなければ手続き体の見た目のまま続ける。
void createImportedBody(DEFAULT_BODY)
  .then((imported) => {
    if (!imported) return;
    body.group.traverse((o) => {
      o.visible = false;
    });
    scene.add(imported.group);
  })
  .catch(() => {
    // 読み込み中の想定外の失敗でも、手続き体の見た目のまま続ける
  });
// 鏡にだけ映る抽象的な頭（一人称カメラには映らない）
scene.add(createMirrorHead(DEFAULT_BODY, MIRROR_LAYER));

// 正面の壁の鏡。スマホでは反射を小さく描き、描き直しを 1 フレームおきに間引く
const mirror = new Mirror({
  ...MIRROR_PLACEMENT,
  textureSize: isTouch ? 384 : 512,
  updateEvery: isTouch ? 2 : 1,
  multisample: isTouch ? 0 : 4,
});
scene.add(mirror.group);

// 浴槽まわり（湯面・湯面の泡・蛇口）。ゲームの状態は持たない見た目だけ
const bath = createBath();
scene.add(bath.group);

// スマホでは泡の上限を下げて軽く保つ
const foam = new Foam(isTouch ? 600 : 1000);
scene.add(foam.mesh);

const sponge = new Sponge();
scene.add(sponge.group);

// 湯気は湯の上からも立ちのぼる
const steam = new Steam(isTouch ? 60 : 84, { emitters: [BATH_STEAM_EMITTER] });
scene.add(steam.points);

// 固定シャワー: ヘッドは上に固定、視線の中心に当てる
const shower = new Shower(stage.showerHead);
scene.add(shower.group);

// 手持ちシャワー: ポインターの指す点に当てる。ヘッドは手の動きに追従させる（体なら当て先の手前、鏡なら手を前に伸ばした位置）
const handShower = new Shower(stage.showerHead, 180);
scene.add(handShower.group);
const aimMarker = new AimMarker();
scene.add(aimMarker.mesh);
/** 手持ちシャワーの水の落ちる点（水を出している間だけ当て先に追従する） */
const handAim = new HandShowerAim();

const sound = new SoundBoard();
bindAudioToVisibility(document, sound);
bindAudioResumeOnGesture(window, document, sound);
const look = new LookController();

const FOAM_RADIUS = 0.016;
let scrubSpeed = 0;
const tangent = new THREE.Vector3();
const bitangent = new THREE.Vector3();

// 道具の配線より先に作る HUD・ポインターは、この接続口から道具を読む・持ち替える
const toolBridge = createToolBridge();

// 当たり判定の対象は体と鏡（スポンジは体だけ、シャワーは体と鏡に当たる）
const pointer = new PointerInput(canvas, camera, [...body.surfaces, mirror.surface], look, {
  onScrub(hit: SurfaceHit, speed: number) {
    scrubSpeed = Math.max(scrubSpeed, speed);
    // 当たり位置の周りに少し散らして泡を置く（体表に当て直して浮かないようにする）
    foam.add(hit.point, hit.normal, FOAM_RADIUS);
    tangent.set(hit.normal.y, -hit.normal.x, 0);
    if (tangent.lengthSq() < 1e-4) tangent.set(1, 0, 0);
    tangent.normalize();
    bitangent.crossVectors(hit.normal, tangent);
    const spread = 0.022;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * spread;
    const p = hit.point
      .clone()
      .addScaledVector(tangent, Math.cos(a) * r)
      .addScaledVector(bitangent, Math.sin(a) * r)
      .addScaledVector(hit.normal, 0.05);
    const back = pointer.hitRay(p, hit.normal.clone().negate(), 0.1);
    if (back) foam.add(back.point, back.normal, FOAM_RADIUS * (0.7 + Math.random() * 0.5));
  },
  onScrubEnd() {
    scrubSpeed = 0;
  },
  onHover(hit, scrubbing) {
    sponge.setHit(hit, scrubbing);
  },
  onAim(hit, spraying) {
    aimMarker.setTarget(hit, spraying);
    handAim.track(hit, spraying);
  },
  onSpray(on) {
    handShower.setOn(on);
  },
}, toolBridge.getTool);

const hud = createHud(uiRoot, {
  showFps,
  onRecenter: () => look.recenter(),
  onTool: toolBridge.onTool,
});

const setMode = (mode: ControlMode) => hud.setMode(mode);
setMode(isTouch ? 'touch' : 'mouse');

let started = false;

// 道具の持ち替え（スポンジ／手持ちシャワー、HUD とキー 1 / 2）と固定シャワー（ボタン長押し／Space）の配線
createToolControl({
  target: window,
  doc: document,
  hud,
  pointer,
  fixedShower: shower,
  isStarted: () => started,
  bridge: toolBridge,
});

showStartScreen(
  uiRoot,
  isTouch,
  // iOS の傾き許可はこのタップの中で求める。値が届いたら傾きモードに切り替える
  createGameStart({
    sound,
    look,
    isTouch,
    onTiltActive: () => setMode('tilt'),
    onStarted: () => {
      started = true;
      hud.show();
    },
  }),
);

const onResize = () => {
  stage.resize();
  steam.setViewportHeight(renderer.domElement.height, camera.fov);
  shower.setViewportHeight(renderer.domElement.height, camera.fov);
  handShower.setViewportHeight(renderer.domElement.height, camera.fov);
};
window.addEventListener('resize', onResize);
watchPixelRatio(window, onResize);
onResize();

// 固定シャワーの狙い: 視線の中心のレイが体・鏡に当たる点。外れたら前方 1m
const center = new THREE.Vector2(0, 0);
const aimRay = new THREE.Raycaster();
const aimPoint = new THREE.Vector3();
const RINSE_RADIUS = 0.13;
/** 水が鏡に当たったとき、曇りが取れる半径（m） */
const MIRROR_CLEAR_RADIUS = 0.11;
const handHead = new THREE.Vector3();

let lastTime = -1;
let elapsed = 0;
let fpsAccum = 0;
let fpsFrames = 0;

renderer.setAnimationLoop((time: number) => {
  const dt = lastTime < 0 ? 1 / 60 : Math.min((time - lastTime) / 1000, 1 / 20);
  lastTime = time;
  elapsed += dt;

  look.update(camera, dt);
  camera.updateMatrixWorld();
  if (started) pointer.update();

  aimRay.setFromCamera(center, camera);
  const aimHit = pointer.hitRay(aimRay.ray.origin, aimRay.ray.direction, 3);
  if (aimHit) aimPoint.copy(aimHit.point);
  else aimPoint.copy(aimRay.ray.origin).addScaledVector(aimRay.ray.direction, 1);
  shower.aim(aimPoint);
  shower.update(dt, aimHit?.normal ?? null);

  // 手持ちシャワー: ヘッドは、体に当てるときは当て先から体の外側・手前に少し離した位置、
  // 鏡に当てるときは手を前に伸ばした位置（目の前やや下）
  handShower.setHead(handAim.headFrom(camera.position, handHead));
  handShower.aim(handAim.point);
  handShower.update(dt, handAim.surface ? handAim.normal : null);
  aimMarker.update(dt);

  // 泡は体に落ちる水の点を中心に流し、鏡に落ちる水はその点の曇りを取る（固定: 視線の中心、手持ち: 当て先）。
  // 水音・湯気は強い方に合わせる
  const water = waterSources(
    { flow: shower.flowLevel, hit: aimHit },
    { flow: handShower.flowLevel, aim: handAim },
  );
  for (const r of rinseTargets(water)) foam.rinse(r.point, RINSE_RADIUS, 2.6 * r.flow, dt);
  for (const m of mirrorTargets(water)) mirror.clearAt(m.point, MIRROR_CLEAR_RADIUS, m.flow, dt);
  foam.update(dt);
  bath.update(dt);
  mirror.update(dt);
  const flow = waterLevel(water);

  sponge.update(dt, elapsed);
  steam.setFlow(flow);
  steam.setIntensity(0.45 + flow * 0.25);
  steam.update(dt);

  sound.setScrub(scrubSpeed);
  sound.setWater(flow);
  sound.update();
  scrubSpeed *= Math.exp(-dt * 12);

  renderer.render(scene, camera);

  if (showFps) {
    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.5) {
      hud.setFps(fpsFrames / fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
    }
  }
});
