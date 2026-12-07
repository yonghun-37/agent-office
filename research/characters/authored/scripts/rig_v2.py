"""Phase-two shared bind. Blender -Y faces forward, +Z is up."""

import bpy

from rig import skeleton as original_skeleton


def body_z(z):
    return 0.94 * min(z, 1.425) + 0.86 * max(0.0, z - 1.425)


def skeleton():
    rig = original_skeleton()
    bpy.ops.object.mode_set(mode="EDIT")
    bones = rig.data.edit_bones
    for b in bones:
        b.head.z = body_z(b.head.z)
        b.tail.z = body_z(b.tail.z)
    # Local socket axes match glTF world axes at bind (local Y is bone length).
    for name, parent, origin in [
        ("hand_R_prop", "Hand.R", (-0.38, -0.057, body_z(0.802))),
        ("hand_L_prop", "Hand.L", (0.38, -0.057, body_z(0.802))),
        ("head_top", "Head", (0, 0, 2.04)),
    ]:
        socket = bones.new(name)
        socket.head = origin
        socket.tail = (origin[0], origin[1], origin[2] + 0.05)
        socket.parent = bones[parent]
        socket.use_deform = False
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig
