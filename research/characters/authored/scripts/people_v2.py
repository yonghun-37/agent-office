"""Phase-two patterns. Sizes before fitting use the phase-one tailor's coordinates."""

from math import cos, exp, pi, sin

import bpy

from forms import Fabric, TAU, linear
import people as first
from rig_v2 import body_z, skeleton

# Phase-one face and clothing blocks, badge initials, then cloth / pants / hair / skin / accent / shoe.
EXTRAS = {
    "spc": ("research", "plain", "SP", ("537D79", "53565F", "372A29", "CE9B79", "E4A95B", "564D45")),
    "equipment": ("steward", "plain", "EQ", ("817863", "414B50", "392E2B", "CB987C", "CC7049", "534541")),
    "qa": ("structure", "plain", "QA", ("A9C6D9", "626B78", "473235", "F0BEA4", "4C88AC", "ECE6DA")),
    "junior": ("query", "plain", "JR", ("82978E", "687587", "4B3833", "E2B097", "D99260", "EDE8DD")),
    "senior": ("research", "research", "SR", ("AA8179", "5B5963", "817A78", "DFB299", "765880", "514341")),
    "infra": ("query", "plain", "IT", ("3D4857", "58655F", "292831", "D7A381", "6CB5A8", "474448")),
    "generic": ("structure", "plain", "GN", ("8D999E", "4B5462", "403534", "E4B294", "AD7557", "645C59")),
}
KEYS = (*first.KEYS, *EXTRAS)
GENERIC_SWATCHES = {
    "slate": ("8D999E", "4B5462", "AD7557"),
    "berry": ("AD7C84", "50475D", "D9B972"),
    "mint": ("7EAA9E", "4A6374", "E0A379"),
}


def runtime_material(slot, color):
    value = linear(color)
    for mat in bpy.data.materials:
        if mat.get("runtime_slot") == slot and mat.get("swatch") == color:
            return mat
    mat = bpy.data.materials.new(slot)
    mat["runtime_slot"], mat["swatch"] = slot, color
    mat.diffuse_color = value
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = value
    bsdf.inputs["Roughness"].default_value = 0.77
    return mat


class Tailoring(Fabric):
    def __init__(self, key, suit, palette):
        super().__init__()
        self.key, self.suit, self.palette = key, suit, palette
        self.region = "garment"
        self.polygon_slots = []
        self.slots = {"Accent": palette[4]}
        if key == "generic":
            self.slots.update(
                Primary=first.HOOD if suit else palette[0], Secondary=first.HEM if suit else palette[1]
            )

    def rings(self, loops, color, weights=None, closed=True, caps=True):
        start = len(self.faces)
        if self.region == "garment" and self.key in ("qa", "infra") and color == first.CREAM:
            color = self.palette[0]
        slot = "Accent" if color == self.palette[4] else None
        if self.key == "generic" and not slot:
            if self.region == "garment" and color != self.palette[3]:
                primary = (self.palette[0], first.HOOD, "F3EEE1", first.CREAM)
                slot = "Primary" if color in primary else "Secondary"
            if self.region == "face" and self.suit:
                if color in (first.HOOD, "E8EDEA", "D9E6E4"):
                    slot = "Primary"
                elif color in (first.HEM, "C8D3D1", "C2D3D2", "93B0B9", "839FA8", "81959A"):
                    slot = "Secondary"
        super().rings(loops, color, weights, closed, caps)
        self.polygon_slots.extend([slot] * (len(self.faces) - start))

    def loft(self, rows, color, n=14, power=1, weights=None):
        rows = list(rows)
        if self.region == "garment" and weights and len(rows) == 9:  # Trouser legs
            # Ease both legs into the waistband, entirely beneath the jacket lining.
            for i in (6, 7, 8):
                z, x, y, w, d = rows[i]
                tuck = (0.98, 0.84, 0.77)[i - 6]
                rows[i] = z, x * tuck, y, w * tuck, d * tuck
            # The shoe upper must fit all the way inside the opening. The old tapered
            # trouser edge passed through the vamp in waves around its circumference.
            z, x, y, w, d = rows[0]
            hem_z = 0.249 if self.suit else 0.166
            w, d = rows[1][3], rows[1][4] * 1.035
            rows[:3] = [
                (hem_z, x, 0.005, w * 0.984, d * 0.985),
                (hem_z + 0.004, x, 0.005, w, d),
                (hem_z + 0.012, x, 0.006, w * 1.013, d * 1.008),
                (hem_z + 0.051, x, 0.007, w * 1.016, d * 1.013),
            ]
            weights = [weights[0], *weights]
            n = 32
        if self.region == "garment" and len(rows) == 8 and not weights:  # Coat body
            z, x, y, w, d = rows[0]
            rows[:1] = [
                (z, x, y, w * 0.96, d * 0.96),
                (z + 0.004, x, y, w * 1.016, d * 1.018),
                (z + 0.011, x, y, w * 1.057, d * 1.075),
            ]
            n = 36
        if self.region == "garment" and len(rows) == 6 and rows[0][0] == 0.053:
            z, x, y, w, d = rows[-1]
            rows[-1] = z + 0.008, x, y, w * 0.94, d * 0.94
        if self.region == "garment" and rows[0][0] == 0.68:  # Seat under the hem
            rows = [(z, x, y, w * 0.90, d * 0.91) for z, x, y, w, d in rows]
        if self.region == "garment" and len(rows) == 8 and weights:  # Sleeves
            if self.key in ("equipment", "spc") and not self.suit:
                color = "D8C9B1" if self.key == "equipment" else "C5D8D1"
            n = 24
        if self.region == "garment" and len(rows) == 3 and 0.82 < rows[0][0] < 0.92 and abs(rows[0][1]) > 0.3:
            z, x, y, w, d = rows[-1]
            rows.extend([(z + 0.006, x, y, w * 0.988, d * 0.988), (z + 0.009, x, y, w * 0.96, d * 0.96)])
            n = 24
        super().loft(rows, color, n, power, weights)

    def bake(self, name, rig):
        obj = super().bake(name, rig)
        index = {}
        for slot, color in self.slots.items():
            index[slot] = len(obj.data.materials)
            obj.data.materials.append(runtime_material(slot, color))
        obj.data.polygons.foreach_set("material_index", [index.get(slot, 0) for slot in self.polygon_slots])
        return obj


# Front, side/back drop, long-side bias, crown sweep, characteristic fringe.
HAIR = {
    "leader": (1.00, 2.72, -0.45, -0.60, 0.27),
    "query": (0.98, 2.04, -0.69, -1.10, 0.35),
    "spc": (1.06, 2.40, 0.59, 0.74, 0.16),
    "equipment": (0.76, 1.82, 0.38, 0.18, 0.08),
    "qa": (1.02, 2.21, 0.77, 0.67, 0.23),
    "junior": (1.30, 2.15, -0.35, -0.20, 0.16),
    "senior": (1.01, 2.17, -0.71, -0.53, 0.15),
    "infra": (0.89, 1.99, -0.54, -0.70, 0.16),
    "generic": (1.02, 2.12, 0.62, 0.58, 0.19),
}


def coiffure(f, key):
    hair = f.palette[2]
    forehead, back, bias, sweep, bang = HAIR[key]

    def point(a, t):
        front = max(0, cos(a))
        edge = back - (back - forehead) * front ** (2.65 if key == "leader" else 1.65)
        edge += bang * exp(-(((a - bias) / 0.52) ** 2))
        if key == "leader":
            edge -= 0.31 * exp(-(((a - 1.02) / 0.43) ** 2))
        if key == "query":
            edge -= 0.34 * exp(-(((a - 1.20) / 0.47) ** 2))
            edge += 0.14 * exp(-(((a + 0.88) / 0.22) ** 2)) - 0.12 * exp(-(((a + 0.44) / 0.17) ** 2))
        if key == "equipment":
            edge -= 0.16 * exp(-(((abs(a) - 1.27) / 0.24) ** 2))
        if key == "junior":
            edge += 0.08 * cos(4 * a + 0.7) * front
        v = 0.014 + (edge - 0.014) * t
        u = a + sweep * (1 - t) ** 1.35
        radius = sin(v)
        if key in ("leader", "spc") and v > pi / 2:
            radius = 1 - (0.095 if key == "leader" else 0.16) * (v - pi / 2) ** 1.65
        # Broad continuous flutes are part of the scalp surface; no intersecting ribbon panels.
        flute = (0.006 * cos(5 * a + 0.5 * t) + 0.003 * cos(8 * a - 0.65 * t)) * sin(pi * t * 0.87) ** 1.6
        x = (0.427 + flute) * radius * sin(u)
        y = 0.003 - (0.384 + flute) * radius * cos(u)
        z = 1.803 + 0.396 * cos(v) + 0.019 * sin(pi * t) * (1 + cos(a + 0.8)) * 0.5
        if key == "query":
            z += 0.018 * sin(pi * t) ** 1.5 * max(0, cos(a + 0.60))
        if key == "equipment":
            z -= 0.028 * max(0, cos(v)) ** 3
        return x, y, z

    sides, bands = 56, 22
    rings = [[point(TAU * i / sides - pi, j / bands) for i in range(sides)] for j in range(bands + 1)]
    edge = rings[-1]
    rings += [
        [(x * 0.991, y * 0.991, z - 0.006) for x, y, z in edge],
        [(x * 0.956, y * 0.956, z - 0.011) for x, y, z in edge],
        [(x * 0.90, y * 0.90, z + 0.006) for x, y, z in edge],
    ]
    f.rings(rings, hair, caps=False)
    # A few tapered arcs indicate comb direction without faceting the silhouette.
    gloss = {"leader": "493C3D", "query": "3B3C47", "senior": "A39A94"}.get(key, "604D48")
    if key == "infra":
        gloss = "43404A"
    for a in (-2.1, -0.95, 0.62, 1.50):
        pts = []
        for i in range(13):
            t = 0.23 + 0.65 * i / 12
            x, y, z = point(a + 0.10 * sin(pi * t), t)
            pts.append((x * 1.007, y * 1.007, z + 0.002))
        f.stroke(pts, gloss, [0.0008 + 0.0036 * sin(pi * i / 12) ** 0.8 for i in range(13)], 6)
    if key in ("query", "leader", "senior"):
        # Flush, smoothly tapered locks picked up by the key light across the part.
        for start, span in ((-1.24, 0.17), (-0.49, 0.20), (0.64, 0.15)):
            ribbon = []
            for i in range(23):
                t = 0.09 + 0.84 * i / 22
                width = sin(pi * i / 22) ** 0.68
                cross = []
                for j in range(9):
                    u = j / 4 - 1
                    angle = start + 0.17 * (1 - t) + span * u * width
                    x, y, z = point(angle, t)
                    relief = 0.011 * (1 - u * u) * width - 0.002
                    cross.append((x * (1 + relief * 2.3), y * (1 + relief * 2.3), z + relief * (1 - t)))
                ribbon.append(cross)
            f.rings(ribbon, hair, closed=False, caps=False)
    if key == "senior":
        f.oval((-0.30, 0.258, 1.70), (0.189, 0.157, 0.175), hair, 28, 14, -0.27)
        for j in (-1, 0, 1):
            f.stroke(
                [
                    (-0.42, 0.31, 1.61 + j * 0.026),
                    (-0.452, 0.27, 1.67 + j * 0.032),
                    (-0.435, 0.23, 1.74 + j * 0.027),
                ],
                "9E9590",
                [0.002, 0.006, 0.002],
            )
    if key == "qa":
        for s in (-1, 1):
            f.oval((s * 0.27, 0.21, 1.60), (0.12, 0.125, 0.175), hair, 24, 12, s * 0.32)
    if key == "infra":
        arc = [(0.414 * cos(pi * i / 32), 0.02, 1.77 + 0.443 * sin(pi * i / 32)) for i in range(33)]
        f.stroke(arc, "596671", 0.023, 10)
        for s in (-1, 1):
            f.oval((s * 0.408, 0.008, 1.76), (0.063, 0.116, 0.127), "303640", 24, 12)
            f.oval((s * 0.454, 0.008, 1.76), (0.034, 0.084, 0.086), "596772", 20, 10)
        f.stroke(
            [(0.439, -0.067, 1.736), (0.417, -0.129, 1.68), (0.346, -0.219, 1.649), (0.283, -0.269, 1.646)],
            "43515C",
            0.014,
            10,
        )
        f.oval((0.276, -0.273, 1.646), (0.035, 0.022, 0.022), "313842", 14, 6)


def clothing_details(f, k):
    f.bone = "Spine"
    outer, pants, _, _, accent, _ = f.palette

    # Curved patch faces follow the torso and have a softly rolled border.
    def surface(x, z, depth=0.008):
        return (x, -0.18 * max(0.02, 1 - (abs(x) / 0.266) ** 2.35) ** (1 / 2.35) - depth, z)

    def patch(cx, z, w, h, color, depth=0.015):
        ribs = []
        for u, shrink in ((0, 0.91), (0.10, 0.99), (0.86, 1), (1, 0.90)):
            ribs.append([surface(cx + w * (i / 4 - 1) * shrink, z + h * u, depth) for i in range(9)])
        f.rings(ribs, color, closed=False, caps=False)

    def seam(points, col, r=0.008, depth=0.021):
        f.stroke([surface(x, z, depth) for x, z in points], col, r)

    if k in ("spc", "equipment", "qa", "junior", "generic"):
        for s in (-1, 1):
            seam([(s * 0.097, 1.345), (s * 0.143, 1.29), (s * 0.10, 1.26), (s * 0.06, 1.32)], outer, 0.013)
    if k == "spc":
        for s in (-1, 1):
            seam([(s * 0.15, 1.328), (s * 0.10, 1.243), (0, 1.145)], "BDD0BF", 0.014)
        patch(0.157, 1.052, 0.064, 0.095, "698C87")
        seam([(0.124, 1.137), (0.185, 1.137)], accent, 0.011, 0.033)
    if k == "equipment":
        for s in (-1, 1):
            for z, w, h in ((0.828, 0.080, 0.115), (1.081, 0.061, 0.102)):
                patch(s * 0.154, z, w, h, "6B6654", 0.018)
                patch(s * 0.154, z + h * 0.64, w * 1.07, h * 0.36, "9B9176", 0.029)
                seam([(s * 0.14, z + h * 0.79), (s * 0.16, z + h * 0.79)], "CAA979", 0.007, 0.038)
            seam([(s * 0.21, 0.97), (s * 0.245, 1.02)], "C9B390", 0.012)
    if k == "qa":
        seam([(0, 0.826), (0, 1.103), (0, 1.275)], "95B0C4", 0.006)
        for z in (0.855, 0.910, 1.109, 1.179):
            f.oval(surface(0.009, z, 0.026), (0.009, 0.005, 0.009), "EFF0E9", 10, 5)
        patch(0.14, 1.064, 0.067, 0.104, "90ADC3")
        seam([(0.117, 1.14), (0.132, 1.207)], accent, 0.009, 0.033)
        # Tablet in a low belt holster. This leaves both mitten sockets available in all clips.
        f.bone = "Thigh.L"

        def tablet(x, y, z):
            return (0.234 + x * 0.94 + z * 0.10, -0.175 + x * 0.24 + y, 0.690 + z - x * 0.10)

        corners = [
            (-0.11, -0.14),
            (-0.092, -0.163),
            (0.094, -0.163),
            (0.114, -0.142),
            (0.114, 0.141),
            (0.094, 0.163),
            (-0.092, 0.163),
            (-0.11, 0.14),
        ]
        f.rings([[tablet(x, dep, z) for x, z in corners] for dep in (0, -0.022, -0.031)], "485865")
        f.panel([tablet(x * 0.81, -0.036, z * 0.84) for x, z in corners], "83A8B7", 0.003)
        for width, z in ((0.11, 0.073), (0.076, 0.043)):
            f.stroke([tablet(-0.063, -0.043, z), tablet(-0.063 + width, -0.043, z)], "C4D6D5", 0.005)
        f.stroke([tablet(-0.08, -0.040, -0.078), tablet(0.095, -0.040, -0.078)], "5B6B78", 0.014)
    if k == "junior":
        f.bone = "Spine"
        f.oval((0, 0.061, 1.312), (0.237, 0.175, 0.118), "D5C9B2", 28, 12)
        for s in (-1, 1):
            seam(
                [(s * 0.17, 1.343), (s * 0.145, 1.32), (s * 0.127, 1.285), (s * 0.077, 1.253)],
                "D5C9B2",
                0.024,
                0.034,
            )
            seam([(s * 0.096, 1.27), (s * 0.102, 1.20), (s * 0.098, 1.144)], "ECE2CA", 0.006, 0.049)
            seam([(s * 0.124, 0.899), (s * 0.214, 0.959)], "687F77", 0.013)
    if k == "senior":
        for s in (-1, 1):
            patch(s * 0.161, 0.813, 0.059, 0.085, "94716C")
        for z in (0.834, 0.919, 1.008):
            f.oval(surface(0.027, z, 0.027), (0.016, 0.009, 0.016), "DED0AE", 12, 6)
    if k in ("infra", "generic"):
        f.loft(
            [
                (1.338, 0, 0, 0.153, 0.126),
                (1.351, 0, 0, 0.162, 0.131),
                (1.397, 0, 0, 0.134, 0.116),
                (1.401, 0, 0, 0.128, 0.11),
            ],
            outer,
            28,
        )
        if k == "infra":
            # Dark mockneck, ribbed hem and a contrasting shoulder yoke.
            f.loft(
                [
                    (0.768, 0, 0, 0.250, 0.160),
                    (0.775, 0, 0, 0.272, 0.179),
                    (0.794, 0, 0, 0.274, 0.182),
                    (0.801, 0, 0, 0.269, 0.177),
                ],
                "53606D",
                32,
                0.85,
            )
            for s in (-1, 1):
                seam([(s * 0.113, 1.31), (s * 0.18, 1.292), (s * 0.242, 1.261)], "687581", 0.014)


def character(key, suit=False):
    if key in first.PEOPLE:
        face = block = key
        palette = first.PEOPLE[key]
        tag = None
    else:
        face, block, tag, palette = EXTRAS[key]
    f = Tailoring(key, suit, palette)
    first.clothes(f, block, suit, 3, palette, tag, underlayer_end=0.812)
    if not suit and key in EXTRAS:
        clothing_details(f, key)
    body_end = len(f.points)
    f.region = "face"
    hair_draw = (lambda fabric, *_: coiffure(fabric, key)) if key in HAIR else None
    first.head(f, face, suit, 3, palette, hair_draw)
    if not suit and key == "senior":
        for s in (-1, 1):
            f.stroke(
                [
                    (s * 0.224, -0.305, 1.76),
                    (s * 0.311, -0.23, 1.695),
                    (s * 0.356, -0.147, 1.608),
                    (s * 0.377, -0.09, 1.576),
                    (s * 0.39, -0.007, 1.611),
                    (s * 0.392, 0.018, 1.72),
                ],
                "AF8F62",
                0.0075,
                8,
            )
    for i, (x, y, z) in enumerate(f.points):
        head_scale = 0.94 if i >= body_end else 1
        f.points[i] = (x * head_scale, y * head_scale, body_z(z))
    rig = skeleton()
    mesh = f.bake(key + ("-suit" if suit else ""), rig)
    return rig, mesh
