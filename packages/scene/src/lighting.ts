import * as T from 'three'
import type { Office } from '@agent-office/world/scene'

type LightSettings = Office['display']['lighting']
export type LightMode = LightSettings['mode']
export type Phase = Exclude<LightMode, 'auto'>
const phases = ['day', 'sunset', 'night', 'dawn'] as const
type Weights = Record<Phase, number>
const single = (phase: Phase): Weights => ({
  day: Number(phase === 'day'),
  sunset: Number(phase === 'sunset'),
  night: Number(phase === 'night'),
  dawn: Number(phase === 'dawn'),
})

// Sunrise and sunset mark the centers of twilight. Using time since sunrise also
// handles a dawn or a dusk whose transition straddles local midnight.
export function daylightWeights(hour: number, sunrise: number, sunset: number): Weights {
  const daylight = (sunset - sunrise + 24) % 24 || 12
  const t = (hour - sunrise + 48) % 24
  const dayEdge = Math.min(1, daylight / 2),
    nightEdge = Math.min(1, (24 - daylight) / 2)
  const stops: [number, Phase][] = [
    [0, 'dawn'],
    [dayEdge, 'day'],
    [daylight - dayEdge, 'day'],
    [daylight, 'sunset'],
    [daylight + nightEdge, 'night'],
    [24 - nightEdge, 'night'],
    [24, 'dawn'],
  ]
  for (let i = 1; i < stops.length; i++) {
    const [end, to] = stops[i],
      [start, from] = stops[i - 1]
    if (t >= end) continue
    const u = T.MathUtils.smoothstep(t, start, end)
    const weights = single(from)
    weights[from] -= u
    weights[to] += u
    return weights
  }
  return single('dawn')
}

function palette(
  zenith: string,
  horizon: string,
  backdrop: string,
  ambient: string,
  sun: string,
  skyPower: number,
  sunPower: number,
  direction: [number, number, number],
  lamps: number,
) {
  return {
    zenith: new T.Color(zenith),
    horizon: new T.Color(horizon),
    backdrop: new T.Color(backdrop),
    ambient: new T.Color(ambient),
    sun: new T.Color(sun),
    skyPower,
    sunPower,
    direction: new T.Vector3(...direction).normalize(),
    lamps,
  }
}
const palettes = {
  day: palette('#70b7e7', '#eff7ef', '#dce8ea', '#f2f7ff', '#fff0d6', 1.64, 1.72, [-0.28, 1.45, -0.96], 0),
  sunset: palette('#865da1', '#ffb269', '#b08083', '#efb7b0', '#ffb06b', 1.12, 2.25, [-0.85, 0.32, -0.53], 0.48),
  night: palette('#101e48', '#345178', '#222e44', '#a0b6dc', '#c3d9ff', 0.62, 0.39, [-0.21, 0.88, -0.98], 1),
  dawn: palette('#788cc5', '#f5c3b0', '#a3aac8', '#c8c8ed', '#ffdab4', 1.25, 1.57, [0.78, 0.45, -0.62], 0.4),
}

export const cityUniforms = () => ({
  zenith: { value: palettes.day.zenith.clone() },
  horizon: { value: palettes.day.horizon.clone() },
  lightBearing: { value: new T.Vector2(palettes.day.direction.x, palettes.day.direction.z).normalize() },
  daylight: { value: 1 },
  night: { value: 0 },
  dusk: { value: 0 },
  dawn: { value: 0 },
})

export function sceneLighting(
  scene: T.Scene,
  office: Office,
  sky: T.HemisphereLight,
  sun: T.DirectionalLight,
  span: number,
  site: { windows: ReturnType<typeof cityUniforms>; setLampPower: (power: number) => void },
  refreshShadow: () => void,
) {
  const background = new T.Color(),
    mix = new T.Color()
  scene.background = background
  const direction = new T.Vector3(),
    lastShadow = new T.Vector3()
  let weights: Weights = single('day'),
    target = weights
  let prevMode: LightMode | undefined,
    prevMinute = -1,
    first = true,
    settled = false,
    lastBake = -Infinity
  return function update(mode: LightMode, time: number, dt: number, reduced: boolean, at?: number) {
    const minute = mode === 'auto' ? Math.floor((at ?? Date.now()) / 60000) : -1
    if (mode !== prevMode || minute !== prevMinute) {
      if (mode === 'auto') {
        const local = new Date(minute * 60000)
        const { sunrise, sunset } = office.display.lighting
        target = daylightWeights(local.getHours() + local.getMinutes() / 60, sunrise, sunset)
      } else target = single(mode)
      prevMode = mode
      prevMinute = minute
      settled = false
    }
    if (settled) return
    const rate = first || reduced ? 1 : 1 - Math.exp(-dt * 5)
    first = false
    settled = true
    for (const phase of phases) {
      weights[phase] = T.MathUtils.lerp(weights[phase], target[phase], rate)
      if (Math.abs(weights[phase] - target[phase]) < 0.002) weights[phase] = target[phase]
      else settled = false
    }
    const uniforms = site.windows
    let lamps = 0
    sky.intensity = sun.intensity = 0
    for (const color of [background, sky.color, sun.color, uniforms.zenith.value, uniforms.horizon.value])
      color.setRGB(0, 0, 0)
    direction.set(0, 0, 0)
    for (const phase of phases) {
      const p = palettes[phase],
        w = weights[phase]
      background.add(mix.copy(p.backdrop).multiplyScalar(w))
      sky.color.add(mix.copy(p.ambient).multiplyScalar(w))
      sun.color.add(mix.copy(p.sun).multiplyScalar(w))
      uniforms.zenith.value.add(mix.copy(p.zenith).multiplyScalar(w))
      uniforms.horizon.value.add(mix.copy(p.horizon).multiplyScalar(w))
      direction.addScaledVector(p.direction, w)
      sky.intensity += w * p.skyPower
      sun.intensity += w * p.sunPower
      lamps += w * p.lamps
    }
    uniforms.lightBearing.value.set(direction.x, direction.z).normalize()
    uniforms.daylight.value = weights.day + 0.50 * weights.sunset + 0.33 * weights.dawn
    uniforms.night.value = weights.night
    uniforms.dusk.value = weights.sunset
    uniforms.dawn.value = weights.dawn
    site.setLampPower(lamps)
    // Hold the sun fixed between shadow bakes so shadows follow the light.
    direction.normalize()
    if ((settled || time - lastBake >= 350) && direction.distanceToSquared(lastShadow) > 0.00001) {
      sun.position.copy(direction).multiplyScalar(span).add(sun.target.position)
      refreshShadow()
      lastShadow.copy(direction)
      lastBake = time
    }
  }
}
