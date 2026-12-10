"""Blender 4.5: bake the 46 original clips and thirteen airlock clips at 24 fps."""
import json
import os
import sys
from pathlib import Path
from math import sin, pi

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(os.environ["CHARACTER_KIT"]) / "scripts"))
import export_motion_v2 as baker
from mathutils import Vector
from motion_v2 import Body, Clip, apply_pose as original_pose, gesture, ramp, rotation

# Durations are intervals. Markers are the first frame in the destination outfit.
GOWNS = {
    "classic": ("정석 착용", 102, 44),
    "hop": ("서두르는 착용", 74, 31),
    "check": ("꼼꼼한 점검", 94, 56),
    "boots": ("부츠 먼저", 100, 64),
    "wave": ("손 흔들며 착용", 84, 50),
}
SHOWERS = {"turn": ("양팔 들어 회전", 96), "jog": ("제자리 달리기", 72), "shake": ("팔 털기", 84)}
NEW = {}
MARKERS = {}
for prefix in ("gown", "degown"):
    for kind, (label, frames, marker) in GOWNS.items():
        name = f"{prefix}_{kind}"
        label = label if prefix == "gown" else label.replace("착용", "").strip() + " 탈의"
        MARKERS[name] = marker if prefix == "gown" else frames - marker
        NEW[name] = Clip(label, frames, False, MARKERS[name] / frames)
for kind, (label, frames) in SHOWERS.items():
    NEW[f"air_shower_{kind}"] = Clip(label, frames, False, .45)

# Wrist targets in the rig's bind space (X outward, -Y forward, Z up).
# Mirrored targets stay outside the coat as they travel towards the face or feet.
REST = (.43, -.08, .81)
HOOD = (.45, -.29, 1.52)
ZIP_LOW = (.12, -.31, .91)
ZIP_HIGH = (.12, -.36, 1.28)
CUFF = (.20, -.38, 1.13)
BOOT = (.395, -.33, .91)
OPEN = (.51, -.15, 1.08)
WAVE = (.52, -.15, 1.47)


def sample(rig, name, t):
    if name not in NEW:
        return original_pose(rig, name, t)
    reverse = name.startswith("degown_")
    if reverse:
        t = 1 - t
    kind = name.rsplit("_", 1)[-1]
    body = Body(rig)
    arms = {}
    height = jump = yaw = lean = tilt = nod = gaze = 0
    feet = {"L": 0.0, "R": 0.0}

    def reach(side, keyframes):
        # Smooth wrist travel in front of the torso, with an independent palm pitch.
        left = (0, REST, -18)
        for right in [*keyframes, (1, REST, -18)]:
            if t <= right[0]:
                amount = ramp(t, left[0], right[0])
                p = Vector(left[1]).lerp(Vector(right[1]), amount)
                # Departures from a zipper or lapel arc around the jacket front.
                p.y -= .45 * abs(left[1][0] - right[1][0]) * sin(pi * amount)
                p.x *= 1 if side == "L" else -1
                pitch = left[2] + (right[2] - left[2]) * amount
                arms[side] = p, rotation(pitch)
                return
            left = right

    if kind == "classic":
        # Lift hood rim, pull the central zip, bend to boots, seat glove cuffs.
        for side in feet:
            zip_pose = ZIP_HIGH if side == "R" else (.30, -.32, 1.18)
            reach(side, [(.17, HOOD, -132), (.23, HOOD, -140), (.31, ZIP_LOW, -68),
                         (.43, zip_pose, -108), (.49, zip_pose, -108), (.64, BOOT, -20),
                         (.73, BOOT, -20), (.85, CUFF, -85), (.9, OPEN, -72)])
        stoop = gesture(t, .47, .63, .69, .80)
        height = -.21 * stoop
        lean = 27 * stoop
        nod = 16 * stoop - 6 * gesture(t, .04, .15, .20, .29)
    elif kind == "hop":
        # Crouch to take the suit, jump through the opening, then tug both sleeves.
        crouch = gesture(t, .01, .23, .27, .35) + .65 * gesture(t, .50, .58, .62, .75)
        airborne = sin(pi * ramp(t, .33, .55))
        height = -.14 * crouch
        jump = .19 * airborne
        lean = 17 * crouch
        nod = 15 * crouch - 8 * airborne
        for side in feet:
            feet[side] = (.09 if side == "L" else .045) * airborne
            reach(side, [(.22, BOOT, -30), (.27, BOOT, -30), (.40, (.55, -.22, 1.39), -120),
                         (.50, (.55, -.22, 1.42), -128), (.68, ZIP_HIGH, -95), (.82, OPEN, -70)])
    elif kind == "check":
        # Look left/right as in a mirror, seat mask with both hands, snap one cuff.
        left = gesture(t, .02, .16, .25, .39)
        right = gesture(t, .25, .39, .45, .54)
        gaze = 24 * left - 20 * right
        tilt = 6 * (left - right)
        nod = 13 * gesture(t, .63, .75, .85, .98)
        for side in feet:
            mask = (.16, -.405, 1.40)
            cuff = (.15 if side == "R" else .04, -.39, 1.11)
            release = (.13 if side == "R" else .46, -.36, 1.14)
            reach(side, [(.20, OPEN, -65), (.35, OPEN, -65), (.49, mask, -125),
                         (.60, mask, -132), (.73, cuff, -85), (.80, cuff, -85),
                         (.84, release, -95), (.88, release, -90)])
    elif kind == "boots":
        # Hold each raised shin in succession, then pull the coverall up at the waist.
        for side, a, b, c, d in [("L", .02, .16, .24, .36), ("R", .30, .43, .51, .64)]:
            lift = gesture(t, a, b, c, d)
            feet[side] = .20 * lift
            height -= .10 * lift
            lean += 24 * lift
            tilt += (5 if side == "R" else -5) * lift
            nod += 12 * lift
            reach(side, [(b, BOOT, -28), (c, BOOT, -28), (d, REST, -18),
                         (.65, (.49, -.16, .85), -30), (.72, ZIP_LOW, -72), (.82, ZIP_HIGH, -102), (.89, OPEN, -70)])
    elif kind == "wave":
        # Wave away from the face, slip the open sleeve on, then straighten the lapels.
        gaze = -24 * gesture(t, .03, .16, .38, .53)
        tilt = -9 * gesture(t, .04, .17, .36, .50)
        reach("R", [(.17, WAVE, -152), (.23, (.61, -.12, 1.40), -125),
                    (.29, WAVE, -155), (.35, (.61, -.12, 1.40), -125),
                    (.40, WAVE, -150), (.53, (.53, -.17, 1.14), -75),
                    (.60, (.64, -.15, 1.23), -94), (.75, ZIP_HIGH, -105)])
        reach("L", [(.28, (.32, -.27, .97), -48), (.48, ZIP_LOW, -65),
                    (.58, CUFF, -91), (.75, (.20, -.33, 1.24), -106)])
    elif kind == "turn":
        yaw = 360 * ramp(t, .10, .91)
        for side in feet:
            reach(side, [(.22, (.58, -.20, 1.49), -132), (.78, (.58, -.20, 1.49), -132)])
    elif kind == "jog":
        activity = gesture(t, 0, .13, .87, 1)
        stride = sin(6 * pi * t)
        height = -.035 * activity
        jump = .04 * stride**2 * activity
        lean = 7 * activity
        for side, sign in [("L", 1), ("R", -1)]:
            phase = sign * stride
            feet[side] = .16 * max(0, phase) * activity
            p = Vector((.47, -.09, .83)).lerp(Vector((.41, -.24 + .12 * phase, 1.07 - .11 * phase)), activity)
            p.x *= sign
            arms[side] = p, rotation(-18 - 64 * activity)
    else:  # Alternating sharp sleeve shakes, elbows held well clear of the waist.
        activity = gesture(t, .02, .18, .83, .98)
        rattle = sin(10 * pi * t)
        tilt = 7 * rattle * activity
        for side, sign in [("L", 1), ("R", -1)]:
            phase = sign * rattle
            p = Vector(REST).lerp(Vector((.55 + .055 * phase, -.15, .99 + .14 * phase)), activity)
            p.x *= sign
            arms[side] = p, rotation(-18 + (-57 + 23 * phase) * activity)

    body.height(height + jump)
    body.angles("Hips", z=yaw)
    body.angles("Spine", lean, tilt)
    body.angles("Head", nod, -tilt / 2, gaze)
    for side in feet:
        if height or jump or feet[side]:
            body.leg(side, -.50 * feet[side], feet[side], height)
        p, orient = arms[side]
        body.arm(side, p, orient)


if __name__ == "__main__":
    # Reuse the kit's exact joint naming, basis conversion and quaternion continuity.
    baker.CLIPS = {**baker.CLIPS, **NEW}
    baker.apply_pose = sample
    output = Path(sys.argv[sys.argv.index("--") + 1])
    baker.bake(output)
    metadata = json.loads((output / "clips.json").read_text())
    for clip in metadata["clips"]:
        if clip["name"] in MARKERS:
            clip["suitSwapFrame"] = MARKERS[clip["name"]]
    (output / "clips.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n")
