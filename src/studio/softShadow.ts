/**
 * 近硬遠柔的陰影濾鏡（PCSS），以及面光源所需的陰影設定。
 *
 * 改寫自 three.js 尚未合併的 PR（作者 Ben Houston，MIT 授權）：
 *   https://github.com/mrdoob/three.js/pull/35798  @ f4cc9b367cb83617aa664446f2d6bf313e0ca5f3
 *   https://github.com/mrdoob/three.js/pull/35941  @ ec500c866a27fb39f858e06a90b9739c388a25e4
 *
 * 與原版的差異：取樣圖樣固定，不逐格變動，避免輸出影片閃爍；光源大小為寬、高兩個方向，
 * 對應長方形柔光箱；移除點光源與平行光分支。
 */
import { LightShadow, NearestFilter, PerspectiveCamera, Vector2, Vector3, type Light } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  abs,
  dFdx,
  dFdy,
  float,
  interleavedGradientNoise,
  ivec2,
  reference,
  renderGroup,
  screenCoordinate,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vogelDiskSample,
} from 'three/tsl';

const scratch = new Vector3();

export class AreaLightShadow extends LightShadow<PerspectiveCamera> {
  readonly isRectAreaLightShadow = true;

  constructor() {
    super(new PerspectiveCamera(120, 1, 0.1, 30));
  }

  override updateMatrices(light: Light) {
    const self = this as unknown as {
      _updateMatrix(camera: PerspectiveCamera, matrix: unknown, frustum: unknown): void;
      _frustum: unknown;
    };
    light.matrixWorld.decompose(this.camera.position, this.camera.quaternion, scratch);
    this.camera.updateMatrixWorld();
    self._updateMatrix(this.camera, this.matrix, self._frustum);
  }
}

/** 所有燈共用；輸出時提高取樣數。 */
export const shadowSamples = {
  blocker: uniform(12, 'int').setGroup(renderGroup),
  filter: uniform(20, 'int').setGroup(renderGroup),
};

const MAX_RADIUS_TEXELS = 160;

/* TSL 的節點型別在這種程度的運算下幫助有限，內部以 any 表示。 */
export function softShadowFilter() {
  /** 光源的半寬與半高（公尺）。 */
  const halfSize = uniform(new Vector2(0.05, 0.05)).setGroup(renderGroup);

  const node = (Fn as any)((inputs: any, builder: any) => {
    const { shadow, shadowCoord, depthTexture, depthLayer } = inputs;
    const { renderer } = builder;
    const camera = shadow.camera as PerspectiveCamera;
    const mapSize: any = reference('mapSize', 'vec2', shadow).setGroup(renderGroup);
    const depthToUV: any = uniform(new Vector2())
      .setGroup(renderGroup)
      .onRenderUpdate((_: unknown, self: any) => {
        const { near, far, projectionMatrix } = camera;
        const scale = (far - near) / (near * far);
        self.value.set(projectionMatrix.elements[0], projectionMatrix.elements[5]).multiplyScalar(0.5 * scale);
      });

    if (renderer.backend.isWebGLBackend) {
      depthTexture.compareFunction = null;
      depthTexture.minFilter = depthTexture.magFilter = NearestFilter;
    }
    const toDepth = (d: any) => (renderer.reversedDepthBuffer ? d.oneMinus() : d);
    const toPixel = (uv: any): any => ivec2(uv.mul(mapSize).clamp(vec2(0), mapSize.sub(1)));
    const loadDepth = (pixel: any): any => {
      const texel: any = textureLoad(depthTexture, pixel);
      return toDepth((depthTexture.isArrayTexture ? texel.depth(depthLayer) : texel).r);
    };

    const noise = screenCoordinate.xy;
    const phiSearch = interleavedGradientNoise(noise).mul(Math.PI * 2);
    const phiFilter = interleavedGradientNoise(noise.add(37)).mul(Math.PI * 2);

    const coord: any = vec3(shadowCoord.xy, toDepth(shadowCoord.z)).toVar();
    const texel: any = vec2(1).div(mapSize);
    const penumbraScale: any = depthToUV.mul(halfSize).toConst();

    // 依受光面的斜率修正深度，避免大範圍取樣時自我遮蔽
    const dx: any = dFdx(coord).toVar();
    const dy: any = dFdy(coord).toVar();
    const det: any = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
    const invDet: any = det.sign().div(abs(det).max(1e-20));
    const gradient: any = vec2(
      dy.y.mul(dx.z).sub(dx.y.mul(dy.z)),
      dx.x.mul(dy.z).sub(dy.x.mul(dx.z)),
    )
      .mul(invDet)
      .toVar();

    const sample = (offset: any) => {
      const pixel = toPixel(coord.xy.add(offset));
      const depth = loadDepth(pixel).toConst();
      const center = vec2(pixel).add(0.5).mul(texel);
      const receiver = coord.z.add(gradient.dot(center.sub(coord.xy)));
      return { blocked: depth.lessThan(receiver), separation: coord.z.sub(depth) };
    };

    const limit = texel.mul(MAX_RADIUS_TEXELS);
    const search = penumbraScale.mul(coord.z).min(limit).toConst();
    const sum: any = float(0).toVar();
    const count: any = float(0).toVar();
    const visibility: any = float(1).toVar();
    const searchAt = (offset: any) => {
      const { blocked, separation } = sample(offset);
      If(blocked, () => {
        sum.addAssign(separation);
        count.addAssign(1);
      });
    };

    searchAt(vec2(0));
    Loop({ start: 0, end: shadowSamples.blocker, type: 'int', condition: '<' } as any, ({ i }: any) => {
      searchAt((vogelDiskSample as any)(i, shadowSamples.blocker, phiSearch).mul(search));
    });
    If(count.greaterThan(0), () => {
      const radius = penumbraScale.mul(sum.div(count)).clamp(texel, limit).toConst();
      visibility.assign(0);
      Loop({ start: 0, end: shadowSamples.filter, type: 'int', condition: '<' } as any, ({ i }: any) => {
        const { blocked } = sample((vogelDiskSample as any)(i, shadowSamples.filter, phiFilter).mul(radius));
        visibility.addAssign(float(blocked.not()));
      });
      visibility.divAssign(float(shadowSamples.filter));
    });
    return visibility;
  });

  return { node, halfSize };
}
