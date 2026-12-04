import * as THREE from 'three';
import type { BodyParams } from './params';
import { createToonMaterial } from '../scene/toon';
import { createOutlineMaterial, createOutlineMesh } from '../scene/outline';

/**
 * 鏡にだけ映る頭。顔の造作（目鼻）は持たないが、顎→頬→頭頂へ続く
 * 旋盤形状の輪郭で「頭」として読める形にする。
 * 一人称カメラは頭の中にあるので、この頭は layer（鏡用）にだけ置き、一人称カメラには映さない。
 */
export function createMirrorHead(params: BodyParams, layer: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'mirror-head';
  const profile: [number, number][] = [
    [0.001, -0.105],
    [0.036, -0.102],
    [0.05, -0.085],
    [0.066, -0.048],
    [0.076, -0.005],
    [0.08, 0.035],
    [0.074, 0.07],
    [0.056, 0.098],
    [0.028, 0.115],
    [0.001, 0.12],
  ];
  const geo = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  ).scale(1.1, 1, 1.14);
  const head = new THREE.Mesh(
    geo,
    createToonMaterial({ color: params.skinColor, rimColor: 0xd6ecff, rimStrength: 0.42 }),
  );
  head.position.set(0, 0.86, 0.0);
  head.raycast = () => {};
  const outline = createOutlineMesh(head, createOutlineMaterial(params.outlineColor, 0.0035));
  outline.raycast = () => {};
  group.add(head, outline);
  group.traverse((o) => o.layers.set(layer));
  return group;
}
