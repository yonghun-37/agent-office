import * as THREE from 'three';
import { loadModel } from '../models';
import { buildFurnitureProp } from '../office-interior';
import { catalogShelf, consoleDesk, evidenceBoard, libraryShelf, packageModel } from '../office-props';
import { railObstacles } from '../fab-rails';
import { isFurnitureModel, isInstrumentType, propScale, type PropType } from '../props/catalog';
import { OfficeFurnitureModels } from '../props/furniture-models';
import { DataFab } from '../fab';
import { MapLabels } from '../labels';
import type { Manifest } from '../types';
import { catalog } from './catalog';

const cache = new Map<string, Promise<string>>();
let renderer: THREE.WebGLRenderer | undefined;

async function buildModel(type: string, base: Manifest) {
  const model = new THREE.Group();
  const asset = isFurnitureModel(type)
    ? '/assets/furniture/' + type + '.glb'
    : isInstrumentType(type)
      ? '/assets/instruments/' + type + '.glb'
      : type === 'officeChair'
        ? base.office.layout.chairAsset
        : catalog(base).find((entry) => entry.type === type)?.asset;
  if (asset) model.add((await loadModel(asset)).scene.clone(true));
  else if (type === 'queryTool' || type === 'stocker') {
    const parts = new THREE.Scene();
    const station = base.stations.find((s) => s.prop.type === 'queryTool')!;
    new DataFab(parts, base.cleanroom, new MapLabels(document.createElement('div')), station, railObstacles(base));
    const anchor =
      type === 'queryTool'
        ? base.cleanroom.query_tool.position
        : base.cleanroom.stocker.position;
    const part = parts.children.find(
      (p) => p instanceof THREE.Group && p.position.distanceTo(new THREE.Vector3(...anchor)) < 0.01,
    );
    if (part) {
      part.position.set(0, 0, 0);
      part.rotation.y = 0;
      model.add(part);
    }
  } else {
    switch (type) {
      case 'kiosk':
        consoleDesk(model);
        break;
      case 'catalogShelf':
        catalogShelf(model);
        break;
      case 'libraryShelf':
        libraryShelf(model);
        break;
      case 'evidenceBoard':
        evidenceBoard(model);
        break;
      case 'structureTable':
        packageModel(model);
        break;
      default:
        buildFurnitureProp(model, { type: type as PropType }, '', new OfficeFurnitureModels(() => {}));
    }
  }
  const source = base.office.layout.furniture.find((i) => i.prop.type === type)?.prop;
  if (source?.params?.scale !== undefined) model.scale.set(...propScale(source.params.scale));
  return model;
}

// Camera thumbnails and placement ghosts use the same authored geometry as the floor.
const templates = new WeakMap<Manifest, Map<string, Promise<THREE.Group>>>();
export async function previewModel(type: string, base: Manifest) {
  let models = templates.get(base);
  if (!models) {
    models = new Map();
    templates.set(base, models);
  }
  let template = models.get(type);
  if (!template) {
    template = buildModel(type, base);
    models.set(type, template);
  }
  return (await template).clone(true);
}
async function render(type: string, base: Manifest) {
  const model = await previewModel(type, base);
  const scene = new THREE.Scene();
  scene.add(model, new THREE.HemisphereLight(0xffffff, 0xb7c0b6, 2.25));
  const sun = new THREE.DirectionalLight(0xfff3de, 2.1);
  sun.position.set(-4, 7, 6);
  scene.add(sun);
  const bounds = new THREE.Box3().setFromObject(model);
  if (bounds.isEmpty()) throw Error('미리보기 모델이 비어 있습니다.');
  const center = bounds.getCenter(new THREE.Vector3());
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(.5);
  const direction = new THREE.Vector3(4, 3.2, 6).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  const up = direction.clone().cross(right);
  const projected = (axis: THREE.Vector3) =>
    Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y + Math.abs(axis.z) * half.z;
  const aspect = 180 / 126;
  const span = Math.max(projected(up), projected(right) / aspect) * 1.02;
  const camera = new THREE.OrthographicCamera(-span * aspect, span * aspect, span, -span, .01, 150);
  camera.position.copy(center).addScaledVector(direction, half.length() * 4);
  camera.lookAt(center);
  renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(180, 126, false);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL();
}

export function thumbnail(type: string, base: Manifest) {
  let pending = cache.get(type);
  if (!pending) {
    pending = render(type, base);
    cache.set(type, pending);
  }
  return pending;
}
