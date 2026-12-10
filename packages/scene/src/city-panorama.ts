import * as T from 'three'
import type { cityUniforms } from './lighting.js'

// Trace parallel orthographic sightlines from the openings onto two concentric
// city rings. Each ring has its own parallax but a single world origin and seam.
// The diorama compresses vertical distance so the horizon stays visible when
// looking down into the cutaway. No off-screen pass or per-window texture.
export function cityPanorama(uniforms: ReturnType<typeof cityUniforms>, center: T.Vector2, radius: number) {
  return new T.ShaderMaterial({
    uniforms: { ...uniforms, center: { value: center }, radius: { value: radius } },
    vertexShader: `
      varying vec3 worldPoint;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPoint, 1.);
      }`,
    fragmentShader: `
      uniform vec2 center, lightBearing;
      uniform float radius, night, dusk, dawn;
      uniform vec3 horizon, zenith;
      varying vec3 worldPoint;
      const float tau = 6.2831853;
      float hash(float n) { return fract(sin(n * 53.19 + 7.13) * 4375.35); }
      vec3 ring(vec2 origin, vec3 ray, float r) {
        float facing = dot(origin, ray.xz);
        float t = sqrt(max(0., facing*facing + r*r - dot(origin,origin))) - facing;
        return vec3((origin + t * ray.xz) / r, worldPoint.y + t * ray.y);
      }
      float around(vec2 bearing) { return fract(atan(bearing.x, bearing.y) / tau + .5); }
      void main() {
        vec3 viewRay = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        viewRay /= max(length(viewRay.xz), .001);
        viewRay.y = clamp(viewRay.y, -2., 2.) * .15 / radius;
        vec2 origin = worldPoint.xz - center;
        vec3 farCity = ring(origin, viewRay, radius * 1.32);
        vec3 nearCity = ring(origin, viewRay, radius);
        float y = farCity.z;
        vec3 sky = mix(horizon, zenith, smoothstep(.65, 3.25, y));
        // There is one celestial disc on the outer ring, at the same bearing as the key light.
        float discY = 2.20 - .34*dusk - .20*dawn;
        float disc = length(vec2(length(farCity.xy - lightBearing) * radius * 1.32, y - discY));
        vec3 solar = mix(vec3(1., .84, .50), vec3(.83, .91, 1.), night);
        sky += solar * exp(-2.8 * disc) * (.17 + .18*dusk);
        sky = mix(sky, solar, 1. - smoothstep(.255, .275 + fwidth(disc)*.48, disc));
        float farU = around(farCity.xy);
        vec2 stars = vec2(farU * 501., y * 3.2);
        float st = hash(floor(stars.x) + 701. * floor(stars.y));
        sky += vec3(.48 * night * step(.90, st)
          * (1. - smoothstep(.0, .085, length(fract(stars) - vec2(st, .5)))));

        float farX = farU * floor(radius * 2.5);
        float farRoof = 1.13 + .61 * hash(floor(farX));
        float aa = max(fwidth(y), .012);
        sky = mix(sky, mix(horizon, zenith, .68) * (.69 - .21*night),
          1. - smoothstep(farRoof-aa, farRoof+aa, y));
        float x = around(nearCity.xy) * floor(radius * 1.8);
        float id = floor(x), u = fract(x), h = nearCity.z;
        float roof = .85 + .73*hash(id + 191.) + .13*step(.23,u)*step(u,.78);
        float facade = (1.-smoothstep(roof-aa, roof+aa, h)) * step(.045,u) * step(u,.95);
        vec3 tower = mix(zenith, horizon, .35 + .12*hash(id+19.)) * (.54-.33*night);
        tower *= .85 + .15*step(.23,u);
        vec2 grid = vec2(u*6., h*6.8);
        float lit = step(.58, hash(id*71. + floor(grid.x) + floor(grid.y)*13.));
        vec2 cell = fract(grid);
        float lights = step(.25,cell.x)*step(cell.x,.68)*step(.28,cell.y)*step(cell.y,.65);
        tower += vec3(.86, .49, .22) * lights * lit * (night + .26*dusk + .09*dawn);
        sky = mix(sky, tower, facade);
        gl_FragColor = vec4(sky, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}
