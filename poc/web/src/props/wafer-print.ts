import * as THREE from 'three';
import { propScale, type PropParams } from './catalog.ts';

/** A framed wafer inspection print, facing local +Z with its lower rail at Y=0. */
export function buildWaferPrint(group: THREE.Group, params?: PropParams) {
  const palette = new Map(Object.entries(params?.colors ?? {}).map(([hex, value]) => [hex.toLowerCase(), value]));
  const color = (hex: string) => palette.get(hex) ?? hex;
  const ink = color('#263e49');
  const paper = color('#e8e3cd');
  const accent = params?.accent ?? color('#82b8aa');
  group.scale.set(...propScale(params?.scale));
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.3, .08),
    new THREE.MeshStandardMaterial({ color: color('#917552'), roughness: .86 }));
  frame.position.y = .65;
  group.add(frame);

  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 405;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, 600, 405);

  // The flat and individual dies are printed into one texture, including at distant zoom.
  ctx.save();
  ctx.beginPath();
  ctx.arc(183, 202, 151, 0, 2 * Math.PI);
  ctx.clip();
  ctx.beginPath();
  ctx.rect(0, 0, 400, 343);
  ctx.clip();
  ctx.fillStyle = paper;
  ctx.fillRect(31, 50, 304, 294);
  const tones = [accent, color('#6f9fa8'), color('#8eabb5'), color('#b8c0ac'), color('#ceab87')];
  for (let row = 0; row < 18; row++) {
    for (let col = 0; col < 18; col++) {
      const band = Math.floor((row + col * .7) / 4);
      ctx.fillStyle = tones[band % tones.length];
      ctx.fillRect(31 + col * 18, 50 + row * 18, 16.5, 16.5);
    }
  }
  ctx.restore();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  function caption() {
    ctx.fillStyle = ink;
    ctx.fillRect(355, 0, 245, 405);
    ctx.fillStyle = accent;
    ctx.fillRect(370, 103, 54, 7);
    ctx.font = '600 21px "IBM Plex Sans KR", sans-serif';
    ctx.fillText('WAFER MAP', 370, 150);
    ctx.fillStyle = paper;
    ctx.font = '700 44px "IBM Plex Sans KR", sans-serif';
    ctx.fillText(params?.label ?? '수율 분석실', 369, 214, 207);
    ctx.font = '500 19px "IBM Plex Sans KR", sans-serif';
    ctx.fillText('DIE INSPECTION', 370, 254);
    tones.forEach((tone, index) => {
      ctx.fillStyle = tone;
      ctx.fillRect(370 + index * 23, 283, 19, 7);
    });
    map.needsUpdate = true;
  }
  caption();
  void document.fonts.ready.then(caption);
  const print = new THREE.Mesh(new THREE.PlaneGeometry(1.81, 1.21), new THREE.MeshStandardMaterial({ map, roughness: 1 }));
  print.position.set(0, .65, .041);
  group.add(print);
}
