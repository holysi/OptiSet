import {
  AmbientLight,
  Color,
  Group,
  Light as ThreeLight,
  RectAreaLight,
  RectAreaLightNode,
  SpotLight,
  Vector3,
} from 'three/webgpu';
import { RectAreaLightTexturesLib } from 'three/addons/lights/RectAreaLightTexturesLib.js';
import { setKelvin } from 'three/addons/utils/ColorUtils.js';
import type { Light, Vec3 } from '../project/types';
import { AreaLightShadow, softShadowFilter } from './softShadow';

RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

const SHADOW_MAP = 2048;
/** 聚光燈的發光面半徑（公尺）；決定陰影邊緣的軟硬。 */
const SPOT_RADIUS = 0.06;
/** 環境補光把光通量平均分布在這個面積（平方公尺）上。 */
const AMBIENT_AREA = 20;
/** 固定曝光：讓室內燈具的流明值落在自然的亮度範圍。 */
const EXPOSURE = 0.022;

/** 相機白平衡：這個色溫的燈拍起來是白色。 */
const WHITE_BALANCE = setKelvin(new Color(), 5600);

/** 光色固定亮度，調整色溫時不會連帶改變明暗。 */
function lightColor(light: Light, out: Color) {
  if (light.colorMode === 'rgb') return out.set(light.rgb);
  setKelvin(out, light.kelvin);
  out.setRGB(out.r / WHITE_BALANCE.r, out.g / WHITE_BALANCE.g, out.b / WHITE_BALANCE.b);
  const luminance = 0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b;
  return out.multiplyScalar(1 / luminance);
}

export class StudioLight {
  readonly object = new Group();
  readonly light: ThreeLight;
  private filter: ReturnType<typeof softShadowFilter> | null = null;
  private readonly aim = new Vector3();

  constructor(readonly kind: Light['kind']) {
    if (kind === 'ambient') {
      this.light = new AmbientLight();
    } else {
      this.filter = softShadowFilter();
      if (kind === 'spot') {
        const spot = new SpotLight();
        this.object.add(spot.target);
        spot.shadow.camera.near = 0.1;
        spot.shadow.camera.far = 30;
        this.light = spot;
      } else {
        const area = new RectAreaLight() as RectAreaLight & { shadow: AreaLightShadow };
        area.shadow = new AreaLightShadow();
        this.light = area;
      }
      const shadow = (this.light as SpotLight).shadow;
      shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
      shadow.normalBias = 0.01;
      shadow.filterNode = this.filter.node;
      this.light.castShadow = true;
    }
    this.object.add(this.light);
  }

  /** lit 為 false 時不發光，但保留在場景中；燈數改變會讓所有材質重新編譯，播放時會停頓。 */
  update(data: Light, target: Vec3, lit = true) {
    const { light } = this;
    light.visible = data.enabled;
    lightColor(data, light.color);
    if (light instanceof AmbientLight) {
      light.intensity = lit ? (EXPOSURE * data.lumens) / AMBIENT_AREA : 0;
      return;
    }
    light.position.set(...data.position);
    this.aim.set(...target);
    if (this.aim.distanceToSquared(light.position) < 1e-6) this.aim.y -= 0.01;
    if (light instanceof SpotLight) {
      light.intensity = (EXPOSURE * data.lumens) / Math.PI;
      light.angle = (data.beamAngle * Math.PI) / 360;
      light.penumbra = data.softness;
      light.target.position.copy(this.aim);
      this.filter!.halfSize.value.set(SPOT_RADIUS, SPOT_RADIUS);
    } else if (light instanceof RectAreaLight) {
      light.width = data.width;
      light.height = data.height;
      light.intensity = (EXPOSURE * data.lumens) / (data.width * data.height * Math.PI);
      light.lookAt(this.aim);
      // 等面積橢圓的半徑
      const k = 1 / Math.sqrt(Math.PI);
      this.filter!.halfSize.value.set(data.width * k, data.height * k);
    }
    if (!lit) light.intensity = 0;
  }

  dispose() {
    this.object.removeFromParent();
    this.light.dispose();
  }
}
