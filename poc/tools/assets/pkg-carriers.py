"""Build package transport carriers. blender -b -P pkg-carriers.py -- RAW_DIR [PREVIEW.png]"""
import argparse
import math
import sys
from importlib import import_module
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
equipment = import_module('pkg-equipment')
ALUMINIUM = '#c6d1d2'
BRUSHED = '#899da3'
GRAPHITE = '#344953'
TEAL = '#468d87'
PCB = '#217453'
GOLD = '#dcb36c'
COPPER = '#d98c51'
LEVELS = 14
FILLED = (0, 1, 3, 4, 6, 8, 10, 12)
PITCH = .047
DEPTH = {'magazine': .90, 'wafer-frame-cassette': 1.04}


class Part(equipment.Part):
    """Keep stamped strips and thin extrusions planar. Round only substantial edges."""

    def box(self, x, y, z, w, h, d, finish, bevel=.012):
        if min(w, h, d) > .034:
            return super().box(x, y, z, w, h, d, finish, bevel)
        rim = [(w/2, d/2), (w/2, -d/2), (-w/2, -d/2), (-w/2, d/2)]
        if h <= .006:  # Printed contacts, traces and wafer scribe lines.
            self.solid([(x + dx, y + h/2, z + dz) for dx, dz in rim], [(0, 1, 2, 3)], finish)
            return
        self.rings([[(x + dx, y + dy, z + dz) for dx, dz in rim]
                    for dy in (-h/2, h/2)], finish)


def slot_height(index):
    return .18 + index * PITCH


def rack(depth, wafer):
    s = Part()
    half = depth / 2
    # Open side walls: the continuous guide teeth are visible even in vacant slots.
    for side in (-1, 1):
        x = side * .497
        s.box(x, .055, 0, .086, .11, depth, GRAPHITE)
        s.box(x, .844, 0, .086, .074, depth, ALUMINIUM)
        for z in (half - .055, -.09, -half + .055):
            s.box(x, .47, z, .059, .79, .073, ALUMINIUM)
            s.box(side * .527, .47, z, .010, .76, .018, BRUSHED)
        for i in range(LEVELS):
            y = slot_height(i)
            s.box(side * .472, y, 0, .082, .018, depth - .085, BRUSHED, .004)
            s.box(side * .463, y + .008, half - .058, .06, .012, .038,
                  GRAPHITE if i % 5 else GOLD, .003)
    s.box(0, .066, 0, 1.01, .066, depth - .10, BRUSHED)
    s.box(0, .085, half - .032, 1.035, .14, .052, ALUMINIUM)
    s.box(0, .085, half - .009, .862, .115, .018, GRAPHITE, .006)
    s.box(0, .85, -half + .033, 1.016, .057, .065, ALUMINIUM)
    # An undercut flange sits directly over the carrier centre of mass.
    s.box(0, .866, 0, 1.036, .055, .093, TEAL)
    s.box(0, .926, 0, .206, .088, .153, GRAPHITE, .009)
    s.box(0, .978, 0, .322, .044, .259, ALUMINIUM, .015)
    # Retaining bar across the back stops strips or frames at insertion depth.
    s.box(0, .46, -half + .025, .085, .76, .041, TEAL)
    if wafer:
        for side in (-1, 1):
            s.box(side * .28, .10, .04, .062, .06, depth - .16, GRAPHITE)
    return s


def pcb_strip():
    s = Part()
    s.box(0, .011, 0, .941, .022, .67, PCB, .005)
    # Gold-plated edge contacts, repeated substrate units and traces on the mask.
    for i in range(14):
        x = (i - 6.5) * .059
        s.box(x, .023, .308, .024, .003, .052, GOLD)
    for row in range(3):
        for col in range(5):
            x, z = (col - 2) * .174, (row - 1) * .175
            s.box(x, .024, z, .079, .004, .082, '#9bb696')
            s.box(x, .027, z, .061, .006, .066, '#304653')
            for sign in (-1, 1):
                s.box(x + sign * .057, .023, z, .030, .002, .008, GOLD)
    return s


def leadframe():
    s = Part()
    # Stamped copper matrix with open windows and a die paddle on each tie bar.
    for col in range(6):
        x = (col - 2.5) * .181
        s.box(x, .008, 0, .036 if col in (0, 5) else .014, .016, .66, COPPER)
    for row in range(4):
        z = (row - 1.5) * .211
        s.box(0, .008, z, .93, .016, .025, COPPER)
    for row in range(3):
        z = (row - 1) * .211
        s.box(0, .008, z, .92, .013, .014, COPPER)
        for col in range(5):
            x = (col - 2) * .181
            s.box(x, .009, z, .096, .018, .108, COPPER)
            for sign in (-1, 1):
                s.box(x + sign * .026, .008, z, .012, .012, .183, COPPER)
    return s


def tape_frame():
    s = Part()
    # Flat-sided stainless ring fits between guides. Blue tape shows around silicon.
    n = 48
    rings = []
    for radius, y in ((.495, .003), (.495, .020), (.399, .020), (.399, .003)):
        ring = []
        for i in range(n):
            a = math.tau * i / n
            x, z = radius * math.cos(a), -radius * math.sin(a)
            ring.append((max(-.469, min(.469, x)), y, max(-.46, min(.46, z))))
        rings.append(ring)
    s.rings(rings, ALUMINIUM, closed=True)
    s.disc(0, .011, 0, .402, .010, '#78bcca', n=n)
    s.disc(0, .016, 0, .315, .014, '#526c9d', n=n)
    for i in range(-2, 3):
        offset = i * .106
        chord = 2 * math.sqrt(.31 ** 2 - offset ** 2)
        s.box(offset, .024, 0, .004, .001, chord, '#99b8c6')
        s.box(0, .024, offset, chord, .001, .004, '#99b8c6')
    return s


def build(directory):
    directory.mkdir(parents=True, exist_ok=True)
    for name, depth in DEPTH.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        wafer = name == 'wafer-frame-cassette'
        mats = equipment.palette()
        shader = mats['detail'].node_tree.nodes['Principled BSDF']
        shader.inputs['Metallic'].default_value = .32
        shader.inputs['Roughness'].default_value = .42
        rack(depth, wafer).mesh('Body', mats, metres_per_unit=1)
        shared = {}
        for i, slot in enumerate(FILLED):
            shape = tape_frame if wafer else (pcb_strip, leadframe)[i % 2]
            label = f'Payload{i + 1:02d}'
            if shape in shared:
                obj = bpy.data.objects.new(label, shared[shape])
                bpy.context.collection.objects.link(obj)
            else:
                obj = shape().mesh(label, mats, metres_per_unit=1)
                shared[shape] = obj.data
            obj.location.z = slot_height(slot) + .009
        bpy.ops.export_scene.gltf(filepath=str(directory / (name + '.glb')), export_format='GLB',
            export_animations=False, export_texcoords=False, export_cameras=False, export_lights=False)


def preview(directory, path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1440, 824
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Studio')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (.73, .82, .85, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = .59
    scene.world = world
    toward = Vector((2.65, -6.8, 3.68)).normalized()
    center = Vector((0, 0, .49))
    bpy.ops.object.camera_add(location=center + toward * 8)
    cam = bpy.context.object
    cam.rotation_euler = (-toward).to_track_quat('-Z', 'Y').to_euler()
    cam.data.type, cam.data.ortho_scale = 'ORTHO', 3.45
    scene.camera = cam
    right = cam.rotation_euler.to_matrix() @ Vector((1, 0, 0))
    up = cam.rotation_euler.to_matrix() @ Vector((0, 1, 0))
    ink = equipment.material('Print', '#234754')
    white = equipment.material('Label ink', '#f4f2dd')

    def text(value, size, mat, pos, rotation, alignment='CENTER'):
        curve = bpy.data.curves.new(value, 'FONT')
        curve.body, curve.size, curve.align_x = value, size, alignment
        obj = bpy.data.objects.new(value, curve)
        scene.collection.objects.link(obj)
        obj.location, obj.rotation_euler = pos, rotation
        curve.materials.append(mat)

    for i, (name, depth) in enumerate(DEPTH.items()):
        offset = right * ((i - .5) * 1.64)
        before = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(directory / (name + '.glb')))
        for obj in set(scene.objects) - before:
            if obj.parent is None:
                obj.location += offset
        text(('PKG  /  LOT  037', 'WAFER  /  LOT  014')[i], .052, white,
             offset + Vector((0, -depth/2 - .001, .067)), (math.pi/2, 0, 0))
        text(('LEADFRAME & SUBSTRATE MAGAZINE', 'WAFER FRAME CASSETTE')[i],
             .062, ink, center + offset - up * .82 + toward * 2, cam.rotation_euler)
    bpy.ops.mesh.primitive_plane_add(size=200)
    bpy.context.object.location.z = -.002
    bpy.context.object.data.materials.append(equipment.material('Surface', '#e4eae6'))
    for direction, power, angle in [((-4, -5, 8), 2.6, .36), ((4, 2, 5), .95, .49)]:
        bpy.ops.object.light_add(type='SUN')
        light = bpy.context.object
        light.rotation_euler = (-Vector(direction)).to_track_quat('-Z', 'Y').to_euler()
        light.data.energy, light.data.angle = power, angle
    path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('raw_dir', type=Path)
    parser.add_argument('preview', type=Path, nargs='?')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    build(args.raw_dir)
    if args.preview:
        preview(args.raw_dir, args.preview)
