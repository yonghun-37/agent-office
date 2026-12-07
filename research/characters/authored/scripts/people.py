"""Original chibi patterns. All profiles, panels, face marks and hair are geometry."""

import itertools
from math import cos, exp, pi, sin, sqrt

from forms import TAU, Fabric
from rig import skeleton

# outerwear, trousers, hair, complexion, lanyard, shoes
PEOPLE = {
    "leader": ("29394E", "BCAF98", "302A2D", "EDB99B", "2E6FD0", "403C3B"),
    "steward": ("879584", "45494B", "797975", "D6A482", "368367", "54483E"),
    "query": ("8396AC", "343F53", "262831", "EDB599", "477E9D", "F2F0E7"),
    "research": ("917961", "818189", "3B2E2D", "E5B196", "A66F58", "403B3D"),
    "structure": ("B7A4C7", "72765D", "403335", "E7AE91", "816BAB", "E8E3D7"),
}
KEYS = list(PEOPLE)
CREAM, INK = "E6DBC6", "302C32"
HOOD, HEM, GLOVE = "E6ECEA", "C1CECF", "D3DEDB"

# Face meridians, in local head space. Wider at cheek level, flattened brow.
FACE = [
    (1.425, 0.08, 0.10),
    (1.46, 0.20, 0.19),
    (1.53, 0.302, 0.255),
    (1.62, 0.36, 0.301),
    (1.725, 0.391, 0.324),
    (1.825, 0.390, 0.332),
    (1.93, 0.368, 0.321),
    (2.04, 0.308, 0.269),
    (2.115, 0.197, 0.182),
    (2.15, 0.068, 0.065),
]


def front(x, z):
    for (a, rx, ry), (b, sx, sy) in itertools.pairwise(FACE):
        if z <= b:
            t = max(0, (z - a) / (b - a))
            w, d = rx + t * (sx - rx), ry + t * (sy - ry)
            return -d * max(0.015, 1 - (abs(x) / w) ** 2.4) ** (1 / 2.4)
    return -0.06


def head(f, k, suit, rev, palette=None, hair_draw=None):
    _outer, _pants, hair, skin, _role, _shoe = palette or PEOPLE[k]
    idx = KEYS.index(k)
    f.bone = "Head"
    f.loft([(z, 0, 0, w, d) for z, w, d in FACE], skin, 24, 0.834)

    def mark(coords, col, r, offset=0.009):
        f.stroke([(x, front(x, z) - offset, z) for x, z in coords], col, r)

    eyez = [1.745, 1.745, 1.735, 1.733, 1.741][idx]
    for s in [-1, 1]:
        x = s * [0.147, 0.143, 0.146, 0.144, 0.153][idx]
        y = front(x, eyez)
        f.oval(
            (x, y - 0.009, eyez),
            (
                (0.040 if rev >= 3 else 0.032),
                0.023,
                [0.045, 0.034, 0.047, 0.041, 0.044][idx] * (1.18 if rev >= 3 else 1),
            ),
            INK,
            12,
            6,
            s * 0.045,
        )
        f.oval(
            (x - 0.009, y - 0.029, eyez + 0.014),
            ((0.011 if rev >= 3 else 0.009), 0.004, 0.011),
            "FFF5DE",
            8,
            4,
        )
        brow = eyez + [0.091, 0.078, 0.10, 0.091, 0.091][idx]
        mark(
            [
                (s * 0.096, brow - 0.006),
                (s * 0.139, brow + 0.009),
                (s * 0.178, brow + 0.008),
                (s * 0.197, brow),
            ],
            hair,
            [0.005, 0.012, 0.01, 0.003],
        )
        if not suit and (rev < 3 or k != "leader"):
            f.oval((s * 0.368, -0.005, 1.719), (0.059, 0.065, 0.087), skin, 12, 6)
            f.oval((s * 0.402, -0.043, 1.72), (0.022, 0.024, 0.045), "CF937F", 10, 5)
            if rev >= 2:
                mark(
                    [(s * 0.197, 1.672), (s * 0.219, 1.677), (s * 0.239, 1.681)],
                    "DB9B88",
                    [0.002, 0.009, 0.002],
                )
        if k == "research":
            coords = [
                (x + 0.089 * cos(TAU * j / 20), eyez + 0.006 + 0.086 * sin(TAU * j / 20)) for j in range(21)
            ]
            mark(coords, "534949", 0.0095, 0.039)
            mark(
                [(s * 0.231, eyez + 0.025), (s * 0.286, eyez + 0.047), (s * 0.348, eyez + 0.04)],
                "534949",
                0.008,
                0.025,
            )
        if k == "steward":
            mark(
                [(s * 0.197, eyez - 0.016), (s * 0.216, eyez - 0.022), (s * 0.23, eyez - 0.019)],
                "B98570",
                [0.002, 0.006, 0.002],
            )
    if rev >= 3 and k == "leader" and not suit:
        f.oval((0.4, -0.105, 1.638), (0.015, 0.015, 0.020), "CBAE77", 9, 5)
    if rev >= 3 and k == "steward":
        for s in [-1, 1]:
            mark(
                [
                    (s * 0.064, 1.773),
                    (s * 0.141, 1.782),
                    (s * 0.222, 1.772),
                    (s * 0.216, 1.718),
                    (s * 0.188, 1.697),
                    (s * 0.096, 1.697),
                    (s * 0.069, 1.714),
                    (s * 0.064, 1.773),
                ],
                "68675E",
                0.0065,
                0.036,
            )
        mark([(-0.065, 1.756), (0, 1.769), (0.065, 1.756)], "68675E", 0.006, 0.036)
    if k == "research":
        mark([(-0.055, eyez + 0.01), (0, eyez + 0.026), (0.055, eyez + 0.01)], "534949", 0.008, 0.036)
    if not suit:
        f.oval((0, front(0, 1.682) - 0.002, 1.682), (0.030, 0.033, 0.025), "DEA485", 12, 5)
        mark(
            [(-0.064, 1.605), (-0.039, 1.59), (0, 1.583), (0.035, 1.59), (0.061, 1.607)],
            "A06760",
            [0.003, 0.007, 0.008, 0.007, 0.003],
        )
    if not suit or rev < 3:
        (hair_draw or hairpiece)(f, k, rev, suit)
    else:
        # Only the exposed fringe is worn under the sealed hood.
        fringe = []
        for j in range(6):
            t = j / 5
            row = []
            for i in range(25):
                u = i / 12 - 1
                x = u * 0.301
                bottom = [1.918, 1.981, 1.928, 1.936, 1.933][idx] - [0.115, 0.069, 0.109, 0.084, 0.096][
                    idx
                ] * exp(-(((u - [-0.68, 0.74, -0.47, 0.55, -0.77][idx]) / 0.49) ** 2))
                bottom += 0.014 * cos(8 * u + 0.7 * idx)
                z = bottom + t * (2.071 - bottom)
                row.append((x, front(x, z) - 0.022, z))
            fringe.append(row)
        f.rings(fringe, hair, closed=False, caps=False)
    if suit:
        cleanhood(f, k, rev)


def hairpiece(f, k, rev, suit):
    idx = KEYS.index(k)
    hair = PEOPLE[k][2]
    rings = []
    n = 36
    for j in range(13):
        t = j / 12
        ring = []
        for i in range(n):
            a = TAU * i / n - pi
            face = max(0, cos(a))
            # Asymmetric parted fringe sweeps from the crown to a shaped hairline.
            dip = exp(-(((a - [-0.74, -0.66, -0.47, 0.4, -0.74][idx]) / 0.47) ** 2))
            edge = [2.78, 2.10, 2.19, 2.18, 2.19][idx] - face ** [2.7, 1.1, 1.7, 1.6, 1.25][idx] * [
                1.76,
                1.38,
                1.15,
                1.11,
                1.23,
            ][idx]
            edge += dip * [0.27, 0.13, 0.35, 0.29, 0.20][idx]
            if rev >= 2:
                edge += 0.054 * sin(6 * a + 0.4) * face + 0.031 * sin(11 * a) * face
            if rev >= 3:
                if k == "query":
                    edge -= 0.32 * exp(-(((a - 1.22) / 0.61) ** 2))
                    edge += 0.13 * sin(3 * a + 0.3) * face
                if k == "leader":
                    edge -= 0.23 * exp(-(((a + 0.97) / 0.43) ** 2))
                if k == "structure":
                    edge -= 0.23 * face
            v = 0.025 + t * (edge - 0.025)
            sweep = 0.63 * (1 - t) ** 1.5 * [-1, 1, -1, 1, -1][idx]
            u = a + sweep
            lobes = (0.011 * cos(9 * a + 1.8 * t) + 0.006 * cos(15 * a - 0.9 * t)) * sin(v) if rev >= 2 else 0
            rad = sin(v)
            if k == "leader" and v > pi / 2:
                rad = 1 - 0.095 * (v - pi / 2) ** 1.6
            x = (0.412 + lobes) * rad * sin(u)
            y = 0.007 - (0.365 + lobes) * rad * cos(u)
            z = 1.803 + 0.397 * cos(v)
            if rev >= 2:
                # Super-elliptic cheeks extend outside a spherical scalp at the temples.
                # Establish positive clearance on every shaped meridian.
                for (z0, w0, d0), (z1, w1, d1) in itertools.pairwise(FACE):
                    if z0 <= z <= z1:
                        q = (z - z0) / (z1 - z0)
                        w = w0 + (w1 - w0) * q
                        d = d0 + (d1 - d0) * q
                        radius = ((abs(sin(u)) / w) ** 2.4 + (abs(cos(u)) / d) ** 2.4) ** (-1 / 2.4)
                        reach = sqrt(x * x + y * y)
                        scale = max(1, (radius + 0.022 + 0.5 * lobes) / max(0.001, reach))
                        x *= scale
                        y *= scale
                        break
            if suit:
                x *= 0.98
                y *= 0.98
            if rev >= 3 and k in ("query", "research", "steward"):
                z += 0.038 * sin(pi * t) * (0.5 + 0.5 * cos(a + 1.2))
            ring.append((x, y, z))
        rings.append(ring)
    if rev >= 2:
        edge = rings[-1]
        rings.append([(x * 0.971, y * 0.971, z - 0.012) for x, y, z in edge])
        rings.append([(x * 0.888, y * 0.888, z + 0.014) for x, y, z in edge])
    f.rings(rings, hair, caps=rev < 2)
    if rev >= 2:
        # Raised, tapered ribbon locks curl with the part. Broad surfaces catch the key light.
        for a in [-2.9, -2.36, -1.8, -1.24, -0.76, -0.28, 0.23, 0.72, 1.21, 1.76, 2.29, 2.76]:
            span = 0.29 if k == "query" else 0.24
            tresses = []
            for step in range(9):
                t = step / 8
                j = 2 + round(t * 9)
                center = a + 0.35 * (1 - t) ** 2
                taper = 0.12 + 0.88 * sin(pi * t) ** 0.72
                cross = []
                for q in [-1, -0.50, 0, 0.50, 1]:
                    u = (center + span * q * taper + pi) / TAU * n
                    i = int(u // 1) % n
                    frac = u % 1
                    v0, v1 = rings[j][i], rings[j][(i + 1) % n]
                    x, y, z = [lo + (hi - lo) * frac for lo, hi in zip(v0, v1)]
                    relief = 0.023 * (1 - q * q) * taper - 0.004
                    cross.append((x * (1 + relief * 2.1), y * (1 + relief * 2.1), z + relief * 0.55))
                tresses.append(cross)
            f.rings(tresses, hair, closed=False, caps=False)
            if rev >= 3 and a in [-1.8, -1.24, -0.76, 0.72, 1.21, 2.29]:
                # Narrow broken glints along larger locks, deliberately matte.
                gloss = ["493D3D", "93938B", "3C3D46", "51403B", "544145"][idx]
                strand = [r[2] for r in tresses[2:8]]
                f.stroke(strand, gloss, [0.001, 0.004, 0.005, 0.004, 0.003, 0.001], 5)
    if k == "structure" and not suit:
        f.oval((-0.078, 0.355, 1.641), (0.135, 0.124, 0.13), "5B4C59", 12, 6)
        f.loft(
            [
                (1.23, -0.226, 0.412, 0.022, 0.025),
                (1.29, -0.22, 0.426, 0.082, 0.081),
                (1.43, -0.176, 0.429, 0.14, 0.122),
                (1.57, -0.113, 0.40, 0.144, 0.134),
                (1.67, -0.078, 0.366, 0.104, 0.093),
            ],
            hair,
            16,
        )
    if k == "steward" and not suit:
        for s in [-1, 1]:
            f.oval((s * 0.387, 0.012, 1.805), (0.036, 0.082, 0.096), "ABAAA0", 12, 6, s * 0.08)


def cleanhood(f, k, rev):
    # Open hood sewn from successive ellipses around the exposed face.
    rows = [
        (-0.273, 0.322, 0.251, 1.79),
        (-0.291, 0.337, 0.266, 1.791),
        (-0.271, 0.36, 0.294, 1.794),
        (-0.219, 0.409, 0.365, 1.801),
        (-0.090, 0.447, 0.411, 1.807),
        (0.095, 0.453, 0.407, 1.809),
        (0.245, 0.379, 0.351, 1.807),
        (0.338, 0.26, 0.254, 1.80),
        (0.394, 0.04, 0.045, 1.80),
    ]
    loops = []
    for y, w, h, mid in rows:
        loops.append(
            [
                (w * cos(TAU * i / 36), y + 0.094 * abs(cos(TAU * i / 36)) ** 2, mid + h * sin(TAU * i / 36))
                for i in range(36)
            ]
        )
    if rev >= 3:
        loops = []
        for j, (y, w, h, mid) in enumerate(rows):
            row = []
            for i in range(36):
                a = TAU * i / 36
                x = w * cos(a)
                z = mid + h * sin(a)
                if j < 4:
                    z = 1.793 + (h - 0.039 * (1 - j / 4)) * sin(a)
                    face_y = front(x, z) - 0.068
                    yy = (1 - j / 4) * face_y + (j / 4) * (y + 0.055 * cos(a) ** 2)
                else:
                    yy = y + 0.062 * cos(a) ** 2
                row.append((x, yy, z))
            loops.append(row)
    if rev >= 3:
        loops.append([(x * 0.16, 0.401, 1.80 + (z - 1.80) * 0.16) for x, y, z in loops[-1]])
        loops.append([(x * 0.1, 0.402, 1.80 + (z - 1.80) * 0.1) for x, y, z in loops[-1]])
    f.rings(loops, HOOD, caps=False)
    if rev >= 3:
        f.panel(loops[-1], "E8EDEA", 0.001)
        # Centre-back seam continues over the crown, following the hood pattern.
        for sign in [-1, 1]:
            j = 9 if sign > 0 else 27
            seam = [(x, y + 0.004, z + sign * 0.002) for x, y, z in (row[j] for row in loops[3:-1])]
            f.stroke(seam, "C8D3D1", 0.0045)
    f.stroke(loops[0] + [loops[0][0]], HEM, 0.012, 6)

    # Convex pleated mask, across cheeks and below chin.
    def maskpoint(a, t):
        x = (0.35 if rev >= 3 else 0.309) * a * (0.83 + 0.17 * t)
        top = 1.692 + 0.019 * cos(a * pi) - 0.020 * a * a
        bottom = 1.485 + 0.057 * a * a
        z = bottom + (top - bottom) * t
        y = front(x, z) - 0.035 - 0.045 * sin(t * pi) * max(0, 1 - a * a)
        return (x, y, z)

    grid = [[maskpoint(i / 8 - 1, t) for i in range(17)] for t in [0, 0.17, 0.39, 0.65, 0.84, 1]]
    f.rings(grid, "D9E6E4", closed=False, caps=False)
    for t in [0.34, 0.57]:
        f.stroke([maskpoint(i / 6 - 1, t) for i in range(13)], "C2D3D2", 0.0045)
    # Continuous splash goggles parked above eyebrows, with tinted twin lenses.
    for s in [-1, 1]:
        coords = [
            (s * x, y, z)
            for x, y, z in [
                (0.016, -0.314, 2.013),
                (0.042, -0.31, 2.064),
                (0.143, -0.289, 2.069),
                (0.229, -0.254, 2.042),
                (0.219, -0.276, 1.977),
                (0.166, -0.306, 1.956),
                (0.059, -0.323, 1.97),
            ]
        ]
        if rev >= 3:
            coords = [(x, y - 0.032, z + 0.016) for x, y, z in coords]
        f.panel(coords, "93B0B9")
        f.stroke(coords + [coords[0]], "839FA8", 0.012)
        f.stroke(
            [
                (s * 0.233, -0.279 if rev >= 3 else -0.249, 2.027),
                (s * 0.314, -0.216, 2.02),
                (s * 0.375, -0.123, 2.024),
                (s * 0.402, 0, 2.022),
                (s * 0.379, 0.15, 2.008),
            ],
            HEM,
            0.013,
        )
    f.stroke([(-0.023, -0.352, 2.032), (0, -0.357, 2.039), (0.023, -0.352, 2.032)], "81959A", 0.012)


def clothes(f, k, suit, rev, palette=None, initials=None, underlayer_end=0.77):
    outer, pants, _hair, skin, role, shoe = palette or PEOPLE[k]
    fabric = HOOD if suit else outer
    leg = HOOD if suit else pants
    f.bone = "Neck"
    f.oval((0, 0.013, 1.405), (0.109, 0.095, 0.115), HEM if suit else skin)
    for s, side in [(-1, "R"), (1, "L")]:
        thigh, shin, foot = [f"{b}.{side}" for b in ["Thigh", "Shin", "Foot"]]
        wide = 1.12 if k in ("query", "structure") or suit else 1
        f.loft(
            [
                (z, s * x, y, w * wide, d)
                for z, x, y, w, d in [
                    (0.118, 0.151, 0.004, 0.106, 0.115),
                    (0.145, 0.151, 0.006, 0.119, 0.126),
                    (0.231, 0.151, 0.009, 0.123, 0.129),
                    (0.379, 0.15, 0, 0.115, 0.136),
                    (0.423, 0.148, -0.010, 0.117, 0.136),
                    (0.46, 0.148, -0.007, 0.124, 0.143),
                    (0.61, 0.141, 0, 0.132, 0.154),
                    (0.733, 0.132, 0, 0.137, 0.154),
                    (0.799, 0.13, 0, 0.132, 0.133),
                ]
            ],
            leg,
            14,
            0.87,
            [
                shin,
                shin,
                shin,
                {shin: 0.86, thigh: 0.14},
                {shin: 0.5, thigh: 0.5},
                {shin: 0.12, thigh: 0.88},
                thigh,
                thigh,
                {thigh: 0.65, "Hips": 0.35},
            ],
        )
        f.bone = foot
        boot = suit or k == "query"
        f.loft(
            [
                (z, s * 0.153, y, w, d)
                for z, y, w, d in [
                    (0.013, -0.052, 0.111, 0.168),
                    (0.026, -0.060, 0.121, 0.175),
                    (0.056, -0.059, 0.123, 0.176),
                ]
            ],
            "ACBBBC" if suit else ("CECFC9" if boot else "35363A"),
            14,
            0.79,
        )
        f.loft(
            [
                (z, s * 0.153, y, w, d)
                for z, y, w, d in [
                    (0.053, -0.06, 0.124, 0.176),
                    (0.082, -0.059, 0.126, 0.175),
                    (0.111, -0.046, 0.119, 0.158),
                    (0.142, -0.012, 0.108, 0.13),
                    (0.176, 0.004, 0.103, 0.113),
                    (0.234 if suit else 0.179, 0.006, 0.1, 0.109),
                ]
            ],
            GLOVE if suit else shoe,
            14,
            0.84,
        )
        if rev >= 3 and suit:
            f.loft(
                [
                    (0.207, s * 0.152, 0.005, 0.112, 0.124),
                    (0.222, s * 0.152, 0.006, 0.119, 0.131),
                    (0.24, s * 0.151, 0.007, 0.118, 0.132),
                    (0.254, s * 0.15, 0.007, 0.111, 0.127),
                ],
                HEM,
                14,
            )
        if rev >= 3 and not boot:
            f.stroke(
                [
                    (s * 0.153 - 0.085, -0.119, 0.113),
                    (s * 0.153 - 0.043, -0.139, 0.128),
                    (s * 0.153, -0.143, 0.13),
                    (s * 0.153 + 0.043, -0.139, 0.128),
                    (s * 0.153 + 0.085, -0.119, 0.113),
                ],
                "6A6055",
                0.009,
            )
        if boot:
            for i in range(2):
                y = -0.132 + i * 0.036
                f.stroke(
                    [
                        (s * 0.153 - 0.051, y, 0.124 + i * 0.012),
                        (s * 0.153, y - 0.003, 0.133 + i * 0.013),
                        (s * 0.153 + 0.051, y, 0.124 + i * 0.012),
                    ],
                    "B6C3C5" if suit else "D6D4C8",
                    0.006,
                )
        if rev >= 3 and not suit:
            f.bone = thigh
            f.stroke(
                [(s * 0.10, 0.148, 0.675), (s * 0.144, 0.158, 0.667), (s * 0.193, 0.147, 0.68)],
                "797870" if k == "leader" else pants,
                0.006,
            )
        f.bone = "Hips"
    f.loft(
        [
            (0.68, 0, 0.012, 0.228, 0.129),
            (0.73, 0, 0.01, 0.26, 0.164),
            (0.82, 0, 0.006, 0.247, 0.154),
            (0.863, 0, 0, 0.223, 0.132),
        ],
        leg,
        16,
        0.85,
    )
    hem = 0.705 if k in ("leader", "steward") and not suit else 0.771
    torso = [
        (hem, 0, 0, 0.245, 0.154),
        (hem + 0.025, 0, 0, 0.267, 0.175),
        (0.884, 0, 0, 0.258, 0.173),
        (1.045, 0, 0, 0.253, 0.18),
        (1.204, 0, 0, 0.269, 0.177),
        (1.282, 0, 0.003, 0.281, 0.154),
        (1.329, 0, 0.006, 0.246, 0.137),
        (1.373, 0, 0.006, 0.139, 0.111),
    ]
    f.bone = "Spine"
    f.loft(torso, fabric, 18, 0.85)
    if rev >= 3 and k in ("query", "steward") and not suit:
        f.stroke(
            [
                (-0.253, 0.096, 1.229),
                (-0.162, 0.157, 1.216),
                (0, 0.181, 1.211),
                (0.162, 0.157, 1.216),
                (0.253, 0.096, 1.229),
            ],
            "728596" if k == "query" else "758774",
            0.006,
        )

    def surface(x, z, off=0.008):
        for (a, _, y, w, d), (b, _, yy, ww, dd) in itertools.pairwise(torso):
            if z <= b:
                t = min(1, max(0, (z - a) / (b - a)))
                width = w + t * (ww - w)
                depth = d + t * (dd - d)
                return (
                    x,
                    y + t * (yy - y) - depth * max(0.015, 1 - (abs(x) / width) ** 2.35) ** (1 / 2.35) - off,
                    z,
                )
        return (x, -0.11 - off, z)

    def panel(coords, col, off=0.008):
        if rev < 2:
            f.panel([surface(x, z, off) for x, z in coords], col)
            return
        # Loft across horizontal sections so triangular lapels follow the curved chest.
        levels = sorted({round(z, 5) for _, z in coords})
        samples = sorted(set(levels + [(a + b) / 2 for a, b in itertools.pairwise(levels)]))
        ribs = []
        for z in samples:
            xs = []
            for (x1, z1), (x2, z2) in zip(coords, coords[1:] + coords[:1]):
                if abs(z - z1) < 1e-6:
                    xs.append(x1)
                if min(z1, z2) < z < max(z1, z2):
                    xs.append(x1 + (x2 - x1) * (z - z1) / (z2 - z1))
            if xs:
                left, right = min(xs), max(xs)
                ribs.append([surface(left + (right - left) * i / 4, z, off + 0.003) for i in range(5)])
        f.rings(ribs, col, closed=False, caps=False)

    def stitch(coords, col, r, off=0.012):
        f.stroke([surface(x, z, off) for x, z in coords], col, r)

    def dot(x, z, col, r):
        f.oval(surface(x, z, 0.015), (r, 0.007, r), col, 8, 4)

    if suit and rev >= 3:
        f.loft(
            [(0.833, 0, -0.002, 0.261, 0.176), (0.851, 0, -0.002, 0.265, 0.178), (0.867, 0, 0, 0.26, 0.172)],
            "CFDAD8",
            18,
            0.85,
        )
        for s in [-1, 1]:
            stitch([(s * 0.093, 0.826), (s * 0.151, 0.866), (s * 0.218, 0.917)], "B2C4C2", 0.007)
    if suit:
        stitch([(0, 0.79), (0, 0.94), (0, 1.06), (0, 1.23), (0, 1.35)], HEM, 0.012)
        panel([(0.064, 1.226), (0.186, 1.226), (0.186, 1.174), (0.064, 1.174)], "B6C8CB", 0.017)
        stitch([(0.077, 1.198), (0.113, 1.198)], role, 0.009, 0.028)
        if rev >= 3:
            # Original monoline initials, sewn into the right half of the name tag.
            glyphs = {
                "L": ["060040"],
                "D": ["00063645413300"],
                "S": ["463606042240413100"],
                "Q": ["103041453616050110", "2240"],
                "E": ["46060040", "0323"],
                "R": ["0006364543330340"],
                "A": ["002640", "1333"],
            }
            glyphs.update({
                "C": ["453606041040"], "G": ["4536060410404232"],
                "I": ["0646", "2620", "0040"], "J": ["46411001"],
                "M": ["0006234640"], "N": ["00064046"],
                "P": ["00063645433303"], "T": ["0646", "2620"],
            })
            initials = initials or ["LD", "DS", "QE", "DR", "SA"][KEYS.index(k)]
            for column, letter in enumerate(initials):
                for path in glyphs[letter]:
                    points = [
                        (0.124 + column * 0.03 + int(path[i]) * 0.0048, 1.181 + int(path[i + 1]) * 0.0054)
                        for i in range(0, len(path), 2)
                    ]
                    stitch(points, "405C60", 0.0022, 0.031)
        else:
            stitch([(0.13, 1.198), (0.17, 1.198)], "657F83", 0.004, 0.028)
        f.loft([(1.332, 0, 0, 0.157, 0.125), (1.36, 0, 0, 0.163, 0.13), (1.432, 0, 0, 0.13, 0.109)], HOOD)
    else:
        knit = k == "structure"
        if not knit:
            end = {"leader": 0.979, "research": 1.044}.get(k, underlayer_end)
            panel(
                [
                    (-0.119, 1.357),
                    (0, 1.369),
                    (0.12, 1.357),
                    (0.067, 1.195),
                    (0.034, end),
                    (-0.029, end),
                    (-0.069, 1.193),
                ],
                CREAM,
            )
        if k == "leader":
            for s in [-1, 1]:
                panel(
                    [
                        (s * 0.107, 1.359),
                        (s * 0.185, 1.294),
                        (s * 0.147, 1.267),
                        (s * 0.17, 1.24),
                        (s * 0.020, 1.017),
                    ],
                    "415068",
                    0.017,
                )
                for z in [0.933, 0.837]:
                    dot(s * 0.116, z, "B9A27A", 0.013)
                stitch([(s * 0.15, 0.835), (s * 0.228, 0.851)], "475265", 0.009)
        if k in ("query", "steward", "research"):
            for s in [-1, 1]:
                if k != "research":
                    panel(
                        [(s * 0.106, 1.365), (s * 0.163, 1.297), (s * 0.098, 1.239), (s * 0.062, 1.316)],
                        outer,
                        0.025,
                    )
                    panel(
                        [
                            (s * 0.085, 1.185),
                            (s * 0.211, 1.185),
                            (s * 0.205, 1.084),
                            (s * 0.15, 1.057),
                            (s * 0.086, 1.082),
                        ],
                        outer,
                        0.012,
                    )
                    stitch(
                        [(s * 0.083, 1.175), (s * 0.148, 1.169), (s * 0.21, 1.173)],
                        "677C86" if k == "query" else "708270",
                        0.006,
                        0.022,
                    )
                else:
                    stitch(
                        [(s * 0.119, 1.343), (s * 0.095, 1.251), (s * 0.047, 1.105), (s * 0.009, 1.038)],
                        "715D4E",
                        0.014,
                        0.014,
                    )
            for z in [0.825, 0.902, 0.98]:
                dot(0.026 if k == "research" else 0.049, z, "544E49", 0.009)
        if knit:
            f.loft(
                [(1.344, 0, 0, 0.15, 0.12), (1.37, 0, 0, 0.143, 0.116), (1.399, 0, 0, 0.122, 0.103)], outer
            )
            f.loft(
                [(0.762, 0, 0, 0.247, 0.159), (0.777, 0, 0, 0.259, 0.169), (0.808, 0, 0, 0.258, 0.17)],
                "A591B4",
                18,
                0.85,
            )
            for i in range(-5, 6):
                stitch([(i * 0.035, 0.774), (i * 0.035, 0.804)], outer, 0.003)
        for s in [-1, 1]:
            stitch(
                [(s * 0.092, 1.354), (s * 0.083, 1.294), (s * 0.066, 1.185), (s * 0.025, 1.074), (0, 1.047)],
                role,
                0.011,
                0.031,
            )
        panel([(-0.048, 1.054), (0.05, 1.054), (0.05, 0.94), (-0.048, 0.94)], "8D9693", 0.038)
        panel([(-0.041, 1.043), (0.042, 1.043), (0.042, 0.95), (-0.041, 0.95)], "F3EEE1", 0.046)
        stitch([(-0.029, 1.025), (0.032, 1.025)], role, 0.006, 0.054)
        dot(0, 1.054, "BEB18D", 0.009)
        stitch([(-0.025, 0.977), (0.021, 0.977)], "929995", 0.003, 0.054)

    for s, side in [(-1, "R"), (1, "L")]:
        up, fore, hand = [b + "." + side for b in ("UpperArm", "Forearm", "Hand")]
        cuff = 0.917 if k == "query" and not suit else 0.841
        # An elbow loop on either side of the blended bend keeps the sleeve full.
        rows = [
            (cuff, 0.374, -0.034, 0.068, 0.074),
            (cuff + 0.031, 0.371, -0.031, 0.079, 0.083),
            (1.015, 0.35, -0.015, 0.083, 0.095),
            (1.064, 0.341, -0.008, 0.087, 0.094),
            (1.11, 0.327, -0.004, 0.09, 0.094),
            (1.234, 0.291, 0, 0.10, 0.112),
            (1.29, 0.263, 0.003, 0.095, 0.106),
            (1.322, 0.246, 0.006, 0.068, 0.081),
        ]
        f.loft(
            [(z, s * x, y, w * (1.11 if suit else 1), d) for z, x, y, w, d in rows],
            fabric,
            12,
            1,
            [fore, fore, {fore: 0.85, up: 0.15}, {fore: 0.5, up: 0.5}, {fore: 0.15, up: 0.85}, up, up, up],
        )
        f.bone = fore
        cuffcol = (
            HEM if suit else {"query": "A4B2C0", "structure": "A593B4", "research": "796451"}.get(k, outer)
        )
        f.loft(
            [
                (cuff - 0.008, s * 0.372, -0.034, 0.071, 0.076),
                (cuff, s * 0.373, -0.034, 0.080, 0.085),
                (cuff + 0.043, s * 0.369, -0.031, 0.083, 0.088),
            ],
            cuffcol,
            12,
        )
        if cuff > 0.88:
            f.loft(
                [
                    (0.81, s * 0.38, -0.036, 0.049, 0.054),
                    (0.88, s * 0.378, -0.035, 0.058, 0.062),
                    (0.931, s * 0.37, -0.034, 0.064, 0.066),
                ],
                skin,
                12,
            )
        if suit and (rev < 3 or side == "L"):
            f.bone = up
            f.loft(
                [(1.158, s * 0.312, -0.002, 0.105, 0.105), (1.198, s * 0.30, -0.001, 0.111, 0.112)], role, 12
            )
        f.bone = hand
        f.oval((s * 0.38, -0.04, 0.802), (0.066, 0.066, 0.09), GLOVE if suit else skin, 12, 6, s * 0.12)
        f.oval((s * 0.349, -0.089, 0.809), (0.032, 0.036, 0.051), GLOVE if suit else skin, 9, 5, s * 0.29)


def character(k, suit=False, rev=3):
    f = Fabric()
    clothes(f, k, suit, rev)
    head(f, k, suit, rev)
    rig = skeleton()
    mesh = f.bake(k + ("-suit" if suit else ""), rig)
    return rig, mesh
