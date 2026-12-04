import * as THREE from 'three';

let sharedGradient: THREE.DataTexture | null = null;

/**
 * トゥーン用のグラデーションマップ。
 * 段数 3（影・中間・明部）。NearestFilter で段を立たせる。
 * 影の段は無彩色の黒ずみではなく、青紫がかった色味を付ける（アニメ調の影色）。
 * 影色は全マテリアル共通で、シーン全体の影の色を統一する。
 */
export function getGradientMap(): THREE.DataTexture {
  if (sharedGradient) return sharedGradient;
  // [R, G, B]（0〜255）。影: モーブがかった青紫 / 中間: わずかに暖かいグレー / 明部: 白
  const steps: [number, number, number][] = [
    [116, 98, 138],
    [196, 186, 190],
    [255, 255, 255],
  ];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedGradient = tex;
  return tex;
}

export interface ToonOptions {
  color: THREE.ColorRepresentation;
  /** リムライトの色 */
  rimColor?: THREE.ColorRepresentation;
  /** リムライトの強さ（0 で無効） */
  rimStrength?: number;
  transparent?: boolean;
  opacity?: number;
}

/**
 * MeshToonMaterial にリムライトを足したもの。
 * 縁が柔らかく光ることで BotW 風の空気感を出す。
 */
export function createToonMaterial(opts: ToonOptions): THREE.MeshToonMaterial {
  const mat = new THREE.MeshToonMaterial({
    color: opts.color,
    gradientMap: getGradientMap(),
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
  });
  const rimColor = new THREE.Color(opts.rimColor ?? 0xbfe4ff);
  const rimStrength = opts.rimStrength ?? 0.35;
  if (rimStrength > 0) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRimColor = { value: rimColor };
      shader.uniforms.uRimStrength = { value: rimStrength };
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'void main() {',
          'uniform vec3 uRimColor;\nuniform float uRimStrength;\nvoid main() {',
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            vec3 viewDir = normalize(vViewPosition);
            float rim = 1.0 - max(dot(normal, viewDir), 0.0);
            rim = smoothstep(0.55, 0.9, rim);
            outgoingLight += uRimColor * rim * uRimStrength;
          }
          #include <opaque_fragment>`,
        );
    };
    mat.customProgramCacheKey = () => 'toon-rim';
  }
  return mat;
}
