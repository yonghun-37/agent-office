"""Small ring-based mesh builder. Coordinates in metres: +Z up, -Y forward."""

from math import cos, pi, sin

import bmesh
import bpy
from mathutils import Vector

TAU = 2 * pi


def linear(hexcode):
    srgb = [int(hexcode[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb) + (1,)


def signed_power(x, power):
    return (1 if x >= 0 else -1) * abs(x) ** power


class Fabric:
    """Disconnected sewn/sculpted pieces share one draw material and skeleton."""

    def __init__(self):
        self.points, self.faces, self.colors, self.weights = [], [], [], []
        self.bone = "Spine"

    def rings(self, loops, color, weights=None, closed=True, caps=True):
        n = len(loops[0])
        start = len(self.points)
        rgba = linear(color)
        for row, loop in enumerate(loops):
            for point in loop:
                self.points.append(tuple(point))
                self.colors.append(rgba)
                weight = weights[row] if weights else self.bone
                self.weights.append({weight: 1} if isinstance(weight, str) else weight)
        for row in range(len(loops) - 1):
            a = start + row * n
            for j in range(n if closed else n - 1):
                k = (j + 1) % n
                self.faces.append((a + j, a + k, a + n + k, a + n + j))
        if caps and n > 2:
            a = start + (len(loops) - 1) * n
            self.faces.extend([tuple(start + i for i in reversed(range(n))), tuple(a + i for i in range(n))])

    def loft(self, rows, color, n=14, power=1, weights=None):
        # A row is (z, x centre, y centre, x radius, y radius).
        loops = [
            [
                (
                    x + rx * signed_power(sin(TAU * i / n), power),
                    y - ry * signed_power(cos(TAU * i / n), power),
                    z,
                )
                for i in range(n)
            ]
            for z, x, y, rx, ry in rows
        ]
        self.rings(loops, color, weights)

    def oval(self, center, radii, color, n=12, bands=6, tilt=0):
        cx, cy, cz = center
        rx, ry, rz = radii
        loops = []
        for j in range(bands + 1):
            v = -pi / 2 + 0.018 + (pi - 0.036) * j / bands
            ring = []
            for i in range(n):
                u = TAU * i / n
                x, z = rx * cos(v) * sin(u), rz * sin(v)
                ring.append(
                    (
                        cx + x * cos(tilt) - z * sin(tilt),
                        cy - ry * cos(v) * cos(u),
                        cz + z * cos(tilt) + x * sin(tilt),
                    )
                )
            loops.append(ring)
        self.rings(loops, color)

    def stroke(self, points, color, radius, n=6):
        """Transport a circular section along a polyline, optionally tapered."""
        pts = list(map(Vector, points))
        widths = [radius] * len(pts) if isinstance(radius, (float, int)) else radius
        loops = []
        for i, p in enumerate(pts):
            tangent = (pts[min(i + 1, len(pts) - 1)] - pts[max(0, i - 1)]).normalized()
            ref = Vector((0, 1, 0)) if abs(tangent.y) < 0.85 else Vector((1, 0, 0))
            a = tangent.cross(ref).normalized()
            b = tangent.cross(a)
            loops.append([p + widths[i] * (a * cos(TAU * j / n) + b * sin(TAU * j / n)) for j in range(n)])
        self.rings(loops, color)

    def panel(self, points, color, depth=0.006):
        self.rings([[(x, y + depth, z) for x, y, z in points], points], color)

    def bake(self, name, rig):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        mesh.update()
        # Consistent normals on the hood opening, sweep ends and mirrored pieces.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        colors = mesh.color_attributes.new(name="Cloth", type="FLOAT_COLOR", domain="POINT")
        colors.data.foreach_set("color", [v for rgba in self.colors for v in rgba])
        mat = bpy.data.materials.get("Dyed fabric and porcelain")
        if not mat:
            mat = bpy.data.materials.new("Dyed fabric and porcelain")
            mat.use_nodes = True
            shader = mat.node_tree.nodes.get("Principled BSDF")
            shader.inputs["Roughness"].default_value = 0.81
            shader.inputs["Specular IOR Level"].default_value = 0.24
            node = mat.node_tree.nodes.new("ShaderNodeVertexColor")
            node.layer_name = "Cloth"
            mat.node_tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])
        mesh.materials.append(mat)
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        groups = {b.name: obj.vertex_groups.new(name=b.name) for b in rig.data.bones}
        for i, weights in enumerate(self.weights):
            for bone, weight in weights.items():
                groups[bone].add([i], weight, "REPLACE")
        obj.parent = rig
        mod = obj.modifiers.new("Shared tailoring rig", "ARMATURE")
        mod.object = rig
        return obj
