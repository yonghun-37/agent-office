import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el;
}

window.renderGowning = async function () {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [bank, office, suit] = await Promise.all(['animations', 'leader', 'leader-suit'].map(
    id => loader.loadAsync('/' + id + '.glb')));
  const scene = new T.Scene();
  const key = new T.DirectionalLight(0xfff4e7, 2.1);
  key.position.set(-3, 5, 4);
  scene.add(key, new T.HemisphereLight(0xffffff, 0xc2c9be, 2.2), office.scene, suit.scene);
  const camera = new T.OrthographicCamera(-1.14, 1.14, 1.28, -1.28, .1, 30);
  camera.position.set(1.9, 2.05, 8);
  camera.lookAt(0, 1.09, 0);
  const render = new T.WebGLRenderer({alpha: true, antialias: true, preserveDrawingBuffer: true});
  render.setSize(192, 216);
  const mixers = [office, suit].map(gltf => new T.AnimationMixer(gltf.scene));
  const styles = ['classic', 'hop', 'check', 'boots', 'wave'];
  const clips = [...styles.flatMap(style => ['gown_' + style, 'degown_' + style]),
    'air_shower_turn', 'air_shower_jog', 'air_shower_shake'];
  const rowHeight = 157, left = 194, cellWidth = 123;
  const sheet = canvas(left + 8 * cellWidth + 24, 96 + rowHeight * clips.length);
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#f7f8f5';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  function label(value, x, y, font, color) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }
  label('Airlock motion studies', 24, 40, 'bold 28px sans-serif', '#163e3c');
  label('24 fps    /    numbered frames run left to right    /    green underline marks the costume swap', 24, 68,
    '16px sans-serif', '#42635f');
  const strips = {};
  for (const [row, id] of clips.entries()) {
    const clip = T.AnimationClip.findByName(bank.animations, id);
    if (!clip) throw Error('Missing ' + id);
    const frames = Math.round(clip.duration * 24);
    const marker = bank.parser.json.animations.find(a => a.name === id).extras?.suitSwapFrame;
    const takingOff = id.startsWith('degown_');
    const actions = mixers.map(m => m.clipAction(clip).reset().setLoop(T.LoopOnce, 1).play());
    actions.forEach(a => { a.paused = a.clampWhenFinished = true; });
    function frame(index) {
      const suited = marker !== undefined && ((index >= marker) !== takingOff);
      office.scene.visible = !suited;
      suit.scene.visible = suited;
      for (const [i, action] of actions.entries()) {
        action.time = index / 24;
        mixers[i].update(0);
      }
      render.render(scene, camera);
      return render.domElement;
    }
    const y = 90 + row * rowHeight;
    ctx.fillStyle = row % 2 ? '#eaf0ed' : '#f1f4f1';
    ctx.fillRect(14, y, sheet.width - 28, rowHeight - 3);
    label(id, 26, y + 55, 'bold 17px sans-serif', '#163e3c');
    label((frames / 24).toFixed(2) + ' s', 26, y + 82, '15px sans-serif', '#42635f');
    if (marker !== undefined) label('swap  ·  f' + marker, 26, y + 106, '15px sans-serif', '#227265');
    const samples = Array.from({length: 8}, (_, i) => Math.round(i * frames / 7));
    if (marker !== undefined) {
      // Include adjacent frames to expose discontinuities exactly at the costume change.
      const at = Math.max(1, Math.min(6, Math.round(marker * 7 / frames)));
      samples.splice(at - 1, 2, marker - 1, marker);
    }
    samples.sort((a, b) => a - b).forEach((index, i) => {
      const x = left + i * cellWidth;
      ctx.drawImage(frame(index), x, y, 116, 130);
      label('f' + index, x + 49, y + 145, '13px monospace', '#45645d');
      if (marker === index) {
        ctx.fillStyle = '#21816e';
        ctx.fillRect(x + 30, y + 149, 64, 3);
      }
    });
    if (id.startsWith('gown_')) {
      const strip = canvas(8 * 96, 108);
      const s = strip.getContext('2d');
      for (let i = 0; i < 8; i++) s.drawImage(frame(Math.round(i * frames / 8)), i * 96, 0, 96, 108);
      strips[id] = strip.toDataURL('image/webp', .93);
    }
    actions.forEach(a => a.stop());
  }
  render.dispose();
  return {sheet: sheet.toDataURL(), strips};
};
