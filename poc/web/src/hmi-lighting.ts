import { Color, Mesh, MeshStandardMaterial, type Object3D } from 'three';

function rgb(hex: string) {
  return 'vec3(' + new Color(hex).toArray().map(value => value.toFixed(4)).join(', ') + ')';
}

const traceMint = rgb('#71edc6'), traceBlue = rgb('#7fc9f1');
const instrumentScreen = rgb('#163c46'), packageScreen = rgb('#214653');

// The instrument authoring meshes batch the housing and HMI into a single draw.
// Their vertex palette identifies the lit graph traces and the dark LCD substrate.
export function lightHmiScreens(model: Object3D, night: { value: number }) {
  const materials = new Map<MeshStandardMaterial, MeshStandardMaterial>();
  model.traverse(node => {
    if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return;
    const original = node.material;
    if (!original.vertexColors || !['pkg-tooling', 'Powder-coated alloy'].includes(original.name)) return;
    let panel = materials.get(original);
    if (!panel) {
      panel = original.clone();
      panel.onBeforeCompile = shader => {
        shader.uniforms.nightHmi = night;
        shader.vertexShader = 'varying float hmiGlow;\n' + shader.vertexShader.replace('#include <color_vertex>', `
          #include <color_vertex>
          hmiGlow = distance(color.rgb, ${traceMint}) < .018 ||
                    distance(color.rgb, ${traceBlue}) < .018 ? .95 : 0.;
          if (distance(color.rgb, ${instrumentScreen}) < .012 ||
              distance(color.rgb, ${packageScreen}) < .012) hmiGlow = .72;
        `);
        shader.fragmentShader = 'varying float hmiGlow;\nuniform float nightHmi;\n' + shader.fragmentShader.replace(
          '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * hmiGlow * nightHmi;');
      };
      materials.set(original, panel);
    }
    node.material = panel;
  });
}
