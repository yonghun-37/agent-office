import * as THREE from 'three';

export interface PlacementPreview {
  type?: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  yaw: number;
  valid: boolean;
}

/** A floor-aligned outline stays visible through the prop being positioned. */
export class ScenePreview {
  readonly root = new THREE.Group();
  private fill = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.19,
      depthTest: false,
      depthWrite: false,
    }),
  );
  private edge = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.5, 0, -0.5),
      new THREE.Vector3(0.5, 0, -0.5),
      new THREE.Vector3(0.5, 0, 0.5),
      new THREE.Vector3(-0.5, 0, 0.5),
    ]),
    new THREE.LineBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }),
  );
  private footprint = new THREE.Group();
  private ghost?: THREE.Group;
  private type?: string;
  private ghostMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    depthTest: false,
  });
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0));

  private loadModel: (type: string) => Promise<THREE.Group>;

  constructor(loadModel: (type: string) => Promise<THREE.Group>) {
    this.loadModel = loadModel;
    this.fill.rotation.x = -Math.PI / 2;
    this.fill.renderOrder = 1000;
    this.edge.renderOrder = 1001;
    this.root.visible = false;
    this.footprint.add(this.fill, this.edge);
    this.root.add(this.footprint);
  }

  show(preview: PlacementPreview | null) {
    if (this.type !== preview?.type) {
      this.type = preview?.type;
      if (this.ghost) {
        this.ghost.removeFromParent();
        this.ghost.traverse((mesh) => {
          if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
        });
        this.ghost = undefined;
      }
      if (this.type) void this.showModel(this.type);
    }
    this.root.visible = !!preview;
    if (!preview) return;
    const color = getComputedStyle(document.documentElement).getPropertyValue(preview.valid ? '--run' : '--down').trim();
    this.fill.material.color.set(color);
    this.edge.material.color.set(color);
    this.ghostMaterial.color.set(color);
    this.root.position.set(preview.x, 0.06, preview.z);
    this.root.rotation.y = THREE.MathUtils.degToRad(preview.yaw);
    this.footprint.scale.set(preview.width, 1, preview.depth);
  }

  private async showModel(type: string) {
    try {
      const model = await this.loadModel(type);
      if (type !== this.type || this.ghost) return;
      model.traverse((mesh) => {
        if (!(mesh instanceof THREE.Mesh)) return;
        mesh.material = this.ghostMaterial;
        mesh.castShadow = mesh.receiveShadow = false;
        mesh.renderOrder = 999;
      });
      this.root.add(model);
      this.ghost = model;
    } catch (error) {
      console.warn(type + ' 배치 미리보기 로드 실패', error);
    }
  }

  private pointRay(camera: THREE.Camera, rect: DOMRect, clientX: number, clientY: number) {
    if (!rect.width || !rect.height) return false;
    const local = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((clientY - rect.top) / rect.height) * 2,
    );
    this.ray.setFromCamera(local, camera);
    return true;
  }

  surfacePoint(camera: THREE.Camera, rect: DOMRect, x: number, y: number, architecture: THREE.Object3D) {
    if (!this.pointRay(camera, rect, x, y)) return null;
    const hit = this.ray.intersectObject(architecture, true).find(({object}) => {
      for (let node: THREE.Object3D | null = object; node; node = node.parent) {
        if (!node.visible || node.userData.editorPassThrough) return false;
      }
      return true;
    });
    return hit && { x: hit.point.x, z: hit.point.z };
  }

  worldPoint(camera: THREE.Camera, rect: DOMRect, clientX: number, clientY: number) {
    if (!this.pointRay(camera, rect, clientX, clientY)) return null;
    const hit = this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
    return hit && { x: hit.x, z: hit.z };
  }

  screenPoint(camera: THREE.Camera, rect: DOMRect, x: number, z: number, height = 0) {
    const p = new THREE.Vector3(x, height, z).project(camera);
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }
}
