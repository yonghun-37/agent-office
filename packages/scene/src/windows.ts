import * as T from 'three'
import { zoneOf, type Bounds, type Office } from '@agent-office/world/scene'
import { cityUniforms } from './lighting.js'

// The panorama is clipped by the actual wall openings. World-scale horizontal
// coordinates keep buildings and window lights the same size after a resize.
function skyline(uniforms: ReturnType<typeof cityUniforms>, interior: boolean) {
  return new T.ShaderMaterial({
    uniforms,
    side: T.DoubleSide,
    vertexShader: `
      varying vec2 pane;
      void main() {
        pane = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec3 zenith, horizon;
      uniform float night, dusk, dawn;
      varying vec2 pane;
      float hash(float x) { return fract(sin(x*12.9898+78.23)*43758.5453); }
      void main() {
        float x = pane.x, y = pane.y;
        vec3 sky = mix(horizon,zenith,smoothstep(0.08,1.,y));
        float sunX = mix(9.6, 23., dusk);
        vec2 disk = vec2((x-sunX)/3.3, y-(.60+.20*night));
        float radius = length(disk);
        sky += vec3(.5,.31,.11)*(1.-smoothstep(0.,.54,radius))*(1.-night);
        sky = mix(sky,mix(vec3(1.,.9,.61),vec3(.73,.85,1.),night),
          1.-smoothstep(.095,.105,radius));
        vec2 stars = vec2(x*2.8, y*9.);
        vec2 cell = floor(stars);
        float seed = hash(cell.x + cell.y*67.);
        float star = step(.86,seed)*(1.-smoothstep(.015,.064,length(fract(stars)-vec2(seed,.6))));
        sky += vec3(star*night*.67);
        float farId = floor(x*1.25);
        float farRoof = .16 + hash(farId+31.)*.19;
        if (y < farRoof) sky = mix(horizon,zenith,.63)*(.62-.23*night);
        float id = floor(x/.96), roof = .09+.21*hash(id+73.);
        float facadeX = fract(x/.96);
        if (y < roof && facadeX < .91) {
          sky = mix(zenith,horizon,.32)*(.39-.22*night);
          vec2 windows = vec2(facadeX*5., y*24.);
          float lit = step(.44,hash(id*51.+floor(windows.x)+floor(windows.y)*13.));
          vec2 local = fract(windows);
          float opening = step(.24,local.x)*step(local.x,.70)*step(.20,local.y)*step(local.y,.58);
          sky += vec3(1.,.62,.27)*opening*lit*(night+.24*dusk+.12*dawn);
        }
        // Interior light reflected along the sill, with the skyline visible through the pane.
        ${interior ? `
          float wash = .23 + .77 * pow(.5 + .5 * cos(x * .96), 3.);
          float glassGlow = (.3 + .7 * (1. - smoothstep(0., .86, y))) * wash;
          sky += vec3(.21, .102, .036) * glassGlow * (night + .48*dusk + .4*dawn);
        ` : ''}
        gl_FragColor = vec4(sky, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

export function buildWalls(scene: T.Scene, office: Office, barriers: Bounds[]) {
  const windows = cityUniforms(),
    panorama = skyline(windows, true),
    fabPanorama = skyline(windows, false)
  const cube = new T.BoxGeometry()
  const solid = new T.MeshStandardMaterial({ roughness: 0.68, metalness: 0.1 })
  const glass = new T.MeshStandardMaterial({
    color: '#a4cbd3',
    side: T.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  })
  const pieces: { matrix: T.Matrix4; color: T.Color }[] = []
  const frame = new T.Object3D(),
    piece = new T.Object3D()
  function block(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
    piece.position.set(x, y, z)
    piece.scale.set(w, h, d)
    piece.updateMatrix()
    pieces.push({ matrix: frame.matrix.clone().multiply(piece.matrix), color: new T.Color(color) })
  }
  function mount(x: number, z: number, angle: number) {
    frame.position.set(x, 0, z)
    frame.rotation.y = angle
    frame.updateMatrix()
  }
  const floors = Object.values(office.world.rooms).filter(room => !room.parent)
  const originX = Math.min(...floors.map(room => room.bounds[0]))
  const originZ = Math.min(...floors.map(room => room.bounds[1]))
  for (const wall of Object.values(office.world.walls)) {
    const [x, z] = wall.from,
      dx = wall.to[0] - x,
      dz = wall.to[1] - z,
      length = Math.hypot(dx, dz)
    let start = 0
    const segment = (end: number) => {
      const w = end - start
      if (w <= 0) return
      const mid = (start + end) / 2
      mount(x + (dx * mid) / length, z + (dz * mid) / length, -Math.atan2(dz, dx))
      const exterior = wall.kind === 'window'
      block(0, 0.24, 0, w, 0.48, wall.thickness ?? 0.16, '#849999')
      if (wall.kind === 'low') return
      const h = exterior ? 3.26 : 1.3
      const geo = new T.PlaneGeometry(w, h)
      if (exterior) {
        const uv = geo.attributes.uv
        const direction = Math.sign(Math.abs(dx) >= Math.abs(dz) ? dx : dz)
        const offset = ((x - originX) * dx + (z - originZ) * dz) / length
        for (let i = 0; i < uv.count; i++)
          uv.setX(i, direction * (offset + start + uv.getX(i) * w))
      }
      const windowMaterial = zoneOf(office, wall.room) === 'cleanroom' ? fabPanorama : panorama
      const pane = new T.Mesh(geo, exterior ? windowMaterial : glass)
      pane.position.y = 0.48 + h / 2
      pane.updateMatrix()
      pane.applyMatrix4(frame.matrix)
      scene.add(pane)
      block(0, 0.51 + h, 0, w, 0.085, 0.2, '#577178')
      if (exterior) {
        block(0, 0.5, 0, w, 0.095, 0.42, '#d0d6d0')
        block(0, 0.49 + h * 0.77, 0, w, 0.04, 0.11, '#698489')
      }
      const count = Math.ceil(w / (exterior ? 3.4 : 2.6))
      for (let j = 0; j <= count; j++) block(w * (j / count - 0.5), 0.48 + h / 2, 0, 0.07, h, 0.14, '#577178')
    }
    for (const o of [...wall.openings].sort((a, b) => a.at - b.at)) {
      segment(o.at - o.width / 2)
      start = o.at + o.width / 2
    }
    segment(length)
  }
  for (const [x, z, r, b] of barriers) {
    const horizontal = r - x >= b - z,
      w = horizontal ? r - x : b - z,
      depth = horizontal ? b - z : r - x
    mount((x + r) / 2, (z + b) / 2, horizontal ? 0 : -Math.PI / 2)
    block(0, 1.26, 0, w, 2.52, depth, '#c3d5d6')
    block(0, 0.15, 0, w, 0.3, depth + 0.035, '#729298')
    block(0, 2.52, 0, w, 0.105, depth + 0.065, '#78999d')
    block(0, 1.49, 0, w, 0.065, depth + 0.025, '#398786')
    const count = Math.ceil(w / 2.65)
    for (let j = 0; j <= count; j++)
      block(w * (j / count - 0.5), 1.26, 0, 0.036, 2.52, depth + 0.02, '#9eafb1')
  }
  const walls = new T.InstancedMesh(cube, solid, pieces.length)
  for (const [i, p] of pieces.entries()) {
    walls.setMatrixAt(i, p.matrix)
    walls.setColorAt(i, p.color)
  }
  walls.castShadow = walls.receiveShadow = true
  scene.add(walls)
  return windows
}
