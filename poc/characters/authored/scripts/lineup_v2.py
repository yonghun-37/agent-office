"""Blender Cycles studio for the phase-two lineup rows. See lineup_sheet_v2.py."""

import argparse
from math import radians
from pathlib import Path
import sys

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from forms import linear
from people_v2 import KEYS, GENERIC_SWATCHES, character, runtime_material
from rig import pose

args = argparse.ArgumentParser()
args.add_argument("--out", required=True, type=Path)
args.add_argument("--kind", choices=("office", "suit", "swatches", "proof"), required=True)
args.add_argument("--preview", action="store_true")
opt = args.parse_args(sys.argv[sys.argv.index("--") + 1 :])
opt.out.mkdir(parents=True, exist_ok=True)


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def row(keys, kind, output):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 5 if opt.preview else 20
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 3
    scene.world = bpy.data.worlds.new("Diffuse daylight")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.80, 0.85, 0.89, 1)
    bg.inputs[1].default_value = 0.68
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    for loc, power, size, color in [
        ((-2, -5, 7), 540, 7, (1, 0.92, 0.84)),
        ((4, -2, 4), 130, 5, (0.83, 0.91, 1)),
        ((1, 4, 6), 290, 5, (1, 0.95, 0.89)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=loc)
        ob = bpy.context.object
        ob.data.energy, ob.data.size, ob.data.color = power, size, color
        aim(ob, (0, 0, 1))
    bpy.ops.mesh.primitive_plane_add(size=160, location=(0, 0, 0.009))
    floor = bpy.context.object
    mat = bpy.data.materials.new("Neutral studio")
    mat.diffuse_color = linear("F0ECE4")
    floor.data.materials.append(mat)
    stride = 1.30
    for i, key in enumerate(keys):
        idx = KEYS.index(key)
        rig, mesh = character(key, kind == "suit")
        pose(rig, "idle", idx % 5)
        rig.rotation_euler.z = radians([15, 15, 19, 14, 22, 17, 14, 13, 14, 17, 15, 16][idx])
        rig.location.x = (i - (len(keys) - 1) / 2) * stride
        if kind == "swatches":
            for material_slot in mesh.material_slots:
                slot = material_slot.material.get("runtime_slot")
                if slot:
                    swatch = list(GENERIC_SWATCHES.values())[i]
                    material_slot.material = runtime_material(
                        slot, swatch[("Primary", "Secondary", "Accent").index(slot)]
                    )
    target = (0, 0, 0.996)
    bpy.ops.object.camera_add(location=Vector(target) + Vector((0, -16, 1.52)))
    cam = bpy.context.object
    aim(cam, target)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = stride * len(keys)
    scene.camera = cam
    tile = 176 if opt.preview else 300
    scene.render.resolution_x = tile * len(keys)
    scene.render.resolution_y = round(tile * 1.72)
    scene.render.resolution_percentage = 100
    scene.render.filepath = str(opt.out / (output + ".png"))
    bpy.ops.render.render(write_still=True)


if opt.kind == "proof":
    row(("leader", "query", "equipment", "qa", "junior", "senior"), "office", "proof")
elif opt.kind == "swatches":
    row(("generic",) * 3, "swatches", "swatches")
else:
    for i in (0, 1):
        row(KEYS[6 * i : 6 * i + 6], opt.kind, f"{opt.kind}-{i}")
