import * as THREE from 'three';
import { TeamCharacter } from '../models';
import type { AvatarLook } from '../avatar';

export function mountAvatarPreview(host: HTMLElement, look: AvatarLook, role: string) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
  renderer.setClearColor(0, 0);
  renderer.domElement.setAttribute('aria-label', '캐릭터 3D 미리보기');
  renderer.domElement.setAttribute('role', 'img');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 1.25, -1.25, .1, 30);
  camera.position.set(.65, 1.78, 6);
  camera.lookAt(0, .97, 0);
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0xc1d6d7, 1.8));
  const key = new THREE.DirectionalLight(0xfff6ed, 1.9);
  key.position.set(-3, 5, 4);
  const rim = new THREE.DirectionalLight(0xffffff, 1.2);
  rim.position.set(3, 3, -2);
  scene.add(key, rim);
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(.68, .66, .075, 64),
    new THREE.MeshStandardMaterial({color: 0xd7e5df, roughness: .9}));
  plinth.position.y = -.052;
  scene.add(plinth);
  const character = new TeamCharacter({default:{scale:1, animationBank:'/assets/characters/animations.glb'}}, {
    id: 'preview', label:'', desk:[0,0,0], badge:'', character:role, color:look.colors.topAccent, avatar:look,
  });
  scene.add(character.object);
  let rotating = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let moving = rotating;
  let angle = -.22;
  let last = 0;
  let dirty = true;
  const resize = () => {
    const {clientWidth: w, clientHeight: h} = host;
    if (!w || !h) return;
    const halfHeight = Math.max(1.27, .86 * h / w);
    camera.left = -halfHeight * w / h;
    camera.right = -camera.left;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    dirty = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  renderer.setAnimationLoop(now => {
    if (!dirty && ((!rotating && !moving) || now - last < 1000 / 30)) return;
    dirty = false;
    const dt = last ? Math.min((now - last) / 1000, .08) : 0;
    last = now;
    if (rotating) angle += dt * .29;
    character.object.rotation.y = angle;
    if (moving) character.tick(dt);
    renderer.render(scene, camera);
  });
  return {
    character,
    invalidate() { dirty = true; },
    setRotation(on: boolean) { rotating = on; dirty = true; },
    setClip(clip: string) {
      moving = clip !== 'still';
      dirty = true;
      character.setState(moving ? clip : 'idle');
      if (!moving) character.tick(.25);
    },
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      character.dispose();
      plinth.geometry.dispose();
      plinth.material.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
