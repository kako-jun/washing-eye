import { describe, expect, it } from 'vitest';
import { bodyJoints, type BodyJoints } from './createBody';
import { DEFAULT_BODY, type BodyParams } from './params';

const JOINT_KEYS = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'] as const;
const make = (over: Partial<BodyParams> = {}) => ({ ...DEFAULT_BODY, ...over });

describe('bodyJoints', () => {
  it('左右は x の符号だけが反転し、y と z は完全一致する', () => {
    const l = bodyJoints(DEFAULT_BODY, -1);
    const r = bodyJoints(DEFAULT_BODY, 1);
    for (const key of JOINT_KEYS) {
      expect(r[key].x).toBe(-l[key].x);
      expect(r[key].y).toBe(l[key].y);
      expect(r[key].z).toBe(l[key].z);
    }
  });

  it('既定値の 6 関節は従来の createBody 内蔵値と一致する（共有化の回帰固定）', () => {
    const j = bodyJoints(DEFAULT_BODY, -1);
    const expected: BodyJoints = {
      shoulder: { x: -0.2, y: 0.62, z: 0.03 },
      elbow: { x: -0.25, y: 0.35, z: -0.05 },
      wrist: { x: -0.16, y: 0.31, z: -0.33 },
      hip: { x: -0.095, y: 0.12, z: -0.01 },
      knee: { x: -0.12, y: 0.15, z: -0.44 },
      ankle: { x: -0.13, y: -0.28, z: -0.48 },
    } as BodyJoints;
    for (const key of JOINT_KEYS) {
      expect(j[key].x).toBeCloseTo(expected[key].x, 10);
      expect(j[key].y).toBeCloseTo(expected[key].y, 10);
      expect(j[key].z).toBeCloseTo(expected[key].z, 10);
    }
  });

  it('shoulderWidth だけ変えると肩・肘・手首の x のみ比例し、脚は不変', () => {
    const base = bodyJoints(DEFAULT_BODY, -1);
    const wide = bodyJoints(make({ shoulderWidth: 1.6 }), -1);
    for (const key of ['shoulder', 'elbow', 'wrist'] as const) {
      expect(wide[key].x).toBeCloseTo(base[key].x * 1.6, 10);
      expect(wide[key].y).toBe(base[key].y);
      expect(wide[key].z).toBe(base[key].z);
    }
    for (const key of ['hip', 'knee', 'ankle'] as const) {
      expect(wide[key].equals(base[key])).toBe(true);
    }
  });

  it('torsoGirth だけ変えると腰・膝・足首の x のみ比例し、腕は不変', () => {
    const base = bodyJoints(DEFAULT_BODY, -1);
    const thick = bodyJoints(make({ torsoGirth: 1.6 }), -1);
    for (const key of ['hip', 'knee', 'ankle'] as const) {
      expect(thick[key].x).toBeCloseTo(base[key].x * 1.6, 10);
      expect(thick[key].y).toBe(base[key].y);
      expect(thick[key].z).toBe(base[key].z);
    }
    for (const key of ['shoulder', 'elbow', 'wrist'] as const) {
      expect(thick[key].equals(base[key])).toBe(true);
    }
  });

  it('limbLength だけ変えると肘・手首・膝・足首の y・z のみ変わり、肩と腰は不変', () => {
    const base = bodyJoints(DEFAULT_BODY, -1);
    const long = bodyJoints(make({ limbLength: 1.7 }), -1);
    expect(long.shoulder.equals(base.shoulder)).toBe(true);
    expect(long.hip.equals(base.hip)).toBe(true);
    for (const key of ['elbow', 'wrist', 'knee', 'ankle'] as const) {
      expect(long[key].x).toBe(base[key].x);
      // 変化は y・z の範囲内だけに起きる（どちらか一方は必ず変わる）
      expect(long[key].y !== base[key].y || long[key].z !== base[key].z).toBe(true);
    }
    // 関節ごとの伸び方: 肘は y のみ、手首と膝は z のみ、足首は y・z 両方
    expect(long.elbow.y).not.toBe(base.elbow.y);
    expect(long.elbow.z).toBe(base.elbow.z);
    expect(long.wrist.y).toBe(base.wrist.y);
    expect(long.wrist.z).not.toBe(base.wrist.z);
    expect(long.knee.y).toBe(base.knee.y);
    expect(long.knee.z).not.toBe(base.knee.z);
    expect(long.ankle.y).not.toBe(base.ankle.y);
    expect(long.ankle.z).not.toBe(base.ankle.z);
    // 伸び方は従来の内蔵式どおり（肘の y は 0.62 - 0.27 * 倍率）
    expect(long.elbow.y).toBeCloseTo(0.62 - 0.27 * 1.7, 10);
    expect(long.ankle.z).toBeCloseTo(-0.06 - 0.42 * 1.7, 10);
  });

  describe('体型倍率のクランプ（joints の実座標で確認）', () => {
    it('shoulderWidth は 0.5 未満で下限、2.0 超で上限に収まり、非有限値は 1 になる', () => {
      const x = (v: number) => bodyJoints(make({ shoulderWidth: v }), -1).shoulder.x;
      expect(x(0.5)).toBeCloseTo(-0.1, 10);
      expect(x(0.2)).toBeCloseTo(-0.1, 10);
      expect(x(2.0)).toBeCloseTo(-0.4, 10);
      expect(x(3)).toBeCloseTo(-0.4, 10);
      expect(x(NaN)).toBeCloseTo(-0.2, 10);
      expect(x(Infinity)).toBeCloseTo(-0.2, 10);
      expect(x(-Infinity)).toBeCloseTo(-0.2, 10);
    });

    it('torsoGirth は 0.5 未満で下限、2.0 超で上限に収まり、非有限値は 1 になる', () => {
      const x = (v: number) => bodyJoints(make({ torsoGirth: v }), -1).hip.x;
      expect(x(0.5)).toBeCloseTo(-0.0475, 10);
      expect(x(0)).toBeCloseTo(-0.0475, 10);
      expect(x(2.0)).toBeCloseTo(-0.19, 10);
      expect(x(10)).toBeCloseTo(-0.19, 10);
      expect(x(NaN)).toBeCloseTo(-0.095, 10);
      expect(x(Infinity)).toBeCloseTo(-0.095, 10);
      expect(x(-Infinity)).toBeCloseTo(-0.095, 10);
    });

    it('limbLength は 0.5 未満で下限、2.0 超で上限に収まり、非有限値は 1 になる', () => {
      const z = (v: number) => bodyJoints(make({ limbLength: v }), -1).knee.z;
      expect(z(0.5)).toBeCloseTo(-0.02 - 0.42 * 0.5, 10);
      expect(z(0.1)).toBeCloseTo(-0.02 - 0.42 * 0.5, 10);
      expect(z(2.0)).toBeCloseTo(-0.02 - 0.42 * 2.0, 10);
      expect(z(5)).toBeCloseTo(-0.02 - 0.42 * 2.0, 10);
      expect(z(NaN)).toBeCloseTo(-0.02 - 0.42, 10);
      expect(z(Infinity)).toBeCloseTo(-0.02 - 0.42, 10);
      expect(z(-Infinity)).toBeCloseTo(-0.02 - 0.42, 10);
    });
  });
});
