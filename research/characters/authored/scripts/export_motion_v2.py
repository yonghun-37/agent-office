"""Bake motion into an independent glTF 2.0 node hierarchy and animation bank.

Blender's skin exporter elides bones on unskinned armatures. We serialize the
evaluated joint-local transforms directly so the bank carries no dummy skin.
Run via blender -b -P scripts/export_motion_v2.py [-- --out DIRECTORY].
"""

import argparse
import json
import struct
import sys
from dataclasses import asdict
from math import pi
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from motion_v2 import CLIPS, FPS, apply_pose
from rig_v2 import skeleton


def xyz(q):
    return [q.x, q.y, q.z, q.w]


class Bank:
    def __init__(self):
        self.binary = bytearray()
        self.doc = {
            "asset": {
                "version": "2.0",
                "generator": "Agent Office Blender motion baker",
            },
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [],
            "animations": [],
            "buffers": [],
            "bufferViews": [],
            "accessors": [],
        }

    def accessor(self, values, kind):
        index = len(self.doc["accessors"])
        flat = [component for value in values for component in value]
        chunk = struct.pack(f"<{len(flat)}f", *flat)
        self.doc["bufferViews"].append(
            {"buffer": 0, "byteOffset": len(self.binary), "byteLength": len(chunk)}
        )
        spec = {
            "bufferView": index,
            "componentType": 5126,
            "count": len(values),
            "type": kind,
        }
        if kind == "SCALAR":
            spec.update(min=[min(flat)], max=[max(flat)])
        self.doc["accessors"].append(spec)
        self.binary.extend(chunk)
        return index

    def write(self, path):
        self.doc["buffers"] = [{"byteLength": len(self.binary)}]
        doc = json.dumps(self.doc, ensure_ascii=False, separators=(",", ":")).encode(
            "utf8"
        )
        doc += b" " * (-len(doc) % 4)
        with path.open("wb") as f:
            f.write(
                struct.pack(
                    "<4sIIII",
                    b"glTF",
                    2,
                    28 + len(doc) + len(self.binary),
                    len(doc),
                    0x4E4F534A,
                )
            )
            f.write(doc)
            f.write(struct.pack("<I4s", len(self.binary), b"BIN\0"))
            f.write(self.binary)


def bake(out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig = skeleton()
    bones = list(rig.data.bones)
    bank = Bank()
    nodes = bank.doc["nodes"]
    nodes.append({"name": rig.name, "children": []})
    ids = {b.name: i + 1 for i, b in enumerate(bones)}
    rest = {}
    for b in bones:
        parent = ids[b.parent.name] if b.parent else 0
        local = (
            b.parent.matrix_local.inverted()
            if b.parent
            else Matrix.Rotation(-pi / 2, 4, "X")
        )
        m = local @ b.matrix_local
        trans, rot, _ = m.decompose()
        nodes.append({"name": b.name, "translation": list(trans), "rotation": xyz(rot)})
        nodes[parent].setdefault("children", []).append(ids[b.name])
        rest[b.name] = (trans, rot)
    time_accessors = {}
    for name, clip in CLIPS.items():
        if clip.frames not in time_accessors:
            time_accessors[clip.frames] = bank.accessor(
                [(i / FPS,) for i in range(clip.frames + 1)], "SCALAR"
            )
        keys = {b.name: [] for b in bones if b.use_deform}
        pelvis = []
        for i in range(clip.frames + 1):
            apply_pose(rig, name, i / clip.frames)
            for key, sequence in keys.items():
                p = rig.pose.bones[key]
                rest_location, rest_rotation = rest[key]
                q = (rest_rotation @ p.rotation_quaternion).normalized()
                if sequence and q.dot(sequence[-1]) < 0:
                    q.negate()
                sequence.append(q)
                if key == "Hips":
                    pelvis.append(rest_location + rest_rotation @ p.location)
        anim = {
            "name": name,
            "channels": [],
            "samplers": [],
            "extras": {"loop": clip.loop, "label": clip.label},
        }
        bank.doc["animations"].append(anim)

        def channel(bone, path, values, kind):
            sampler = len(anim["samplers"])
            accessor = bank.accessor(values, kind)
            anim["samplers"].append(
                {
                    "input": time_accessors[clip.frames],
                    "output": accessor,
                    "interpolation": "LINEAR",
                }
            )
            anim["channels"].append(
                {"sampler": sampler, "target": {"node": ids[bone], "path": path}}
            )

        for bone, sequence in keys.items():
            # Constant non-bind poses matter when playing a clip independently.
            # Quaternion signs are equivalent, including after a full turn.
            if any(abs(q.dot(rest[bone][1])) < 1 - 2e-7 for q in sequence):
                channel(bone, "rotation", [xyz(q) for q in sequence], "VEC4")
        if any((p - rest["Hips"][0]).length > 1e-6 for p in pelvis):
            channel("Hips", "translation", pelvis, "VEC3")
    out.mkdir(parents=True, exist_ok=True)
    bank.write(out / "animations.glb")
    meta = {
        "fps": FPS,
        "clips": [
            {"name": name, **asdict(clip), "duration": clip.frames / FPS}
            for name, clip in CLIPS.items()
        ],
    }
    (out / "clips.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )
    print(f"Baked {len(CLIPS)} clips on {len(bones)} joints to {out}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "--out", type=Path, default=Path(__file__).resolve().parents[1] / ".work-v2/raw"
    )
    bake(
        p.parse_args(
            sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
        ).out
    )
