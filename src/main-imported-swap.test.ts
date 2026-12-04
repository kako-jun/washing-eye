// @vitest-environment jsdom
// @ts-expect-error テスト専用にモデルファイルを直読みする
import { readFileSync } from 'node:fs';
// @ts-expect-error テスト専用に未処理 reject の検知で使う
import process from 'node:process';
// @ts-expect-error 同上
import { resolve } from 'node:path';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * main.ts の「持ち込みモデルが読み込めたら見た目を差し替える」配線だけを確かめる。
 * 描画まわり（stage／鏡／湯気など）は代わりにし、体と持ち込みモデルの読み込みは本物を使う。
 */
const hoisted = vi.hoisted(() => ({
  scene: null as THREE.Scene | null,
  rejectImported: false,
}));

// 持ち込みモデルは本物を使うが、reject 経路のテストのために「想定外の例外で reject する」
// 切り替えだけ差し込めるようにする（通常時は本物へそのまま委譲する）
vi.mock('./body/importedBody', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./body/importedBody')>();
  return {
    ...actual,
    createImportedBody: (
      ...args: Parameters<typeof actual.createImportedBody>
    ): Promise<import('./body/importedBody').ImportedBody | null> =>
      hoisted.rejectImported
        ? Promise.reject(new Error('想定外の失敗（テスト用）'))
        : actual.createImportedBody(...args),
  };
});

vi.mock('./scene/stage', async () => {
  const T = await import('three');
  return {
    MIRROR_PLACEMENT: { center: new T.Vector3(0, 0.95, -1.145), width: 0.8, height: 0.62 },
    createStage: () => {
      const scene = new T.Scene();
      hoisted.scene = scene;
      return {
        scene,
        camera: new T.PerspectiveCamera(),
        renderer: {
          domElement: document.createElement('canvas'),
          setAnimationLoop: () => {},
        },
        showerHead: new T.Vector3(0.32, 1.55, -1.0),
        resize: () => {},
      };
    },
    watchPixelRatio: () => () => {},
  };
});

vi.mock('./scene/mirror', async () => {
  const T = await import('three');
  class Mirror {
    group = new T.Group();
    surface = new T.Mesh(new T.PlaneGeometry(0.8, 0.62));
    clearAt() {}
    update() {}
    dispose() {}
  }
  return { Mirror };
});

vi.mock('./scene/bath', async () => {
  const T = await import('three');
  return {
    BATH_STEAM_EMITTER: { x: 0, z: 0, y: 0, radiusX: 0, radiusZ: 0, share: 0 },
    createBath: () => ({ group: new T.Group(), update: () => {} }),
  };
});

vi.mock('./fx/steam', async () => {
  const T = await import('three');
  class Steam {
    points = new T.Group();
    setViewportHeight() {}
    setFlow() {}
    setIntensity() {}
    update() {}
  }
  return { Steam };
});

vi.mock('./fx/shower', async () => {
  const T = await import('three');
  class Shower {
    group = new T.Group();
    flowLevel = 0;
    aim() {}
    setHead() {}
    setOn() {}
    setViewportHeight() {}
    update() {}
  }
  return { Shower };
});

vi.mock('./input/look', () => ({
  LookController: class {
    update() {}
    recenter() {}
  },
}));

vi.mock('./input/pointer', () => ({
  PointerInput: class {
    hitRay() {
      return null;
    }
    update() {}
  },
}));

vi.mock('./input/sponge', async () => {
  const T = await import('three');
  class Sponge {
    group = new T.Group();
    setHit() {}
    update() {}
  }
  return { Sponge };
});

vi.mock('./fx/aim-marker', async () => {
  const T = await import('three');
  class AimMarker {
    mesh = new T.Mesh();
    setTarget() {}
    update() {}
  }
  return { AimMarker };
});

vi.mock('./fx/water', async () => {
  const T = await import('three');
  class HandShowerAim {
    point = new T.Vector3();
    normal = new T.Vector3(0, 1, 0);
    surface = null;
    track() {}
    headFrom(_camera: unknown, out: import('three').Vector3) {
      return out;
    }
  }
  return {
    HandShowerAim,
    waterSources: () => [],
    rinseTargets: () => [],
    mirrorTargets: () => [],
    waterLevel: () => 0,
  };
});

vi.mock('./fx/audio', () => ({
  SoundBoard: class {
    setScrub() {}
    setWater() {}
    update() {}
  },
  bindAudioResumeOnGesture: () => {},
  bindAudioToVisibility: () => {},
}));

vi.mock('./tool-control', () => ({
  createToolBridge: () => ({ getTool: () => 'sponge', onTool: () => {} }),
  createToolControl: () => {},
}));

vi.mock('./ui/start', () => ({ showStartScreen: () => {} }));
vi.mock('./game-start', () => ({ createGameStart: () => () => Promise.resolve() }));
vi.mock('./ui/hud', () => ({
  createHud: () => ({ setMode: () => {}, show: () => {}, setFps: () => {} }),
}));

// jsdom 環境では import.meta.url が file:// でないため、作業ディレクトリ（プロジェクトルート）相対で解決する
const GLB_PATH = resolve('public/models/superhero-male.glb');

describe('main.ts のモデル差し替え', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<canvas id="view"></canvas><div id="ui"></div>';
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as never;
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
    // FileLoader が相対 URL で new Request() を作るので、絶対 URL に解決する Request に差し替える
    const RealRequest = globalThis.Request;
    vi.stubGlobal(
      'Request',
      class extends RealRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(
            typeof input === 'string' ? new URL(input, 'http://localhost/').href : input,
            init,
          );
        }
      },
    );
    const buf = readFileSync(GLB_PATH);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(buf), { status: 200 })),
    );
    await import('./main');
  });

  it('読込が完了すると差し替えは一度だけ・一方向で確定する（手続き体は不可視になり、モデルが 1 つだけ入る）', async () => {
    await vi.waitFor(
      () => {
        expect(
          hoisted.scene!.children.some((o) => o.name === 'imported-body'),
        ).toBe(true);
      },
      { timeout: 15000 },
    );
    const scene = hoisted.scene!;
    const imported = scene.children.filter((o) => o.name === 'imported-body');
    expect(imported).toHaveLength(1);
    const bodyGroup = scene.children.find((o) => o.name === 'body');
    expect(bodyGroup).toBeDefined();
    let sawAny = false;
    bodyGroup!.traverse((o) => {
      sawAny = true;
      expect(o.visible).toBe(false);
    });
    expect(sawAny).toBe(true);
    // 時間を置いても差し替えが増えたり戻ったりしない
    await new Promise((r) => setTimeout(r, 300));
    expect(scene.children.filter((o) => o.name === 'imported-body')).toHaveLength(1);
    bodyGroup!.traverse((o) => expect(o.visible).toBe(false));
  }, 30000);
});

describe('main.ts のモデル差し替え（reject 経路）', () => {
  it('createImportedBody が reject しても、手続き体の見た目のまま画面が残る（.catch が受けている）', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    try {
      hoisted.rejectImported = true;
      hoisted.scene = null;
      document.body.innerHTML = '<canvas id="view"></canvas><div id="ui"></div>';
      vi.resetModules();
      await import('./main');
      // 固定時間では待たない。まず期待する最終状態（scene があり手続き体が入っている）が
      // 確定するまでポーリングし、次にマイクロタスクを流し切ってイベントループを 1 周させ、
      // 未処理 reject の通知（マイクロタスクが空になった時点で発火）が出るなら
      // 下の検証までに拾える状態にする
      await vi.waitFor(
        () => {
          expect(hoisted.scene).not.toBeNull();
          expect(hoisted.scene!.children.some((o) => o.name === 'body')).toBe(true);
        },
        { timeout: 15000 },
      );
      for (let i = 0; i < 10; i++) await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      const scene = hoisted.scene!;
      expect(scene).not.toBeNull();
      // モデルは入らず、手続き体は見えたまま
      expect(scene.children.some((o) => o.name === 'imported-body')).toBe(false);
      const bodyGroup = scene.children.find((o) => o.name === 'body');
      expect(bodyGroup).toBeDefined();
      let sawAny = false;
      bodyGroup!.traverse((o) => {
        sawAny = true;
        expect(o.visible).toBe(true);
      });
      expect(sawAny).toBe(true);
      // .catch が消えると reject が未処理になるので、ここで検知できる
      expect(unhandled).toEqual([]);
    } finally {
      hoisted.rejectImported = false;
      process.off('unhandledRejection', onUnhandled);
    }
  }, 30000);
});
