"""At each authored frame intersect deformed glove triangles with the head, jacket and legs."""
import argparse
import json
import sys
from pathlib import Path
from collections import Counter
from itertools import chain

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import bpy
from mathutils.bvhtree import BVHTree
from motion import NEW, sample
from people_v2 import character
from rig_v2 import skeleton


def modular_character(key, suit, decoded):
    # The browser binds these world-space meshes to a single copy of the kit rig.
    # Its width multiplier scales the whole model, preserving intersections.
    catalog_path = Path(__file__).resolve().parents[3] / "web/public/assets/characters/avatar-catalog.json"
    catalog = json.loads(catalog_path.read_text())
    look = catalog["presets"][key]
    parts = [("eyes", look["eyes"]), ("brows", look["brows"])]
    if suit:
        parts += [("body", look["body"] + "-suit"), ("uniform", catalog["suits"][look["top"]]["overlay"])]
        accessories = [a for a in look["accessories"] if a in ("round-glasses", "square-glasses")]
    else:
        parts += [(category, look[category]) for category in ("body", "mouth", "hair", "top", "bottom", "shoes")]
        accessories = look["accessories"]
    parts += [("accessories", a) for a in accessories]
    meshes = []
    for category, item in parts:
        if item == "bald":
            continue
        previous = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(decoded / "parts" / category / (item + ".glb")))
        created = set(bpy.data.objects) - previous
        for obj in created:
            if obj.type == "MESH" and any(mod.type == "ARMATURE" for mod in obj.modifiers):
                transform = obj.matrix_world.copy()
                obj.parent = None
                obj.matrix_world = transform
                obj.modifiers.clear()
                meshes.append(obj)
        for obj in created:
            if obj not in meshes:
                bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    assert bpy.ops.object.join() == {"FINISHED"}
    mesh = bpy.context.active_object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    rig = skeleton()
    mesh.modifiers.new(name="Shared rig", type="ARMATURE").object = rig
    return rig, mesh


def check(key, suit, decoded=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig, mesh = modular_character(key, suit, decoded) if decoded else character(key, suit)
    mesh.data.calc_loop_triangles()
    # Body surfaces also include hair, hood, mask, belt, legs and boots.
    # Ignore sleeves that surround their own wrists by design.
    groups = [group.name for group in mesh.vertex_groups]
    drivers = [groups[max(vertex.groups, key=lambda g: g.weight).group] for vertex in mesh.data.vertices]
    faces = {"body": [], "hands": []}
    body_bones = []
    for triangle in mesh.data.loop_triangles:
        face = tuple(triangle.vertices)
        driver = Counter(drivers[i] for i in face).most_common(1)[0][0]
        if driver.startswith("Hand."):
            faces["hands"].append(face)
        elif not driver.startswith(("UpperArm.", "Forearm.")):
            faces["body"].append(face)
            body_bones.append(driver)
    assert faces["body"] and faces["hands"]
    # Index each submesh compactly to avoid converting all vertices twice per BVH.
    pieces = {}
    for name, tris in faces.items():
        indices = sorted(set(chain.from_iterable(tris)))
        index = {i: j for j, i in enumerate(indices)}
        pieces[name] = indices, [tuple(index[i] for i in f) for f in tris]
    failures = {}
    frames = 0
    for name, clip in NEW.items():
        # The matching removal traverses exactly the same authored poses in reverse.
        if name.startswith("degown_"):
            continue
        hits = []
        furthest = 0.0
        for frame in range(clip.frames + 1):
            sample(rig, name, frame / clip.frames)
            bpy.context.view_layer.update()
            surface = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get()).data.vertices
            probe = surface[pieces["hands"][0][0]].co
            if frame == 0:
                initial = probe.copy()
            furthest = max(furthest, (probe - initial).length)
            def bvh(key):
                ids, triangles = pieces[key]
                return BVHTree.FromPolygons([surface[i].co for i in ids], triangles, all_triangles=True)
            pairs = bvh("body").overlap(bvh("hands"))
            if pairs:
                hits.append((frame, sorted({body_bones[i] for i, _ in pairs})))
            frames += 1
        assert furthest > .04, f"Hand vertices did not move in {name}"
        if hits:
            failures[name] = hits
    print(key, "suit" if suit else "office", frames, "frames", failures, flush=True)
    return bool(failures)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("roles", nargs="+")
    parser.add_argument("--parts", type=Path, help="Decoded production parts from avatar/pack.mjs --check DIRECTORY")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    failed = False
    for key in args.roles:
        for suit in [False, True]:
            failed |= check(key, suit, args.parts)
    if failed:
        raise RuntimeError("Glove intersected body geometry")
