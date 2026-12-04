import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getGradientMap } from './toon';

describe('トゥーンのグラデーションマップ', () => {
  it('画素は [116,98,138]／[196,186,190]／[255,255,255] で alpha=255、幅 3、NearestFilter', () => {
    const tex = getGradientMap();
    expect(tex.image.width).toBe(3);
    expect(tex.image.height).toBe(1);
    expect(Array.from(tex.image.data as Uint8Array)).toEqual([
      116, 98, 138, 255,
      196, 186, 190, 255,
      255, 255, 255, 255,
    ]);
    expect(tex.minFilter).toBe(THREE.NearestFilter);
    expect(tex.magFilter).toBe(THREE.NearestFilter);
  });

  it('2 回呼んでも同一インスタンスを返す（共有される）', () => {
    expect(getGradientMap()).toBe(getGradientMap());
  });
});
