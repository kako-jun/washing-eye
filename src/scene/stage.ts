import * as THREE from 'three';
import { createToonMaterial, getGradientMap } from './toon';
import { setupFirstPersonLayers } from './layers';

export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** シャワーヘッドの位置（壁の前方上） */
  showerHead: THREE.Vector3;
  resize(): void;
}

/** 描画解像度の倍率の上限 */
export const MAX_PIXEL_RATIO = 2;

/** 背景とフォグの色。明るい浴室の、湯気でかすんだ白（わずかに青みのある清潔な白） */
export const BACKGROUND = new THREE.Color(0xe4eef0);
/** 一人称の目の位置（腰掛けた状態の頭の中） */
export const EYE_POSITION = new THREE.Vector3(0, 0.8, -0.03);

/** 壁のタイルの色（清潔な青みのある白） */
export const WALL_COLOR = 0xe7f1f3;

/** 正面の壁の鏡の位置と大きさ（鏡は +Z を向く。目の高さで、少し見上げると自分が映る） */
export const MIRROR_PLACEMENT = {
  center: new THREE.Vector3(0, 0.95, -1.145),
  width: 0.8,
  height: 0.62,
};

/**
 * 一人称カメラ。目の位置に置き、一人称だけの効果（湯気・水しぶき）を描き、鏡だけのもの（頭）は描かない。
 */
export function createFirstPersonCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(70, 1, 0.03, 30);
  setupFirstPersonLayers(camera);
  camera.position.copy(EYE_POSITION);
  return camera;
}

/** 浴室の床・壁・腰掛けと、柔らかいライト一式を組む */
export function createStage(canvas: HTMLCanvasElement): Stage {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = BACKGROUND;
  scene.fog = new THREE.Fog(BACKGROUND, 2.2, 7.5);

  const camera = createFirstPersonCamera();

  // ライト: 明るく柔らかい環境光 + 窓から差すような暖かい主光 + 暖色の補助
  // + カメラ側からの冷色フィル（体の前面が潰れず、セル影の段が読めるようにする）
  scene.add(new THREE.HemisphereLight(0xf4fbff, 0xb7c7cd, 1.15));
  const key = new THREE.DirectionalLight(0xffe1b8, 1.7);
  key.position.set(-1.6, 2.2, -0.2);
  scene.add(key);
  const warm = new THREE.PointLight(0xffd2a8, 0.5, 4, 1.5);
  warm.position.set(0.8, 1.4, 0.4);
  scene.add(warm);
  const fill = new THREE.DirectionalLight(0xcfe4ff, 0.5);
  fill.position.set(0.6, 0.5, 2.5);
  scene.add(fill);

  // 床（タイルの目地と、タイルごとのわずかな色の違い）
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshToonMaterial({
      color: 0xd6e6ea,
      map: createFloorTexture(),
      gradientMap: getGradientMap(),
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.42;
  scene.add(floor);

  // 正面の壁（目地を入れたタイル）
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 4),
    new THREE.MeshToonMaterial({
      color: WALL_COLOR,
      map: createTileTexture(),
      gradientMap: getGradientMap(),
    }),
  );
  wall.position.set(0, 1.2, -1.15);
  scene.add(wall);

  // 正面の壁の腰壁帯（下半分を一段濃い水色にして、壁に上下の区切りを作る）
  const wainscot = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 0.62),
    createToonMaterial({ color: 0xa9ccd8, rimStrength: 0 }),
  );
  wainscot.position.set(0, 0.02, -1.148);
  scene.add(wainscot);
  const wainscotLine = new THREE.Mesh(
    new THREE.PlaneGeometry(6, 0.028),
    createToonMaterial({ color: 0x7ba7b8, rimStrength: 0 }),
  );
  wainscotLine.position.set(0, 0.345, -1.147);
  scene.add(wainscotLine);

  // 側壁・後ろの壁・天井（振り向いたときに void ではなく浴室が続いて見えるように）
  const sideWallMat = new THREE.MeshToonMaterial({
    color: WALL_COLOR,
    map: createTileTexture(10, 6),
    gradientMap: getGradientMap(),
  });
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(7, 4), sideWallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-2.0, 1.2, 0.2);
  scene.add(leftWall);
  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(7, 4), sideWallMat);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(2.3, 1.2, 0.2);
  scene.add(rightWall);
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(7, 4), sideWallMat);
  backWall.rotation.y = Math.PI;
  backWall.position.set(0, 1.2, 2.2);
  scene.add(backWall);
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    createToonMaterial({ color: 0xe2ecee, rimStrength: 0 }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 2.4;
  scene.add(ceiling);

  // 左の壁の窓（曇りガラスの向こうの明かり）
  const windowGroup = new THREE.Group();
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.68, 0.88),
    new THREE.MeshBasicMaterial({ color: 0xf2fafe }),
  );
  glass.rotation.y = Math.PI / 2;
  windowGroup.add(glass);
  const winFrameMat = createToonMaterial({ color: 0x8aa1a9, rimStrength: 0.2 });
  // [位置y, 位置z, 高さ, 幅]。窓は壁面（y-z 平面）に沿う
  const winBars: [number, number, number, number][] = [
    [0.46, 0, 0.04, 0.76], // 上枠
    [-0.46, 0, 0.04, 0.76], // 下枠
    [0, 0.36, 0.96, 0.04], // 横枠
    [0, -0.36, 0.96, 0.04],
    [0, 0, 0.03, 0.72], // 中桟（横）
    [0, 0, 0.9, 0.03], // 中桟（縦）
  ];
  for (const [y, z, h, w] of winBars) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, h, w), winFrameMat);
    bar.position.set(0.01, y, z);
    windowGroup.add(bar);
  }
  windowGroup.position.set(-1.98, 1.55, -0.5);
  scene.add(windowGroup);

  // 鏡の脇の棚とボトル
  const shelf = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.022, 0.13),
    createToonMaterial({ color: 0x8aa1a9, rimStrength: 0.2 }),
  );
  shelf.position.set(0.68, 0.52, -1.08);
  scene.add(shelf);
  const bottleCols = [0xf7f2e7, 0xf3c9d6, 0xbcd9ea];
  bottleCols.forEach((col, i) => {
    const bottle = new THREE.Group();
    const bMat = createToonMaterial({ color: col, rimStrength: 0.3 });
    const bodyB = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.029, 0.105, 14), bMat);
    bodyB.position.y = 0.0525;
    bottle.add(bodyB);
    const pump = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.035, 8), bMat);
    pump.position.y = 0.122;
    bottle.add(pump);
    const nozzle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.01, 0.012), bMat);
    nozzle.position.set(0.014, 0.138, 0);
    bottle.add(nozzle);
    bottle.position.set(0.58 + i * 0.1, 0.531, -1.08);
    scene.add(bottle);
  });

  // 手桶（腰掛けの脇の床）
  const bucketMat = createToonMaterial({ color: 0x8fc3cf, rimStrength: 0.25 });
  const bucket = new THREE.Group();
  // 壁だけ両面にする（開いた円柱なので内側も見える）。底・縁と共有する bucketMat には
  // 効かせないよう、壁専用のマテリアルを用意する
  const bucketWallMat = createToonMaterial({ color: 0x8fc3cf, rimStrength: 0.25 });
  bucketWallMat.side = THREE.DoubleSide;
  const bucketWall = new THREE.Mesh(
    new THREE.CylinderGeometry(0.115, 0.092, 0.11, 20, 1, true),
    bucketWallMat,
  );
  bucket.add(bucketWall);
  const bucketBottom = new THREE.Mesh(new THREE.CircleGeometry(0.092, 20), bucketMat);
  bucketBottom.rotation.x = -Math.PI / 2;
  bucketBottom.position.y = -0.054;
  bucket.add(bucketBottom);
  const bucketRim = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.007, 8, 24), bucketMat);
  bucketRim.rotation.x = Math.PI / 2;
  bucketRim.position.y = 0.055;
  bucket.add(bucketRim);
  bucket.position.set(-0.55, -0.365, -0.52);
  scene.add(bucket);

  // シャワーヘッドと配管
  const showerHead = new THREE.Vector3(0.32, 1.55, -1.0);
  const fixtureMat = createToonMaterial({ color: 0x9fb4bd, rimStrength: 0.25 });
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.05, 20), fixtureMat);
  head.position.copy(showerHead);
  head.rotation.x = Math.PI / 2.6;
  scene.add(head);
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 8), fixtureMat);
  pipe.position.set(showerHead.x, showerHead.y + 0.04, showerHead.z - 0.08);
  pipe.rotation.x = Math.PI / 2;
  scene.add(pipe);

  // 腰掛け
  const stool = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.17, 0.4, 28),
    createToonMaterial({ color: 0x8fc3cf, rimStrength: 0.2 }),
  );
  stool.position.set(0, -0.22, 0.02);
  scene.add(stool);

  const resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // 高密度画面（スマホ等）でも描画が重くなりすぎないよう 2 倍までに抑える。拡大率の変化にも追従する
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 縦長画面では水平方向の視野が狭くなりすぎないよう広げる
    camera.fov = w < h ? 82 : 70;
    camera.updateProjectionMatrix();
  };
  resize();

  return { scene, camera, renderer, showerHead, resize };
}

/**
 * 画面の拡大率（devicePixelRatio）の変化を見張る。別の解像度のモニタへウィンドウを移したときなど、
 * resize が来ない変化にも追従するため、今の倍率に一致する resolution のメディアクエリが外れたら知らせる。
 * 戻り値は見張りをやめる関数。
 */
export function watchPixelRatio(
  win: Pick<Window, 'devicePixelRatio' | 'matchMedia'>,
  onChange: () => void,
): () => void {
  let mq: MediaQueryList | null = null;
  const listen = () => {
    mq = win.matchMedia(`(resolution: ${win.devicePixelRatio || 1}dppx)`);
    mq.addEventListener('change', handle, { once: true });
  };
  const handle = () => {
    onChange();
    listen(); // 新しい倍率で見張り直す
  };
  listen();
  return () => mq?.removeEventListener('change', handle);
}

function createTileTexture(repeatX = 12, repeatY = 8): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f6fbfc';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#b7ccd6';
  g.lineWidth = 6;
  g.strokeRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  return tex;
}

/** 床のタイル。1 枚のキャンバスに 2×2 枚を描き、タイルごとにわずかに色を変える */
function createFloorTexture(): THREE.CanvasTexture {
  const size = 256;
  const half = size / 2;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const shades = ['#eef5f6', '#e7f0f2', '#eaf2f4', '#ecf4f5'];
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      g.fillStyle = shades[j * 2 + i];
      g.fillRect(i * half, j * half, half, half);
    }
  }
  g.strokeStyle = '#a9c3cc';
  g.lineWidth = 5;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) g.strokeRect(i * half, j * half, half, half);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.anisotropy = 4;
  return tex;
}
