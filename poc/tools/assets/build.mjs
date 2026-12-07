import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  copyToDocument, dedup, dequantize, flatten, getBounds, join as joinMeshes, meshopt, prune, textureCompress, unpartition,
} from '@gltf-transform/functions';
import { unzipSync } from 'fflate';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { BoxGeometry, Color, CylinderGeometry, Euler, PlaneGeometry, Quaternion } from 'three';
import sources from './sources.json' with { type: 'json' };
import animationMap from './animations.json' with { type: 'json' };
import { palette, recipes } from './recipes.mjs';
import { writeCredits } from './credits.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const raw = join(root, 'assets-src');
const output = join(root, 'web/public/assets');
const cc0 = 'creativecommons.org/publicdomain/zero/1.0/';
const input = new Map();
const tinted = new Map();
const prepared = new Map();

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});

async function readSources(work) {
  await mkdir(raw, { recursive: true });
  for (const [name, source] of Object.entries(sources)) {
    const path = join(raw, source.file);
    let bytes;
    try {
      bytes = await readFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      throw new Error(`Missing ${path}. See README.md for the pinned download from ${source.url}.`);
    }
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (hash !== source.sha256) throw new Error(`Unexpected SHA-256 for ${source.file}: ${hash}`);
    if (!source.directory) {
      input.set(name, path);
      continue;
    }
    const files = unzipSync(bytes, {
      filter: ({ name: entry }) => entry === source.license ||
        (entry.startsWith(`${source.directory}/`) && /\.(glb|png)$/i.test(entry)),
    });
    const license = files[source.license];
    if (!license || !Buffer.from(license).toString().includes(cc0)) {
      throw new Error(`CC0 license missing in ${source.file}`);
    }
    await writeFile(join(raw, `${name}-License.txt`), license);
    const directory = join(work, name, source.directory);
    input.set(name, directory);
    for (const [entry, data] of Object.entries(files)) {
      if (entry === source.license) continue;
      const dest = join(work, name, entry);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, data);
    }
  }
}

function rotation(yaw = 0, pitch = 0) {
  return new Quaternion().setFromEuler(new Euler(pitch, yaw, 0)).toArray();
}

function place(doc, parent, children, name, bounds, at = [0, 0, 0], scale = 1, yaw = 0) {
  const dimensions = typeof scale === 'number' ? [scale, scale, scale] : scale;
  const { min, max } = bounds;
  const center = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
  const origin = doc.createNode(`${name} origin`).setTranslation(center.map(n => -n));
  for (const child of children) origin.addChild(child);
  parent.addChild(doc.createNode(name).setTranslation(at).setRotation(rotation(yaw))
    .setScale(dimensions).addChild(origin));
}

function linear(hex, alpha = 1) {
  return [...new Color(hex).toArray(), alpha];
}

const mix = (low, high, fraction) => low.map((value, channel) =>
  Math.round(value + (high[channel] - value) * Math.max(0, Math.min(1, fraction))));

function equipmentColor(r, g, b) {
  const light = (r + g + b) / 3;
  if (g > r * 1.15 && g > b * 1.1) return mix([52, 103, 105], [139, 200, 182], light / 220);
  if (r > b * 1.28 && r > g * 1.15) return mix([58, 89, 110], [115, 151, 167], light / 228);
  if (light < 102) return mix([26, 56, 69], [76, 105, 123], light / 102);
  return mix([151, 176, 188], [246, 247, 241], (light - 102) / 107);
}

function suitColor(r, g, b) {
  const light = (r + g + b) / 3;
  if (light < 56) return mix([17, 36, 46], [40, 73, 83], light / 56);
  if (r > g * 1.18 && g > b * 1.12 && light > 157) {
    return mix([51, 83, 94], [105, 151, 154], (light - 157) / 80);
  }
  return mix([172, 192, 196], [251, 250, 240], (light - 50) / 95);
}

const floorColor = (r, g, b) => mix([114, 141, 156], [188, 208, 214], (r + g + b) / 590);

async function recolorAtlas(texture, recolor) {
  const { data, info } = await sharp(texture.getImage()).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = recolor(data[i], data[i + 1], data[i + 2]);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  const opts = { raw: { width: info.width, height: info.height, channels: 4 } };
  return sharp(data, opts).resize(512, 512, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
}

async function sourcePart(model, pose) {
  const key = JSON.stringify([model, pose]);
  if (prepared.has(key)) return prepared.get(key);
  const [pack, file] = model.split('/');
  const doc = await io.read(join(input.get(pack), `${file}.glb`));
  const scene = doc.getRoot().listScenes()[0];
  for (const node of doc.getRoot().listNodes()) {
    const pitch = pose?.[node.getName()];
    if (pitch !== undefined) node.setRotation(rotation(0, pitch));
  }
  for (const material of doc.getRoot().listMaterials()) {
    const name = material.getName();
    material.setMetallicFactor(0).setRoughnessFactor(0.82);
    if (model === 'station/chair-armrest') {
      material.setBaseColorFactor(linear('#668e81'));
    } else if (name === 'material-glass') {
      material.setBaseColorFactor(linear(palette.window, 0.60)).setAlphaMode('BLEND');
    } else if (pack === 'space') {
      material.setBaseColorFactor(linear(name === 'metalDark' || name === 'dark' ? palette.dark : palette.frame));
    }
  }
  for (const texture of doc.getRoot().listTextures()) {
    const floor = model === 'modular/template-floor';
    const paletteName = floor ? 'palette-floor' : `palette-${pack}`;
    if (!tinted.has(paletteName)) {
      tinted.set(paletteName, await recolorAtlas(texture, floor ? floorColor : equipmentColor));
    }
    texture.setImage(tinted.get(paletteName)).setName(paletteName);
  }
  const result = { doc, scene, bounds: getBounds(scene) };
  prepared.set(key, result);
  return result;
}

function addShape(doc, scene, part, materials) {
  const { shape, name, size, color, at, pitch } = part;
  const alpha = name.endsWith('guard') ? 0.25 : 1;
  // Clear guards use their own material. Other clear-colored details are opaque.
  const key = alpha < 1 ? 'guard' : color;
  let material = materials.get(key);
  if (!material) {
    material = doc.createMaterial(key).setMetallicFactor(0).setRoughnessFactor(0.8)
      .setBaseColorFactor(linear(palette[color], alpha));
    if (alpha < 1) material.setAlphaMode('BLEND').setDoubleSided(true);
    materials.set(key, material);
  }
  const geometry = shape === 'box' ? new BoxGeometry(...size) : new CylinderGeometry(size[0], size[0], size[1], 16);
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const primitive = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setBuffer(buffer).setType('VEC3').setArray(geometry.attributes.position.array))
    .setAttribute('NORMAL', doc.createAccessor().setBuffer(buffer).setType('VEC3').setArray(geometry.attributes.normal.array))
    .setIndices(doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(geometry.index.array));
  scene.addChild(doc.createNode(name).setTranslation(at).setRotation(rotation(0, pitch))
    .setMesh(doc.createMesh(name).addPrimitive(primitive)));
}

async function labelTrays(doc, scene) {
  const paths = {
    PASS: 'M5 19V5h7v7H5 M17 19V5h7v14 M17 12h7 M36 5h-7v7h7v7h-7 M48 5h-7v7h7v7h-7',
    FAIL: 'M12 5H5v14 M5 12h6 M17 19V5h7v14 M17 12h7 M32 5v14 M28 5h8 M28 19h8 M41 5v14h7',
  };
  const plane = new PlaneGeometry(0.30, 0.065);
  const buffer = doc.getRoot().listBuffers()[0];
  const attribute = (type, values) => doc.createAccessor().setBuffer(buffer).setType(type).setArray(values);
  const positions = attribute('VEC3', plane.attributes.position.array);
  const normals = attribute('VEC3', plane.attributes.normal.array);
  const uv = attribute('VEC2', new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
  const indices = attribute('SCALAR', plane.index.array);
  for (const [label, path] of Object.entries(paths)) {
    const tray = scene.listChildren().find(child => child.getName() === `${label} tray`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 53 24" width="106" height="48"><rect width="53" height="24" fill="#253d4a"/><path d="${path}" fill="none" stroke="#fff" stroke-width="2.4"/></svg>`;
    const texture = doc.createTexture(label).setMimeType('image/png')
      .setImage(await sharp(Buffer.from(svg)).png().toBuffer());
    const material = doc.createMaterial(label).setBaseColorTexture(texture).setMetallicFactor(0);
    const primitive = doc.createPrimitive().setMaterial(material).setIndices(indices)
      .setAttribute('POSITION', positions).setAttribute('NORMAL', normals).setAttribute('TEXCOORD_0', uv);
    tray.addChild(doc.createNode(label).setMesh(doc.createMesh(label).addPrimitive(primitive))
      .setTranslation([0, 0, 0.196]));
  }
}

async function compose(name, recipe) {
  const doc = new Document();
  const scene = doc.createScene(name);
  const materials = new Map();
  for (const part of recipe) {
    if (part.shape) {
      addShape(doc, scene, part, materials);
      continue;
    }
    const source = await sourcePart(part.model, part.pose);
    const children = source.scene.listChildren();
    for (const ext of source.doc.getRoot().listExtensionsUsed()) doc.createExtension(ext.constructor);
    const copied = copyToDocument(doc, source.doc, children);
    place(doc, scene, children.map(child => copied.get(child)), part.model.split('/')[1],
      source.bounds, part.at, part.scale, part.yaw);
  }
  if (name === 'final-test') await labelTrays(doc, scene);
  const bounds = getBounds(scene);
  const children = scene.listChildren();
  for (const child of children) scene.removeChild(child);
  place(doc, scene, children, name, bounds);
  if (name === 'cleanroom-shell') {
    await doc.transform(flatten(), joinMeshes({ keepNamed: false }));
  }
  return doc;
}

async function operator() {
  const doc = await io.read(join(input.get('adventurers'), 'Rogue_Hooded.glb'));
  const scene = doc.getRoot().listScenes()[0];
  const nodes = new Map(doc.getRoot().listNodes().map(node => [node.getName(), node]));
  nodes.get('RogueHooded_Cape').dispose();
  const texture = doc.getRoot().listTextures()[0];
  texture.setImage(await recolorAtlas(texture, suitColor)).setName('palette-suit');
  doc.getRoot().listMaterials()[0].setRoughnessFactor(0.85);
  const rig = scene.listChildren()[0];
  const bounds = getBounds(scene);
  scene.removeChild(rig);
  place(doc, scene, [rig], 'Cleanroom operator', bounds, [0, 0, 0], 1.55 / (bounds.max[1] - bounds.min[1]));

  const animations = new Map();
  for (const [state, [group, clipName]] of Object.entries(animationMap)) {
    if (!animations.has(group)) {
      animations.set(group, await io.read(join(input.get('animations'), `Rig_Medium_${group}.glb`)));
    }
    const library = animations.get(group);
    const source = library.getRoot().listAnimations().find(clip => clip.getName() === clipName);
    if (!source) throw new Error(`Missing Rig_Medium_${group} clip ${clipName}`);
    const accessors = source.listSamplers().flatMap(sampler => [sampler.getInput(), sampler.getOutput()]);
    const copy = copyToDocument(doc, library, accessors);
    const clip = doc.createAnimation(state);
    for (const sourceChannel of source.listChannels()) {
      const joint = sourceChannel.getTargetNode().getName();
      if (!nodes.has(joint)) throw new Error(`Incompatible Rig_Medium joint: ${joint}`);
      const sourceSampler = sourceChannel.getSampler();
      const sampler = doc.createAnimationSampler()
        .setInterpolation(sourceSampler.getInterpolation())
        .setInput(copy.get(sourceSampler.getInput()))
        .setOutput(copy.get(sourceSampler.getOutput()));
      const channel = doc.createAnimationChannel().setTargetPath(sourceChannel.getTargetPath())
        .setTargetNode(nodes.get(joint)).setSampler(sampler);
      clip.addSampler(sampler).addChannel(channel);
    }
  }
  return doc;
}

async function airlock() {
  const doc = await io.read(input.get('airlock'));
  const require = createRequire(import.meta.url);
  const basis = new URL(import.meta.resolve('three/addons/libs/basis/basis_transcoder.js'));
  const js = await readFile(basis, 'utf8');
  const wasmBinary = await readFile(new URL('basis_transcoder.wasm', basis));
  const loadBasis = runInNewContext(`${js}\nBASIS`, {
    process, require, console, __dirname: dirname(fileURLToPath(basis)), TextDecoder,
  });
  const { KTX2File, initializeBasis } = await loadBasis({ wasmBinary });
  initializeBasis();
  for (const texture of doc.getRoot().listTextures()) {
    const ktx = new KTX2File(texture.getImage());
    try {
      const rgba32 = 13;
      if (!ktx.startTranscoding()) throw new Error(`Cannot decode ${texture.getName()}`);
      const width = ktx.getWidth();
      const height = ktx.getHeight();
      const pixels = new Uint8Array(ktx.getImageTranscodedSizeInBytes(0, 0, 0, rgba32));
      if (!ktx.transcodeImage(pixels, 0, 0, 0, rgba32, 0, -1, -1)) {
        throw new Error(`Cannot transcode ${texture.getName()}`);
      }
      const png = await sharp(pixels, { raw: { width, height, channels: 4 } })
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
      texture.setImage(png).setMimeType('image/png');
    } finally {
      ktx.close();
      ktx.delete();
    }
  }
  doc.getRoot().listExtensionsUsed().find(ext => ext.extensionName === 'KHR_texture_basisu').dispose();
  await doc.transform(dequantize());
  const scene = doc.getRoot().listScenes()[0];
  const bounds = getBounds(scene);
  const children = scene.listChildren();
  for (const child of children) scene.removeChild(child);
  place(doc, scene, children, 'Air shower', bounds, [0, 0, 0], 0.67);
  return doc;
}

async function outputGlb(work, name, doc) {
  // EXT_meshopt_compression supports 16- or 32-bit index streams.
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      if (indices?.getArray() instanceof Uint8Array) indices.setArray(Uint16Array.from(indices.getArray()));
    }
  }
  await doc.transform(
    prune({ keepLeaves: name === 'operator' }),
    dedup(),
    textureCompress({ encoder: sharp, resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 15 }),
    unpartition(),
  );
  await io.write(join(work, `${name}.glb`), doc);
}

const work = await mkdtemp(join(tmpdir(), 'agent-office-assets-'));
try {
  await readSources(work);
  const available = [...Object.keys(recipes), 'operator', 'airlock'];
  const names = process.argv.length > 2 ? process.argv.slice(2) : available;
  for (const name of names) {
    if (!available.includes(name)) throw new Error(`Unknown asset: ${name}`);
    const doc = name === 'operator' ? await operator() : name === 'airlock' ? await airlock() : await compose(name, recipes[name]);
    await outputGlb(work, name, doc);
  }
  await mkdir(output, { recursive: true });
  for (const name of names) {
    const data = await readFile(join(work, `${name}.glb`));
    await writeFile(join(output, `${name}.glb`), data);
    console.log(`${name}.glb ${data.length.toLocaleString('en-US')} B`);
  }
  await writeCredits(root, sources, recipes);
} finally {
  await rm(work, { recursive: true, force: true });
}
