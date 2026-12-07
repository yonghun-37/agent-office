"""Headless Blender entry point. Raw Cycles image passes also drive the proof sheets."""

import argparse
import sys
from math import radians
from pathlib import Path

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from forms import linear
from people import KEYS, character
from rig import pose

p = argparse.ArgumentParser()
p.add_argument("job", choices=["lineup", "turn", "pose", "scene", "export"])
p.add_argument("--out", required=True, type=Path)
p.add_argument("--rev", type=int, default=3)
p.add_argument("--suit", action="store_true")
p.add_argument("--member", choices=KEYS, default="query")
p.add_argument("--zoom", type=int, choices=[1, 2], default=1)
args = p.parse_args(sys.argv[sys.argv.index("--") + 1 :])
args.out.mkdir(parents=True, exist_ok=True)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def box(name, loc, dims, color, bevel=0.02):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    ob = bpy.context.object
    ob.name = name
    for v in ob.data.vertices:
        for i in range(3):
            v.co[i] *= dims[i]
    mat = bpy.data.materials.get(color)
    if not mat:
        mat = bpy.data.materials.new(color)
        mat.diffuse_color = linear(color)
    ob.data.materials.append(mat)
    if bevel:
        mod = ob.modifiers.new("Pressed edge", "BEVEL")
        mod.width = bevel
        mod.segments = 3
        ob.modifiers.new("Broad faces", "WEIGHTED_NORMAL")
    return ob


def aim(ob, point):
    ob.rotation_euler = (Vector(point) - ob.location).to_track_quat("-Z", "Y").to_euler()


def studio():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    pref = bpy.context.preferences.addons["cycles"].preferences
    for api in ["OPTIX", "CUDA"]:
        devices = pref.get_devices_for_type(api)
        if any(d.type == api for d in devices):
            pref.compute_device_type = api
            for d in devices:
                d.use = d.type == api
            scene.cycles.device = "GPU"
            break
    scene.cycles.samples = 24 if args.rev >= 3 else 16
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.world = bpy.data.worlds.new("Daylight")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.81, 0.86, 0.9, 1)
    bg.inputs[1].default_value = 0.85 if args.rev >= 3 else 0.65
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    for loc, power, size, col in [
        ((-3, -5, 7), 490, 6, (1, 0.91, 0.82)),
        ((4, -2, 4), 145, 5, (0.83, 0.91, 1)),
        ((1, 4, 6), 330, 4, (1, 0.95, 0.89)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=loc)
        lamp = bpy.context.object
        lamp.data.energy = power
        lamp.data.shape = "DISK"
        lamp.data.size = size
        lamp.data.color = col
        aim(lamp, (0, 0, 1))
    box("Cyclorama", (0, 0, -0.061), (180, 180, 0.12), "F0F2EB" if args.rev >= 3 else "E1E6E3", 0)


def shot(name, res, scale, target, direction):
    scene = bpy.context.scene
    direction = Vector(direction).normalized()
    bpy.ops.object.camera_add(location=Vector(target) + direction * 19)
    camera = bpy.context.object
    aim(camera, target)
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = scale
    scene.camera = camera
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.filepath = str(args.out / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def place(k, x=0, y=0, yaw=0, kind="idle", suit=False):
    r, _m = character(k, suit, args.rev)
    r.location = (x, y, 0)
    r.rotation_euler.z = radians(yaw)
    pose(r, kind, KEYS.index(k), args.rev)
    return r


def desk(x, y, top=0.94, keyboard=True):
    box("Laminated ash", (x, y, top - 0.032), (1.92, 0.82, 0.064), "C2AA8B")
    for dx in [-0.82, 0.82]:
        for dy in [-0.30, 0.30]:
            box(
                "Steel leg", (x + dx, y + dy, (top - 0.064) / 2), (0.047, 0.047, top - 0.064), "697B7B", 0.007
            )
    if keyboard:
        box("Monitor foot", (x, y - 0.21, top + 0.015), (0.31, 0.18, 0.029), "708181")
        box("Display stem", (x, y - 0.23, top + 0.145), (0.059, 0.045, 0.27), "728487")
        box("Display case", (x, y - 0.24, top + 0.40), (0.77, 0.046, 0.44), "52666A")
        box("Slate screen", (x, y - 0.211, top + 0.40), (0.71, 0.014, 0.376), "829E9C")


def chair(x, y):
    box("Seat", (x, y, 0.375), (0.54, 0.46, 0.084), "91A6A1", 0.04)
    box("Seat back", (x, y + 0.21, 0.631), (0.53, 0.072, 0.39), "91A6A1", 0.03)
    for dx in [-0.20, 0.20]:
        for dy in [-0.16, 0.16]:
            box("Seat leg", (x + dx, y + dy, 0.177), (0.04, 0.04, 0.35), "607471", 0.008)


def typing():
    r = place(args.member, kind="sit")
    chair(0, 0.055)
    # Fit the middle key row to the actual deformed mitten surfaces.
    mesh = r.children[0].evaluated_get(bpy.context.evaluated_depsgraph_get())
    contacts = []
    for side in ["L", "R"]:
        group = mesh.vertex_groups["Hand." + side].index
        palm = [
            mesh.matrix_world @ v.co
            for v in mesh.data.vertices
            if any(g.group == group and g.weight > 0.99 for g in v.groups)
        ]
        contacts.append(min(palm, key=lambda v: v.z))
    center = (contacts[0] + contacts[1]) * 0.5
    pitch = abs(contacts[0].x - contacts[1].x) / 7
    deck = center.z - 0.0095
    desk(0, center.y - 0.24, deck - 0.023)
    box("Keyboard", (0, center.y, deck - 0.011), (pitch * 14.6, 0.20, 0.022), "667778", 0.012)
    for i in range(14):
        for j in range(3):
            box(
                "Keycap",
                ((i - 6.5) * pitch, center.y + (j - 1) * 0.051, deck + 0.005),
                (pitch * 0.86, 0.040, 0.009),
                "C6D1CA",
                0.003,
            )
    print("TYPING palm contacts", [tuple(v) for v in contacts], "keycap surface", deck + 0.0095)


def run():
    if args.job == "export":
        for k in KEYS:
            for suit in [False, True]:
                clear()
                rig, mesh = character(k, suit, args.rev)
                bpy.ops.export_scene.gltf(
                    filepath=str(args.out / (mesh.name + ".glb")),
                    export_format="GLB",
                    export_animations=False,
                    export_yup=True,
                    export_materials="EXPORT",
                    export_vertex_color="MATERIAL",
                    export_all_vertex_colors=False,
                )
        return
    clear()
    studio()
    if args.job == "lineup":
        for i, k in enumerate(KEYS):
            place(k, (i - 2) * 1.28, yaw=([24, 18, 26, 19, 28][i] if args.rev >= 3 else 18), suit=args.suit)
        name = "suit" if args.suit else "office"
        shot(name, (1800, 780), 6.48, (0, 0, 1.07), (0, -1, 0.165))
    if args.job == "turn":
        for i, yaw in enumerate([0, 90, 180, 32]):
            place(args.member, (i - 1.5) * 1.3, yaw=yaw, suit=args.suit)
        shot(
            args.member + ("-suit" if args.suit else "-office"),
            (1480, 740),
            5.35,
            (0, 0, 1.08),
            (0, -1, 0.085),
        )
    if args.job == "pose":
        typing()
        shot("typing", (860, 720), 2.9, (0, -0.20, 0.93), (1, -0.86, 0.55))
        shot("keys", (640, 360), 1.32, (0, -0.43, 0.82), (0, -0.9, 1.7))
        clear()
        studio()
        place(args.member, kind="walk", yaw=36)
        shot("walk", (650, 720), 2.60, (0, 0, 1.07), (0, -1, 0.16))
    if args.job == "scene":
        for i, (x, y, yaw) in enumerate(
            [(-4, 1, 25), (-1.8, 0.1, 5), (0.2, 1.1, -15), (2.1, -0.4, 42), (3.8, 0.7, -9)]
        ):
            rig = place(KEYS[i], x, y, yaw)
            view = Vector((0.45, -1.28, 1.18)).normalized()
            right = Vector((0, 0, 1)).cross(view).normalized()
            up = view.cross(right)
            mesh = rig.children[0].evaluated_get(bpy.context.evaluated_depsgraph_get())
            projected = [(mesh.matrix_world @ v.co).dot(up) for v in mesh.data.vertices]
            print("PROJECTED", KEYS[i], round((max(projected) - min(projected)) * 20 * args.zoom, 1), "px")
        for x, y in [(-3, 2.7), (0, 2.9), (3.3, 2.9), (-3.2, -2.3), (2.3, -2.4)]:
            desk(x, y)
        box("Office carpet", (0, 0.12, -0.03), (11.4, 7.65, 0.07), "B6C6BC")
        shot(
            "office-" + str(args.zoom) + "x",
            (324 * args.zoom, 154 * args.zoom),
            16.2,
            (0, 0.35, 0.79),
            (0.45, -1.28, 1.18),
        )


run()
