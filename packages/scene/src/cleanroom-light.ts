import * as T from 'three'

// The fab uses diffuse ceiling illumination on its own surfaces. Keep one
// material variant per source, so shared GLBs can still be used in either zone.
export class CleanroomLight {
  private variants = new WeakMap<T.Material, T.Material>()
  private sources = new WeakMap<T.Material, T.Material>()
  private active = new WeakMap<T.Object3D, boolean>()

  private material(material: T.Material, enabled: boolean): T.Material {
    const original = this.sources.get(material) ?? material
    if (!enabled || !(original instanceof T.MeshStandardMaterial)) return original
    const cached = this.variants.get(original)
    if (cached) return cached
    const lit = original.clone()
    lit.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `
        #include <lights_fragment_end>
        vec3 ceilingDirection = mat3(viewMatrix) * vec3(-.22,.95,.22);
        float ceiling = .42 + .53 * max(dot(normal, ceilingDirection), 0.);
        reflectedLight.indirectDiffuse = diffuseColor.rgb * vec3(.89,.96,1.) * ceiling;
        reflectedLight.directDiffuse *= .16;
        reflectedLight.directSpecular *= .35;
      `,
      )
    }
    this.variants.set(original, lit)
    this.sources.set(lit, original)
    return lit
  }

  set(root: T.Object3D, enabled: boolean) {
    if ((this.active.get(root) ?? false) === enabled) return
    root.traverse((node) => {
      // A mount, outfit or hoist can acquire an authored GLB after the floor loads.
      if (!this.active.has(node) && !(node instanceof T.Mesh))
        node.addEventListener('childadded', (e) => this.set(e.child, this.active.get(node) === true))
      this.active.set(node, enabled)
      if (node instanceof T.Mesh)
        node.material = Array.isArray(node.material)
          ? node.material.map((m) => this.material(m, enabled))
          : this.material(node.material, enabled)
    })
  }
}
