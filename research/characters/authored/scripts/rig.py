from math import radians

import bpy
from mathutils import Quaternion, Vector


def skeleton():
    arm = bpy.data.armatures.new("Office • shared bind")
    rig = bpy.data.objects.new("Engineer", arm)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")

    def bone(name, head, tail, parent=None):
        b = arm.edit_bones.new(name)
        b.head, b.tail = head, tail
        if parent:
            b.parent = arm.edit_bones[parent]

    bone("Hips", (0, 0, 0.72), (0, 0, 0.90))
    bone("Spine", (0, 0, 0.90), (0, 0, 1.36), "Hips")
    bone("Neck", (0, 0, 1.36), (0, 0, 1.47), "Spine")
    bone("Head", (0, 0, 1.47), (0, 0, 2.13), "Neck")
    for s, side in [(1, "L"), (-1, "R")]:
        bone("UpperArm." + side, (s * 0.253, 0, 1.303), (s * 0.342, -0.008, 1.065), "Spine")
        bone("Forearm." + side, (s * 0.342, -0.008, 1.065), (s * 0.379, -0.037, 0.828), "UpperArm." + side)
        bone("Hand." + side, (s * 0.379, -0.037, 0.828), (s * 0.388, -0.051, 0.73), "Forearm." + side)
        bone("Thigh." + side, (s * 0.138, 0, 0.73), (s * 0.148, -0.014, 0.418), "Hips")
        bone("Shin." + side, (s * 0.148, -0.014, 0.418), (s * 0.153, 0, 0.13), "Thigh." + side)
        bone("Foot." + side, (s * 0.153, 0, 0.13), (s * 0.153, -0.145, 0.071), "Shin." + side)
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def turn(rig, name, axis, angle):
    b = rig.pose.bones[name]
    local = b.bone.matrix_local.to_quaternion().inverted() @ Vector(axis)
    b.rotation_quaternion = Quaternion(local, radians(angle))


def pose(rig, kind, index=0, rev=3):
    for i, side in enumerate(["L", "R"]):
        s = [1, -1][i]
        if kind == "sit":
            turn(rig, "Thigh." + side, (1, 0, 0), -84)
            turn(rig, "Shin." + side, (1, 0, 0), 83)
            turn(rig, "UpperArm." + side, (1, 0, 0), -30)
            upper = rig.pose.bones["UpperArm." + side]
            local_up = upper.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, 1))
            upper.rotation_quaternion = Quaternion(local_up, radians(-s * 24)) @ upper.rotation_quaternion
            turn(rig, "Forearm." + side, (1, 0, 0), -59)
            turn(rig, "Hand." + side, (1, 0, 0), 10)
        elif kind == "walk":
            turn(rig, "Thigh." + side, (1, 0, 0), s * 29)
            turn(rig, "Shin." + side, (1, 0, 0), 22 if s > 0 else 3)
            turn(rig, "Foot." + side, (1, 0, 0), -18 if s > 0 else 26)
            turn(rig, "UpperArm." + side, (1, 0, 0), -s * 25)
            turn(rig, "Forearm." + side, (1, 0, 0), -14)
        else:
            turn(rig, "UpperArm." + side, (0, 1, 0), s * (5 + i))
            turn(
                rig,
                "Forearm." + side,
                (1, 0, 0),
                (
                    [[-21, -7], [-10, -34], [-23, -9], [-12, -38], [-25, -16]][index][i]
                    if rev >= 3
                    else -7 - i * 3
                ),
            )
    if kind == "sit":
        rig.location.z -= 0.29
        turn(rig, "Head", (1, 0, 0), 7)
    elif kind == "idle":
        turn(rig, "Head", (0, 1, 0), [-2, 2, 1, -3, 3][index])
    bpy.context.view_layer.update()
    if kind == "walk":
        mesh = rig.children[0].evaluated_get(bpy.context.evaluated_depsgraph_get())
        floor = min((mesh.matrix_world @ v.co).z for v in mesh.data.vertices)
        rig.location.z -= floor - 0.003
        bpy.context.view_layer.update()
