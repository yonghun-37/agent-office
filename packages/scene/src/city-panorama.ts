import * as T from 'three'
import type { OfficeTheme } from '@agent-office/world/scene'
import type { cityUniforms } from './lighting.js'

// Trace parallel orthographic sightlines from the openings onto concentric
// city rings. Each ring has its own parallax but a single world origin and seam.
// The diorama compresses vertical distance so the horizon stays visible when
// looking down into the cutaway. No off-screen pass or per-window texture.
const seasons = { default: 0, spring: 1, summer: 2, autumn: 3, winter: 4 } as const

// Linear-sRGB swatches for the park outside the windows.
const parkGrass = {
  default: new T.Color(.29, .39, .25), spring: new T.Color(.27, .45, .24),
  summer: new T.Color(.105, .30, .17), autumn: new T.Color(.44, .30, .15),
  winter: new T.Color(.75, .83, .87),
}

export function cityPanorama(uniforms: ReturnType<typeof cityUniforms>, center: T.Vector2, radius: number,
  theme: OfficeTheme = 'default', planting?: T.Texture) {
  return new T.ShaderMaterial({
    uniforms: {
      ...uniforms, center: { value: center }, radius: { value: radius },
      season: { value: seasons[theme] }, grass: { value: parkGrass[theme] }, planting: { value: planting ?? null },
    },
    vertexShader: `
      varying vec3 worldPoint;
      void main() {
        worldPoint = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPoint, 1.);
      }`,
    fragmentShader: `
      uniform vec2 center, lightBearing;
      uniform float radius, night, dusk, dawn, season;
      uniform vec3 horizon, zenith, grass;
      uniform sampler2D planting;
      varying vec3 worldPoint;
      const float tau = 6.2831853;
      float hash(float n) { return fract(sin(n * 53.19 + 7.13) * 4375.35); }
      vec3 ring(vec2 origin, vec3 ray, float r) {
        float facing = dot(origin, ray.xz);
        float t = sqrt(max(0., facing*facing + r*r - dot(origin,origin))) - facing;
        return vec3((origin + t * ray.xz) / r, worldPoint.y + t * ray.y);
      }
      float around(vec2 bearing) { return fract(atan(bearing.x, bearing.y) / tau + .5); }
      // Project a continuous park belt onto a city ring. Atlas tiles have transparent
      // margins; the integer cell count closes the belt at the azimuth wrap.
      vec3 parkBelt(vec3 city, vec3 point, float r, bool foreground) {
        float angle = around(point.xy), phase = tau*angle;
        float bank = foreground ? .25+.07*sin(7.*phase)+.04*sin(17.*phase)
                                : .38+.095*sin(5.*phase);
        float height = point.z-bank;
        float cells = floor(r*(foreground ? 2.85 : 5.2));
        float x = angle*cells;
        float id = floor(x), seed = hash(id+29.);
        float scale = (foreground ? 1.42 : .71) * (.90+.20*seed);
        vec2 uv = vec2((fract(x)-.5)*1.18+.5+.09*(seed-.5),height/scale);
        float flip = seed>.5 ? -1. : 1.;
        uv.x = .5 + flip*(uv.x-.5);
        // Clamp in the empty margin so neighboring atlas tiles cannot bleed in.
        uv = clamp(uv,vec2(.005),vec2(.995));
        uv.x = (mod(id,3.)+uv.x)/3.;
        // Select the mip from the continuous bearing, not from a jump between atlas tiles.
        vec2 tangent = vec2(point.y,-point.x)*cells*flip*1.18/(3.*tau);
        vec4 tree = textureGrad(planting,uv,
          vec2(dot(tangent,dFdx(point.xy)),dFdx(height)/scale),
          vec2(dot(tangent,dFdy(point.xy)),dFdy(height)/scale));
        tree.a *= step(0.,height)*step(height,scale);

        vec3 ambient = mix(vec3(1.),vec3(.19,.25,.39),night)
          * mix(vec3(1.),vec3(.95,.69,.52),dusk) * mix(vec3(1.),vec3(.83,.83,.95),dawn);
        vec3 ground = grass, leaves = tree.rgb;
        float aa = max(fwidth(height),.002);
        if (foreground) {
          float path = 1.-smoothstep(.022,.022+aa,abs(height+.105));
          ground = mix(grass,season==4. ? vec3(.55,.65,.71) : vec3(.55,.49,.39),path);
          float shadow = 1.-smoothstep(.05,.50,length(vec2(fract(x)-.54,height*10.)));
          ground *= 1.-.20*shadow;
        } else {
          ground = mix(grass,horizon,.19);
          leaves = mix(leaves,horizon,.26);
        }
        city = mix(city,ground*ambient,1.-smoothstep(-aa,aa,height));
        vec3 lit = leaves*ambient;
        if (foreground && season==4.) {
          // Only the amber bulbs baked between the snowy branches gain emission.
          float bulb = smoothstep(.18,.48,tree.r-tree.b)*smoothstep(.34,.66,tree.r);
          lit += vec3(.97,.54,.16)*bulb*(night+.38*dusk);
        }
        return mix(city,lit,tree.a);
      }
      void main() {
        vec3 viewRay = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        viewRay /= max(length(viewRay.xz), .001);
        viewRay.y = clamp(viewRay.y, -2., 2.) * .15 / radius;
        vec2 origin = worldPoint.xz - center;
        vec3 farCity = ring(origin, viewRay, radius * 1.32);
        vec3 nearCity = ring(origin, viewRay, radius);
        float y = farCity.z;
        float winter = float(season == 4.);
        vec3 h0 = horizon, z0 = zenith;
        // Preserve the warm horizon at dusk and the lilac light before sunrise.
        float clearDay = max(0.,1.-night-dusk-dawn);
        if (season==1.) h0 = mix(h0,vec3(.97,.82,.83),.34*clearDay);
        if (season==2.) z0 *= mix(vec3(1.),vec3(.77,.94,1.10),clearDay);
        if (season==3.) h0 *= mix(vec3(1.),vec3(1.03,.89,.75),clearDay);
        if (season==4.) z0 = mix(z0,vec3(.59,.71,.80),.54*clearDay);
        vec3 sky = mix(h0,z0,smoothstep(.65,3.25,y));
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
        float cap = winter * smoothstep(roof-.055-aa, roof-.055+aa, h);
        tower = mix(tower, mix(vec3(.79,.85,.90),horizon*.92,night+.48*dusk+.30*dawn), cap);
        sky = mix(sky, tower, facade);

        if (season > .5) {
          float parkRadius = radius - 4.;
          sky = parkBelt(sky, ring(origin,viewRay,radius-1.5), radius-1.5, false);
          sky = parkBelt(sky, ring(origin,viewRay,parkRadius), parkRadius, true);
          // Static marks share ring coordinates across every pane, with no time uniform.
          if (season != 2.) {
            vec2 grid = vec2(farU*floor(radius*12.), y*5.8);
            vec2 cell = floor(grid);
            float seed = hash(cell.x+313.*cell.y);
            vec2 mark = fract(grid)-vec2(.2+.6*seed,.2+.6*hash(seed*31.));
            mark.x = mark.x*3.1 + mark.y*.29;
            float dotSize = length(mark * vec2(1.,winter>.5 ? 1. : 2.2));
            float mote = step(winter>.5 ? .68 : .87,seed)*(1.-smoothstep(.034,.087,dotSize));
            vec3 color = winter>.5 ? vec3(.87,.91,.96) : season==1. ? vec3(.94,.67,.74) : vec3(.78,.35,.105);
            sky = mix(sky, color, mote*(.70-.35*night));
          }
        }
        gl_FragColor = vec4(sky, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}
