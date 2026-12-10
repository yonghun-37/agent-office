import {
  Box3, Color, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PointLight, Scene,
} from 'three';

const backgroundDay = new Color('#eef2f1'), backgroundNight = new Color('#18283a');
const sunDay = new Color('#fff3e5'), sunNight = new Color('#9ab9e1');
const skyDay = new Color('#ffffff'), skyNight = new Color('#aec4df');
const groundDay = new Color('#889294'), groundNight = new Color('#606a88');
const windowDay = new Color('#80b9c3'), windowNight = new Color('#213951');
const poolDay = new Color('#ffffff'), poolNight = new Color('#ffc583');

export class FloorLighting {
  readonly sun = new DirectionalLight(sunDay, 2);
  private sky = new HemisphereLight(skyDay, groundDay, 1.85);
  private background = backgroundDay.clone();
  private workLights = [new PointLight('#ffd3a0'), new PointLight('#cfecff')];
  private windows = new Set<MeshStandardMaterial>();
  private fixtures = new Set<MeshStandardMaterial>();
  private pools = new Set<MeshBasicMaterial>();
  private mix = 0;

  constructor(scene: Scene) {
    scene.background = this.background;
    scene.add(this.sun, this.sun.target, this.sky, ...this.workLights);
    this.setNightMix(0);
  }

  bind(architecture: Object3D, bounds: readonly Box3[]) {
    this.windows.clear();
    this.fixtures.clear();
    this.pools.clear();
    architecture.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const mat = node.material;
      if (mat instanceof MeshStandardMaterial) {
        if (mat.name === 'outside window') this.windows.add(mat);
        if (['desk lamp', 'monitor face', 'fab ceiling strip'].includes(mat.name)) this.fixtures.add(mat);
      }
      if (mat instanceof MeshBasicMaterial && ['room light pool', 'floor lamp pool'].includes(mat.name)) this.pools.add(mat);
    });
    this.workLights.forEach((light, i) => {
      const box = bounds[i];
      box.getCenter(light.position);
      const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      light.position.y = Math.max(6, span * .31);
      light.distance = span * 1.2;
    });
    this.setNightMix(this.mix);
  }

  setNightMix(mix: number) {
    this.mix = mix;
    this.background.lerpColors(backgroundDay, backgroundNight, mix);
    this.sun.color.lerpColors(sunDay, sunNight, mix);
    this.sun.intensity = 2 - 1.31 * mix;
    this.sky.color.lerpColors(skyDay, skyNight, mix);
    this.sky.groundColor.lerpColors(groundDay, groundNight, mix);
    this.sky.intensity = 1.85 - .82 * mix;
    this.sun.shadow.intensity = 1 - .3 * mix;
    for (const light of this.workLights) light.intensity = 1.15 * light.position.y ** 2 * mix;
    for (const glass of this.windows) {
      glass.color.lerpColors(windowDay, windowNight, mix);
      glass.opacity = .43 + .5 * mix;
      glass.emissiveIntensity = mix;
    }
    for (const fixture of this.fixtures) fixture.emissiveIntensity = mix;
    for (const pool of this.pools) {
      pool.color.lerpColors(poolDay, poolNight, mix);
      pool.opacity = pool.name === 'floor lamp pool' ? .78 * mix : .30 + .12 * mix;
    }
  }
}
