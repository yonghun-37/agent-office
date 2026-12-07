"""Shared in-place motion. A pose can be sampled directly or baked at 24 fps.

Angles are anatomical rotations about Blender's bind-space axes. Interaction
poses place wrists with a two-link solve so grips land at repeatable positions.
"""

from dataclasses import dataclass
from math import cos, pi, radians, sin, sqrt

from mathutils import Euler, Quaternion, Vector

FPS = 24


@dataclass(frozen=True)
class Clip:
    label: str
    frames: int  # number of intervals, inclusive samples run from 0 to frames
    loop: bool
    representative: float


CLIPS = {
    "idle": Clip("대기", 72, True, 0.25),
    "idle_look_around": Clip("둘러보기", 96, True, 0.27),
    "idle_stretch": Clip("기지개", 84, False, 0.56),
    "walk": Clip("걷기", 26, True, 0.05),
    "walk_fast": Clip("빠르게 걷기", 22, True, 0.08),
    "run": Clip("달리기", 18, True, 0.21),
    "sit_down": Clip("의자에 앉기", 32, False, 0.57),
    "sit_idle": Clip("앉아서 대기", 72, True, 0.25),
    "stand_up": Clip("일어서기", 28, False, 0.55),
    "typing": Clip("타이핑", 32, True, 0.21),
    "typing_fast": Clip("빠른 타이핑", 24, True, 0.33),
    "mouse_click": Clip("마우스 클릭", 30, False, 0.5),
    "read_screen": Clip("화면 읽기", 80, True, 0.55),
    "think": Clip("생각하기", 64, True, 0.42),
    "talk": Clip("말하기", 54, True, 0.27),
    "talk_listen": Clip("경청하기", 68, True, 0.38),
    "nod_yes": Clip("끄덕이기", 30, False, 0.29),
    "shake_no": Clip("고개 젓기", 32, False, 0.30),
    "wave": Clip("손 흔들기", 50, False, 0.44),
    "point": Clip("가리키기", 42, False, 0.55),
    "present": Clip("발표하기", 68, False, 0.54),
    "cheer": Clip("환호", 52, False, 0.53),
    "celebrate_jump": Clip("축하 점프", 36, False, 0.47),
    "sad": Clip("낙담", 72, False, 0.68),
    "error_shock": Clip("깜짝 놀람", 37, False, 0.36),
    "facepalm": Clip("이마 짚기", 63, False, 0.54),
    "coffee_drink": Clip("커피 마시기", 72, False, 0.55),
    "carry_box": Clip("운반함 들기", 64, True, 0.30),
    "push_cart": Clip("카트 밀기", 34, True, 0.16),
    "scan_badge": Clip("출입증 태그", 50, False, 0.57),
    "air_shower_spin": Clip("에어샤워 회전", 96, False, 0.47),
    "gown_up": Clip("방진복 착용", 64, False, 0.57),
    "wait_tap_foot": Clip("발로 박자 맞추기", 50, True, 0.35),
    "sleep_doze": Clip("꾸벅꾸벅 졸기", 144, True, 0.58),
}
TAU = 2 * pi
I = Quaternion()


def ease(v):
    v = min(1.0, max(0.0, v))
    return v * v * (3 - 2 * v)


def ramp(t, start, end):
    return ease((t - start) / (end - start))


def gesture(t, a=0.04, b=0.33, c=0.73, d=0.98):
    return ramp(t, a, b) * (1 - ramp(t, c, d))


def rotation(x=0, y=0, z=0):
    return Euler(tuple(map(radians, (x, y, z))), "XYZ").to_quaternion()


class Body:
    def __init__(self, rig):
        self.bones = rig.pose.bones
        self.rest = {b.name: b.bone.matrix_local.to_quaternion() for b in self.bones}
        for b in self.bones:
            b.rotation_quaternion = I
        self.bones["Hips"].location = (0, 0, 0)

    def rotate(self, name, q):
        rest = self.rest[name]
        self.bones[name].rotation_quaternion = rest.inverted() @ q @ rest

    def angles(self, name, x=0, y=0, z=0):
        self.rotate(name, rotation(x, y, z))

    def height(self, z):
        self.bones["Hips"].location = self.rest["Hips"].inverted() @ Vector((0, 0, z))

    def reach(self, names, target, hint, end_rotation, relax=0.0):
        upper, lower, end = names
        a, b, c = [self.bones[n].bone.head_local for n in names]
        d = Vector(target) - a
        axis = d.normalized()
        ab, bc = (b - a).length, (c - b).length
        length = min(ab + bc - 0.0001, max(abs(ab - bc) + 0.0001, d.length))
        pole = Vector(hint)
        pole = (pole - pole.dot(axis) * axis).normalized()
        along = (ab * ab - bc * bc + length * length) / (2 * length)
        joint = a + along * axis + sqrt(max(0, ab * ab - along * along)) * pole
        q1 = (b - a).rotation_difference(joint - a)
        q2 = (q1 @ (c - b)).rotation_difference(a + axis * length - joint) @ q1
        self.rotate(upper, q1)
        self.rotate(lower, q1.inverted() @ q2)
        self.rotate(end, (q2.inverted() @ end_rotation).slerp(I, relax))

    def leg(self, side, y, lift, pelvis, pitch=0):
        s = 1 if side == "L" else -1
        names = [n + "." + side for n in ("Thigh", "Shin", "Foot")]
        ankle = self.bones[names[2]].bone.head_local
        self.reach(
            names,
            (ankle.x, y, ankle.z + lift - pelvis),
            (s * 0.04, -1, 0),
            rotation(pitch),
        )

    def arm(self, side, target, end_rotation, relax=0.0):
        s = 1 if side == "L" else -1
        names = [n + "." + side for n in ("UpperArm", "Forearm", "Hand")]
        self.reach(names, target, (s * 0.62, 0.30, -0.74), end_rotation, relax)


def gait(body, t, name):
    stride, amplitude, drop, lean = {
        "walk": (0.123, 0.070, 0.032, 3),
        "walk_fast": (0.162, 0.095, 0.046, 8),
        "run": (0.215, 0.185, 0.085, 15),
        "push_cart": (0.105, 0.055, 0.028, 8),
    }[name]
    wave = TAU * t
    bob = -drop + (0.012 if name != "run" else 0.045) * sin(wave) ** 2
    body.height(bob)
    if name == "push_cart":
        body.angles("Spine", lean)
    else:
        body.angles("Spine", lean + 1.6 * cos(2 * wave), 2 * sin(wave), 6 * cos(wave))
    body.angles("Head", -lean * 0.48, -1.8 * sin(wave), -4 * cos(wave))
    for side, s in (("L", 1), ("R", -1)):
        p = (t + (0 if s == 1 else 0.5)) % 1.0
        # Foot moves back at floor height during stance; swing lift vanishes
        # with a horizontal tangent at both contacts.
        back = -stride * cos(TAU * p)
        lift = amplitude * max(0.0, -sin(TAU * p)) ** 2
        if name == "run":
            lift += 0.033 * max(0.0, cos(2 * wave)) ** 2
        body.leg(side, back, lift, bob, -12 * lift / amplitude)
        if name == "push_cart":
            # Keep the bar horizontal while legs pedal underneath.
            body.arm(side, (s * 0.26, -0.405, 1.04 - bob), rotation(-68))
        else:
            arm_swing = {"walk": 27, "walk_fast": 40, "run": 54}[name]
            body.angles("UpperArm." + side, s * arm_swing * cos(wave), -s * 5)
            bend = {"walk": 18, "walk_fast": 32, "run": 67}[name]
            body.angles("Forearm." + side, -bend + s * 9 * cos(wave))


def seated(body, t, name):
    w = TAU * t
    factor = (
        ramp(t, 0.05, 0.92)
        if name == "sit_down"
        else 1 - ramp(t, 0.04, 0.9)
        if name == "stand_up"
        else 1.0
    )
    move = name in {"sit_down", "stand_up"}
    lean = 14 * sin(pi * factor) if move else 0.0
    breath = 0 if move else sin(w)
    pelvis = -0.265 * factor
    body.height(pelvis)
    head, neck = 3 * factor, 0.0
    spine = lean + factor * (2 + breath)
    for side, s in (("L", 1), ("R", -1)):
        foot_slide = ramp(factor, 0, 0.5) if s == 1 else ramp(factor, 0.5, 1)
        body.leg(side, -0.255 * foot_slide, 0.022 * sin(pi * foot_slide) ** 2, pelvis)
        home = Vector((s * 0.375, -0.068, 0.793))
        goal = Vector((s * 0.167, -0.283, 0.985))
        ang = -50 * factor
        if name in {"typing", "typing_fast", "mouse_click"}:
            quick = name == "typing_fast"
            beat = sin((4 if quick else 2) * w + s * 1.12)
            gain = 0.029 if quick else 0.018
            goal = Vector(
                (
                    s * (0.16 + 0.021 * cos(2 * w + s)),
                    -0.377 + 0.011 * beat,
                    1.043 + gain * beat,
                )
            )
            ang = -75 + 12 * beat
            spine += 1.2 * (1 + quick)
            head = 5 + (2.8 if quick else 1.4) * sin(w)
            if name == "mouse_click":
                goal = Vector((s * (0.305 if s == -1 else 0.15), -0.354, 1.032))
                ang = -79
                if s == -1:
                    pulse = gesture(t, 0.30, 0.46, 0.52, 0.66)
                    goal.z -= 0.033 * pulse
                    ang += 24 * pulse
        elif name == "read_screen":
            spine = 12 + 4 * (1 - cos(w))
            head = -8 + 3 * sin(w)
            neck = 7 * sin(w)
            goal = Vector((s * 0.23, -0.29, 1.00))
        elif name == "sleep_doze":
            sag = (1 - cos(w)) * 0.5
            jolt = gesture(t, 0.70, 0.76, 0.78, 0.88)
            spine = 7 + 14 * sag - 8 * jolt
            head = 9 + 23 * sag - 25 * jolt
            neck = -7 * sag
            goal = Vector((s * 0.17, -0.27, 0.98))
        body.arm(side, home.lerp(goal, factor), rotation(ang))
    body.angles("Spine", spine)
    body.angles("Head", head, neck)


def standing(body, t, name):
    w = TAU * t
    beat = sin(w)
    hold = gesture(t)
    relax = {"L": 0.0, "R": 0.0}
    angle = {side: rotation() for side in ("L", "R")}
    homes = {"L": Vector((0.375, -0.068, 0.793)), "R": Vector((-0.375, -0.068, 0.793))}
    wrists = {side: v.copy() for side, v in homes.items()}
    spine, head = [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
    dip, jump, turn, tap = 0.0, 0.0, 0.0, 0.0

    def grip(side, xyz, amount=1.0, rot=(0, 0, 0)):
        wrists[side] = homes[side].lerp(Vector(xyz), amount)
        if rot is None:
            # The lifted hand describes an arc around the head. Relax the
            # wrist along the forearm rather than twisting through the elbow.
            arc = sin(pi * amount)
            wrists[side].x += (0.12 if side == "L" else -0.12) * arc
            wrists[side].y -= 0.08 * arc
            relax[side] = amount
        else:
            angle[side] = I.slerp(rotation(*rot), amount)

    if name == "idle":
        spine[1] = 1.4 * beat
        head[1] = -0.8 * beat
        head[0] = 1.8 * beat
        wrists["L"].y -= 0.015 * beat
        wrists["R"].z += 0.009 * beat
    elif name == "idle_look_around":
        glance = gesture(t, 0.05, 0.20, 0.34, 0.51) - 0.82 * gesture(
            t, 0.51, 0.67, 0.81, 0.98
        )
        head = [-3 * glance, 4 * glance, 37 * glance]
        spine[2] = 7 * glance
        wrists["R"].y -= 0.035 * abs(glance)
    elif name == "idle_stretch":
        for side, s in (("L", 1), ("R", -1)):
            grip(side, (s * 0.405, -0.035, 1.68), hold, None)
        head[0] = -13 * hold
        spine[1] = 7 * beat * hold
    elif name == "think":
        grip("R", (-0.095, -0.275, 1.325 + 0.008 * beat), rot=(-147, 0, 12))
        grip("L", (0.016, -0.217, 0.99), rot=(-85, 0, -45))
        head = [7 + 2 * beat, -7.0, -5 + 5 * beat]
    elif name == "talk":
        v = 0.5 + 0.5 * beat
        grip(
            "R", (-0.33 - 0.13 * v, -0.26, 1.025 + 0.22 * v), rot=(-83 - 44 * v, 0, -14)
        )
        grip(
            "L", (0.27 + 0.08 * (1 - v), -0.23, 1.01 + 0.14 * (1 - v)), rot=(-75, 0, 24)
        )
        head = [4 * sin(2 * w), 3 * beat, 7 * beat]
        spine[2] = -5 * beat
    elif name == "talk_listen":
        nod = gesture(t, 0.19, 0.34, 0.38, 0.52) + 0.6 * gesture(
            t, 0.53, 0.64, 0.69, 0.82
        )
        head = [2 + 9 * nod, 4.0, -6.0]
        spine[0] = 3.0
        grip("L", (0.21, -0.20, 0.978), rot=(-55, 0, 0))
        grip("R", (-0.22, -0.21, 0.92), rot=(-45, 0, 0))
    elif name == "nod_yes":
        head[0] = 22 * gesture(t, 0.07, 0.28, 0.32, 0.51) + 15 * gesture(
            t, 0.51, 0.69, 0.73, 0.92
        )
        spine[0] = head[0] * 0.15
    elif name == "shake_no":
        head[2] = 33 * sin(2 * w - 0.55) * gesture(t, 0, 0.15, 0.82, 1)
        spine[2] = -head[2] * 0.11
    elif name == "wave":
        sway = sin(3 * w)
        grip("R", (-0.53 - 0.067 * sway, -0.145, 1.426 + 0.045 * sway), hold, None)
        head[1] = -6 * hold
    elif name == "point":
        grip("L", (0.625, -0.232, 1.325), hold, (-73, -55, 5))
        grip("R", (-0.213, -0.20, 1.02), hold, (-75, 0, 0))
        head[2], spine[2] = 22 * hold, 9 * hold
    elif name == "present":
        sweep = ramp(t, 0.25, 0.62)
        grip(
            "L",
            (0.27 + 0.32 * sweep, -0.30 + 0.13 * sweep, 1.12 + 0.12 * sweep),
            hold,
            (-108, -30, 25),
        )
        grip("R", (-0.14, -0.22, 1.10), hold, (-100, 0, 0))
        head[2], spine[2] = (15 - 20 * sweep) * hold, 7 * hold
    elif name in {"cheer", "celebrate_jump", "error_shock"}:
        surprise = name == "error_shock"
        airborne = name == "celebrate_jump"
        lift = gesture(
            t, 0.10 if surprise else 0.14, 0.27 if surprise else 0.39, 0.65, 0.94
        )
        if airborne:
            jump = (
                0.227 * max(0.0, sin(pi * (t - 0.32) / 0.38)) ** 1.05
                if 0.32 < t < 0.70
                else 0.0
            )
            dip = -0.092 * (
                gesture(t, 0.02, 0.23, 0.24, 0.33)
                + 0.8 * gesture(t, 0.66, 0.74, 0.76, 0.97)
            )
        elif surprise:
            dip = -0.056 * lift
            spine[0] = -12 * lift
        else:
            dip = -0.045 * gesture(t, 0.03, 0.18, 0.19, 0.36)
        for side, s in (("L", 1), ("R", -1)):
            x = 0.405 if surprise else 0.54
            z = (
                1.33
                if surprise
                else 1.49 + (0.035 * s if airborne else 0.032 * cos(3 * w))
            )
            grip(side, (s * x, -0.25 if surprise else -0.055, z), lift, None)
        head[0] = (-12 if surprise else -7) * lift
    elif name == "sad":
        droop = ramp(t, 0.06, 0.48)
        head = [22 * droop, -9 * droop, -4 * droop]
        spine = [13 * droop, 4 * droop, 0.0]
        dip = -0.035 * droop
        for side, s in (("L", 1), ("R", -1)):
            grip(side, (s * 0.33, -0.084, 0.79), droop)
    elif name == "facepalm":
        grip("R", (-0.107, -0.305, 1.547), hold, (-157, -9, 0))
        head = [23 * hold, -6 * hold, -4 * hold]
        spine[0] = 7 * hold
    elif name == "coffee_drink":
        sip = gesture(t, 0.11, 0.42, 0.64, 0.91)
        # The mug is gripped by its side. Keep the low pose at both ends.
        grip(
            "R",
            (-0.218 + 0.076 * sip, -0.26 - 0.075 * sip, 1.06 + 0.308 * sip),
            rot=(-14 * sip, -9 * sip, 0),
        )
        head[0] = 10 * sip
    elif name == "carry_box":
        for side, s in (("L", 1), ("R", -1)):
            grip(side, (s * 0.244, -0.327, 0.982 + 0.008 * beat))
        head[0] = 3 + 2 * beat
    elif name == "scan_badge":
        pick = gesture(t, 0.03, 0.21, 0.25, 0.46)
        reach = gesture(t, 0.25, 0.47, 0.68, 0.96)
        grip("R", (-0.115, -0.20, 1.02), pick, (-88, 0, 0))
        wrists["R"] = wrists["R"].lerp(Vector((-0.42, -0.395, 1.217)), reach)
        angle["R"] = angle["R"].slerp(rotation(-70), reach)
        head[2], spine[2] = -17 * reach, -5 * reach
    elif name in {"air_shower_spin", "gown_up"}:
        shower = name == "air_shower_spin"
        turn = (1 if shower else -1) * 360 * ramp(t, 0.16, 0.87)
        dip = (-0.021 if shower else -0.072) * sin(pi * ramp(t, 0.09, 0.92)) ** 2
        for side, s in (("L", 1), ("R", -1)):
            if shower:
                grip(side, (s * 0.53, -0.055, 1.49), hold, None)
            else:
                pull = gesture(t, 0.20, 0.47, 0.60, 0.84)
                grip(
                    side,
                    (s * (0.18 + 0.14 * pull), -0.235, 1.08 + 0.26 * pull),
                    hold,
                    (-125, 0, -12 * s),
                )
        head[0] = (3 if shower else 10) * hold
    elif name == "wait_tap_foot":
        tap = (0.5 - 0.5 * cos(3 * w)) ** 2
        head = [3.0, 4.0, 11.0]
        grip("L", (0.05, -0.208, 1.06), rot=(-91, 0, -48))
        grip("R", (-0.02, -0.245, 1.01), rot=(-83, 0, 60))

    body.height(dip + jump)
    body.angles("Hips", z=turn)
    body.angles("Spine", *spine)
    body.angles("Head", *head)
    for side in ("L", "R"):
        if dip or jump or (side == "R" and tap):
            toe = tap if side == "R" else 0.0
            # Move the ankle up as it pivots around the toe.
            body.leg(
                side, 0.10 * jump, 0.04 * toe + 0.33 * jump, dip, 11 * toe - 22 * jump
            )
        body.arm(side, wrists[side], angle[side], relax[side])


def apply_pose(rig, name, t):
    """Sample t in [0,1]. Set the depsgraph only if the caller needs geometry."""
    if name not in CLIPS:
        raise KeyError(name)
    t = max(0.0, min(1.0, t))
    if CLIPS[name].loop and t == 1.0:
        t = 0.0
    body = Body(rig)
    if name in {"walk", "walk_fast", "run", "push_cart"}:
        gait(body, t, name)
    elif name in {
        "sit_down",
        "sit_idle",
        "stand_up",
        "typing",
        "typing_fast",
        "mouse_click",
        "read_screen",
        "sleep_doze",
    }:
        seated(body, t, name)
    else:
        standing(body, t, name)
