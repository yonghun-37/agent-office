// Isolated Three.js review scene. The camera and office furniture use the product source.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { FloorCamera } from '../../../../poc/web/src/camera.ts';
import { buildOfficeInterior } from '../../../../poc/web/src/office-interior.ts';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const rendered = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
rendered.outputColorSpace = T.SRGBColorSpace;
const paper = '#f1f2ec';
const camera = new T.OrthographicCamera();
const stage = new T.Scene();
stage.background = new T.Color(paper);
const subject = new T.Group();
stage.add(subject);
const light = new T.DirectionalLight('#fff4e7', 2.3);
light.position.set(-3, 5, 4);
const fill = new T.DirectionalLight('#e7f0ff', .9);
fill.position.set(3, 2, 2);
stage.add(light, fill, new T.HemisphereLight('#ffffff', '#c1c2b5', 1.95));
const shadowCanvas = document.createElement('canvas');
shadowCanvas.width = shadowCanvas.height = 96;
const ctx = shadowCanvas.getContext('2d');
const grad = ctx.createRadialGradient(48, 48, 3, 48, 48, 46);
grad.addColorStop(0, '#46544d52'); grad.addColorStop(1, '#46544d00');
ctx.fillStyle = grad; ctx.fillRect(0, 0, 96, 96);
const shadow = new T.Mesh(new T.PlaneGeometry(1.4, 1), new T.MeshBasicMaterial({
  map: new T.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false,
}));
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = .004;
stage.add(shadow);
let bank, performer, suited, foup, cup;
const seat = new T.Group(), keyboard = new T.Group(), cart = new T.Group(), monitor = new T.Group();
stage.add(seat, keyboard, cart, monitor);
function piece(parent, color, dims, xyz) {
  const mesh = new T.Mesh(new T.BoxGeometry(...dims),new T.MeshStandardMaterial({color,roughness:.85}));
  mesh.position.set(...xyz); parent.add(mesh); return mesh;
}
// Neutral fixtures provide contact references. Coordinates are in the actor's local frame.
piece(seat,'#879e96',[.61,.056,.42],[0,.228,.015]);
piece(seat,'#7d928e',[.075,.19,.075],[0,.105,-.018]);
piece(seat,'#7d928e',[.43,.036,.31],[0,.026,-.018]);
piece(seat,'#94a9a0',[.58,.33,.05],[0,.411,-.183]);
piece(keyboard,'#c4b29c',[.99,.045,.48],[0,.607,.63]);
piece(keyboard,'#9baba2',[.05,.61,.40],[-.435,.305,.63]);
piece(keyboard,'#9baba2',[.05,.61,.40],[ .435,.305,.63]);
piece(keyboard,'#758783',[.43,.024,.15],[0,.647,.431]);
piece(keyboard,'#788783',[.082,.034,.11],[-.30,.649,.43]);
for (let row=0;row<3;row++) for(let col=0;col<9;col++)
  piece(keyboard,'#cad5cd',[.036,.008,.031],[-.172+col*.043,.662,.379+row*.044]);
piece(monitor,'#81908b',[.16,.021,.14],[0,.639,.77]);
piece(monitor,'#81908b',[.04,.22,.04],[0,.742,.77]);
piece(monitor,'#637776',[.54,.33,.045],[0,.952,.77]);
piece(monitor,'#a8b9b1',[.49,.28,.010],[0,.952,.742]);
piece(cart,'#849694',[.76,.053,.51],[0,.185,.645]);
piece(cart,'#849694',[.75,.045,.04],[0,.971,.47]);
for(const x of [-.32,.32]){
  piece(cart,'#869b97',[.032,.79,.04],[x,.574,.47]);
  for(const z of [.48,.82]) piece(cart,'#626e70',[.065,.125,.09],[x,.099,z]);
}
for(const group of [seat,keyboard,cart,monitor]) group.visible=false;
const vec = new T.Vector3();
const a = new T.Vector3();
const b = new T.Vector3();
const dl = file => loader.loadAsync(file);
const png = () => rendered.domElement.toDataURL('image/png').split(',')[1];

function actor(gltf) {
  const model = gltf.scene;
  const mixer = new T.AnimationMixer(model);
  return { model, mixer, action: null, current: '' };
}

function sample(person, name, t) {
  if (!bank.length) return;
  if (person.current !== name) {
    person.action?.stop();
    const clip = bank.find(clip => clip.name === name);
    if (!clip) throw Error('Missing shared clip ' + name);
    person.action = person.mixer.clipAction(clip);
    person.action.reset().setLoop(T.LoopOnce, 1).play();
    person.action.clampWhenFinished = true;
    person.current = name;
  }
  person.action.paused = true;
  person.action.time = t * person.action.getClip().duration;
  person.mixer.update(0);
  person.model.updateMatrixWorld(true);
}

function spriteCamera(name) {
  // Show leg and desk motion from the side; move toward the right hand for the cup.
  const side = ['run', 'walk', 'walk_fast', 'sit_down', 'stand_up', 'push_cart', 'read_screen','typing','typing_fast','mouse_click'].includes(name);
  const target = new T.Vector3(0, 1.04, .045);
  camera.position.copy(target).add(new T.Vector3(side ? 1.35 : name === 'coffee_drink' ? -.25 : .16, .30, 1).normalize().multiplyScalar(10));
  camera.lookAt(target);
  camera.left = -1.17; camera.right = 1.17; camera.top = 1.28; camera.bottom = -1.28;
  camera.updateProjectionMatrix();
}

window.setupMotion = async (modelUrl, bankUrl) => {
  [performer, bank] = await Promise.all([
    dl(modelUrl).then(actor), dl(bankUrl).then(gltf => gltf.animations),
  ]);
  subject.add(performer.model);
  suited = actor(await dl(modelUrl.replace('.glb','-suit.glb')));
  suited.model.visible = false;
  subject.add(suited.model);
  [cup, foup] = await Promise.all(['coffee-cup', 'foup'].map(n => dl('/props/' + n + '.glb').then(g => g.scene)));
  performer.model.getObjectByName('hand_R_prop').add(cup);
  stage.add(foup);
  cup.visible = foup.visible = false;
  rendered.setSize(200, 220);
  return bank.map(clip => ({ name: clip.name, duration: clip.duration }));
};

window.frame = (name, t) => {
  sample(performer, name, t);
  if (suited) {
    suited.model.visible = name === 'gown_up' && t >= .50;
    performer.model.visible = !suited.model.visible;
    if (suited.model.visible) sample(suited, name, t);
  }
  if (cup) {
    cup.visible = name === 'coffee_drink';
    foup.visible = name === 'carry_box';
    if (foup.visible) {
      performer.model.getObjectByName('hand_R_prop').getWorldPosition(a);
      performer.model.getObjectByName('hand_L_prop').getWorldPosition(b);
      foup.position.copy(a).lerp(b, .5);
    }
  }
  seat.visible = ['sit_down','sit_idle','stand_up','read_screen','typing','typing_fast','mouse_click','sleep_doze'].includes(name);
  keyboard.visible = ['read_screen','typing','typing_fast','mouse_click'].includes(name);
  monitor.visible = name === 'read_screen';
  cart.visible = name === 'push_cart';
  spriteCamera(name);
  rendered.render(stage, camera);
  return png();
};

function vertices(person, visitor) {
  person.model.updateMatrixWorld(true);
  person.model.traverse(mesh => {
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
      mesh.getVertexPosition(i, vec).applyMatrix4(mesh.matrixWorld);
      visitor(vec, mesh, i);
    }
  });
}

function ranges(person, cam) {
  let low = Infinity, high = -Infinity, floor = Infinity, top = -Infinity;
  vertices(person, v => {
    floor = Math.min(floor, v.y); top = Math.max(top, v.y);
    v.project(cam);
    low = Math.min(low, v.y); high = Math.max(high, v.y);
  });
  return { pixels: (high - low) * rendered.domElement.height / 2, height: top - floor };
}

function contact(person) {
  // Use the lowest hand-weighted surface and the back half of the upper thigh
  // where it rests on a seat. Restrict the region to avoid counting calves/feet.
  const hands = { L: [], R: [] }, seat = [], thighs = [];
  vertices(person, (v, mesh, i) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    let major = 0;
    for (let j = 1; j < 4; j++)
      if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, major)) major = j;
    const bone = mesh.skeleton.bones[skinIndex.getComponent(i, major)].name;
    if (bone === 'HandL' || bone === 'HandR') hands[bone.slice(-1)].push(v.clone().toArray());
    if (bone.startsWith('Thigh')) thighs.push(v.clone().toArray());
    if ((bone.startsWith('Thigh') || bone === 'Hips') && v.z < .12 && v.z > -.24)
      seat.push(v.clone().toArray());
  });
  if (!hands.R.length || !hands.L.length || !seat.length) throw Error('Missing contact region');
  const contactPoint = pts => pts.reduce((min, p) => p[1] < min[1] ? p : min);
  const level=contactPoint(seat)[1]+.095;
  const underside=thighs.filter(p=>p[1]<level);
  return { thighZ:[Math.min(...underside.map(p=>p[2])),Math.max(...underside.map(p=>p[2]))], R: contactPoint(hands.R), L: contactPoint(hands.L), seat: contactPoint(seat),
    width: Math.max(...seat.map(p => p[0])) - Math.min(...seat.map(p => p[0])) };
}

function chairGeometry(gltf) {
  const spans = {};
  const bounds = new T.Box3().setFromObject(gltf.scene, true);
  gltf.scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    const g = mesh.geometry, idx = g.index;
    const p = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
    for (let i = 0; i < (idx?.count ?? g.attributes.position.count); i += 3) {
      p.forEach((v, j) => mesh.getVertexPosition(idx ? idx.getX(i + j) : i + j, v).applyMatrix4(mesh.matrixWorld));
      if (Math.max(...p.map(v => v.y)) - Math.min(...p.map(v => v.y)) > .001) continue;
      const normal = a.copy(p[1]).sub(p[0]).cross(b.copy(p[2]).sub(p[0]));
      if (normal.y < .0001) continue;
      const y = p[0].y.toFixed(3);
      const span = spans[y] ?? { bounds: new T.Box3(), area: 0 };
      span.area += normal.length() / 2;
      p.forEach(v => span.bounds.expandByPoint(v));
      spans[y] = span;
    }
  });
  return { bounds: bounds.getSize(new T.Vector3()).toArray(),
    planes: Object.entries(spans).sort((a, b) => b[1].area - a[1].area).slice(0, 5)
      .map(([y, v]) => ({ y, size: v.bounds.getSize(new T.Vector3()).toArray(), area: v.area })) };
}

window.sceneTest = async ({ files, bankUrl, floorBounds, viewport, scale, costumeUrls }) => {
  rendered.setSize(...viewport);
  bank = (await dl(bankUrl)).animations;
  const manifest = await fetch('/manifest.json').then(r => r.json());
  const room = new T.Scene();
  room.background = new T.Color('#e8eeeb');
  const sun = new T.DirectionalLight('#fff3e5', 2.0);
  sun.position.set(-14, 23, 12);
  room.add(new T.HemisphereLight('#ffffff', '#889294', 1.85), sun);
  const cam = new T.OrthographicCamera();
  const control = new FloorCamera(cam, document.createElement('div'));
  const bounds = floorBounds.map(([min, max]) => new T.Box3(new T.Vector3(...min), new T.Vector3(...max)));
  control.resize(...viewport, bounds);
  const pixelsPerUnit = viewport[1] / (cam.top - cam.bottom);
  buildOfficeInterior(room, manifest);
  const chair = chairGeometry(await dl(manifest.office.layout.chairAsset));
  const legacy = await dl('/assets/operator.glb');
  const operator = actor(legacy);
  operator.model.scale.setScalar(manifest.characters.default.scale);
  operator.model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const part = mesh.name.toLowerCase();
    if (part.includes('mask')) mesh.visible = false;
    else {
      mesh.material = mesh.material.clone();
      mesh.material.color.set(part.includes('head') ? '#d5a589' : part.includes('boot') ? '#334a58' : '#2E6FD0');
    }
  });
  const bankV2 = bank;
  bank = legacy.animations;
  sample(operator, 'idle', .25);
  const operatorSize = ranges(operator,cam);
  bank = bankV2;
  const people = await Promise.all(files.map(file => dl(file).then(actor)));
  const thumbs = {};
  const clips = ['idle', 'talk_listen', 'typing', 'read_screen', 'walk'];
  const positions = [[-8.5, .018, -1.8], [-11.9, .018, 2.55], [-7.96, .018, .54],
    [-11.6, .018, 5.04], [-7.1, .018, 6.7]];
  const yaws = [.12, .48, -Math.PI / 2, Math.PI / 2, -.36];
  const measurements = [];
  // Native-pixel silhouettes with a re-centered camera retaining the fitted frustum.
  const thumbCam = cam.clone();
  thumbCam.position.set(.45,1.18,1.28).normalize().multiplyScalar(65);
  thumbCam.position.y += 1;
  thumbCam.lookAt(0, 1, 0);
  const thumbScene = new T.Scene();
  thumbScene.background = new T.Color(paper);
  thumbScene.add(sun.clone(), new T.HemisphereLight('#ffffff','#889294',1.85));
  const thumbnail = (p, size) => {
    p.model.scale.setScalar(size);
    thumbScene.add(p.model);
    rendered.render(thumbScene, thumbCam);
    const canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 96;
    canvas.getContext('2d').drawImage(rendered.domElement,viewport[0]/2-48,viewport[1]/2-55,96,96,0,0,96,96);
    thumbScene.remove(p.model);
    return canvas.toDataURL('image/png').split(',')[1];
  };
  thumbs.operator = thumbnail(operator, manifest.characters.default.scale);
  people.forEach((person, i) => {
    sample(person, 'idle', .25);
    const size = ranges(person, cam);
    if (!i) {
      for (const factor of [1, manifest.characters.default.scale, scale]) thumbs[factor] = thumbnail(person, factor);
      person.model.scale.setScalar(1);
    }
    sample(person, 'typing', .25);
    const typing = contact(person);
    let cycle = null;
    if (i === 2) {
      cycle = Array.from({length:16},(_,k) => {
        sample(person,'typing',k/16);
        return contact(person);
      });
    }
    measurements.push({ id: files[i], ...size, typing, ...(cycle ? {cycle} : {}) });
    sample(person, clips[i], .36);
    person.model.position.set(...positions[i]);
    person.model.rotation.y = yaws[i];
    room.add(person.model);
  });
  // Confirm the recommended manifest scale for the entire set, including bulky suits.
  const rest = [];
  for (const file of costumeUrls.filter(f => !files.includes(f))) {
    const person = actor(await dl(file));
    sample(person, 'idle', .25);
    const size = ranges(person, cam);
    sample(person, 'typing', .25);
    rest.push({id:file,...size,typing:contact(person)});
  }
  const capture = s => {
    people.forEach(p => p.model.scale.setScalar(s));
    rendered.render(room, cam);
    return png();
  };
  return { source: capture(1), scaled: capture(scale), thumbs, operatorSize, measurements, rest, pixelsPerUnit, chair };
};
