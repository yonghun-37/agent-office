"""Build reliability and electrical test equipment in Blender with -- RAW_DIR [SHEET.png]."""
import argparse
import math
from importlib import import_module
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
pkg = import_module('pkg-equipment')
Part, cabinet, tower = pkg.Part, pkg.cabinet, pkg.tower
stroke, spin, wafer = pkg.stroke, pkg.spin, pkg.wafer
BODY, ACCENT, HEAT = pkg.BODY, pkg.ACCENT, pkg.HEAT
INK, STEEL, FOG, WINDOW = pkg.INK, pkg.STEEL, pkg.FOG, pkg.WINDOW
SILICON, MINT, GOLD, COPPER, SILVER = pkg.SILICON, pkg.MINT, pkg.GOLD, pkg.COPPER, pkg.SILVER

PCB = '#397868'
SOCKET = '#d8bf8f'
BLUE = '#527596'


def board_detail(s, x, y, z, w, h, d, finish):
    """Square-cut board stock, sockets and LEDs need only six faces."""
    outline = [(w/2, d/2), (w/2, -d/2), (-w/2, -d/2), (-w/2, d/2)]
    s.rings([[(x+dx, y+dy, z+dz) for dx, dz in outline] for dy in [-h/2, h/2]], finish)


def memory_ate(m):
    s = cabinet(m, 2.44, 1.47)
    # A stack of replaceable instrument cards alongside the hinged test head.
    s.box(-.64, 1.46, -.27, .94, 1.44, 1.13, BODY, .075)
    s.box(-.64, 1.49, .311, .81, 1.19, .047, INK)
    for i in range(7):
        y = 1.01 + i*.15
        s.box(-.64, y, .35, .73, .124, .06, STEEL)
        s.box(-.87, y, .392, .13, .075, .035, SILVER)
        s.box(-.47, y, .386, .24, .027, .016, MINT)
    s.box(-.64, 2.19, -.27, .93, .07, 1.12, ACCENT)
    # Hinged test head and its dock share the same socket centre.
    s.box(.52, .88, .16, .76, .26, .65, STEEL)
    s.box(.52, 1.03, .16, .61, .07, .51, PCB)
    s.box(.52, 1.08, .16, .28, .07, .21, SOCKET)
    for x in [.11, .94]:
        s.box(x, 1.24, -.40, .13, .94, .23, BODY)
    s.barrel((.06, 1.65, -.40), (1.00, 1.65, -.40), .105, STEEL)
    head = Part()
    for x in [.23, .81]:
        head.barrel((x, 1.65, -.40), (x, 1.46, .14), .085, STEEL)
        head.barrel((x-.05, 1.65, -.40), (x+.05, 1.65, -.40), .14, COPPER)
    head.box(.52, 1.43, .18, .70, .34, .60, BLUE, .065)
    head.box(.52, 1.25, .18, .62, .10, .53, FOG)
    head.disc(.52, 1.176, .18, .18, .065, GOLD, n=12)
    m.motion('Test head hinge', head, (.52, 1.65, -.40), 'rotation_euler',
             [(1, -.72), (19, .09), (31, .09), (49, -.72)], 0)
    tower(s, -.94, 2.22, -.64)


def chip_tray(s, x, y, z):
    board_detail(s, x, y, z, .55, .08, .62, FOG)
    for dx in [-.14, .12]:
        for dz in [-.17, 0, .17]:
            board_detail(s, x+dx, y+.047, z+dz, .18, .035, .125, INK)
            board_detail(s, x+dx, y+.070, z+dz, .13, .022, .09, SILICON)


def tray_handler(m):
    s = cabinet(m, 2.44, 1.47)
    # Tray stack, central pick position and four open sorting bins.
    for i in range(4):
        chip_tray(s, -.76, .80+i*.082, .22)
    chip_tray(s, -.03, .83, .22)
    for dx, dz in [(.55, .06), (.93, .06), (.55, .44), (.93, .44)]:
        board_detail(s, dx, .82, dz, .35, .14, .35, STEEL)
        board_detail(s, dx, .90, dz, .29, .04, .29, WINDOW)
        for sign in [-1, 1]:
            board_detail(s, dx+sign*.157, .97, dz, .035, .16, .35, FOG)
            board_detail(s, dx, .97, dz+sign*.157, .29, .16, .035, FOG)
    for x in [-1.02, 1.02]:
        s.box(x, 1.22, -.34, .21, .94, .43, BODY)
    s.box(0, 1.72, -.34, 2.26, .22, .44, ACCENT)
    s.barrel((-1.05, 1.67, -.08), (1.05, 1.67, -.08), .056, SILVER)
    head = Part()
    head.box(0, 1.67, -.08, .35, .26, .26, FOG)
    head.box(0, 1.63, .10, .22, .14, .48, BLUE)
    head.disc(0, 1.44, .25, .085, .33, SILVER)
    head.disc(0, 1.25, .25, .048, .09, INK)
    keys = [(1, (-.77, 0, 0)), (8, (-.77, -.072, 0)), (14, (-.77, 0, 0)),
            (29, (.59, 0, 0)), (35, (.59, -.13, 0)), (40, (.59, 0, 0)), (49, (-.77, 0, 0))]
    m.motion('Tray pick and sort carriage', head, (0, 0, 0), 'location', keys)
    tower(s, 1.02, 1.83, -.44)


def turret_handler(m):
    s = cabinet(m, 2.44, 1.47)
    # Sloped gravity rail feeds a vertical index wheel. Devices fall to the lower bins.
    for z in [-.19, .09]:
        s.barrel((-1.03, 1.98, z), (-.32, 1.55, z), .048, SILVER)
    s.profile([(-1.08, 1.90), (-.28, 1.40), (-.28, 1.54), (-1.08, 2.04)], -.18, .06, BLUE)
    s.box(-1.00, 1.28, -.09, .14, 1.04, .25, STEEL)
    for i in range(4):
        s.box(-.99+i*.15, 1.98-i*.094, -.05, .11, .075, .14, INK)
    cx, cy = .21, 1.47
    s.box(cx, 1.23, -.43, .52, .94, .38, BODY)
    s.barrel((cx, cy, -.44), (cx, cy, .27), .19, STEEL)
    disk = Part()
    disk.barrel((cx, cy, -.16), (cx, cy, .13), .54, ACCENT, n=36)
    disk.barrel((cx, cy, .13), (cx, cy, .18), .48, FOG, bore=.24, n=36)
    disk.barrel((cx, cy, .14), (cx, cy, .23), .19, INK, n=16)
    for i in range(10):
        angle = i*math.tau/10
        x, y = cx+.405*math.cos(angle), cy+.405*math.sin(angle)
        disk.barrel((x, y, .18), (x, y, .21), .079, INK, n=8)
        disk.barrel((x, y, .21), (x, y, .222), .047, GOLD, n=8)
    spin(m, 'Gravity-feed indexing turret', disk, (cx, cy, 0), 1)
    s.box(.91, 1.42, .01, .31, .45, .50, BODY)
    s.box(.74, 1.45, .05, .11, .21, .24, COPPER)
    for x in [-.15, .25, .65]:
        s.box(x, .84, .45, .35, .16, .37, BLUE)
        s.box(x, .927, .45, .26, .026, .28, WINDOW)
    tower(s, .99, .74, -.71)


def slt_rack(m):
    s = cabinet(m, 2.44, 1.47)
    # Two open board cages, with removable blade trays and a separate lamp per slot.
    for x in [-1.02, 0, 1.02]:
        s.box(x, 1.47, -.18, .11, 1.43, 1.11, BODY)
    roof = m.surface('panel', 'roof')
    for z in [-.66, .31]:
        roof.box(0, 2.20, z, 2.17, .14, .18, ACCENT)
    s.box(0, 1.48, -.70, 2.06, 1.32, .09, INK)
    lamps = [Part(), Part()]
    for bay, x in enumerate([-.51, .51]):
        for i in range(6):
            y = .87+i*.216
            board_detail(s, x, y, -.08, .86, .049, .89, PCB)
            board_detail(s, x, y+.061, .376, .86, .135, .063, STEEL)
            board_detail(s, x+.17, y+.063, .42, .29, .042, .031, SILVER)
            for dx in [-.20, .16]:
                board_detail(s, x+dx, y+.043, -.14, .20, .046, .25, INK)
            board_detail(s, x-.28, y+.065, .414, .086, .057, .015, WINDOW)
            board_detail(lamps[(bay+i)%2], x-.28, y+.065, .427, .074, .045, .010, MINT)
    for index, lamps_part in enumerate(lamps):
        # Retract under the faceplate to extinguish alternating slot groups.
        keys = [(frame, (0, 0, -.039 if (j+index)%2 else 0)) for j, frame in enumerate([1, 12, 25, 37, 49])]
        m.motion('SLT slot lamps '+str(index+1), lamps_part, (0, 0, 0), 'location', keys)
    tower(s, .91, 2.23, -.56)


def bib_loader(m):
    s = cabinet(m, 2.44, 1.47)
    # The burn-in board shuttle enters the selected shelf of an open cassette.
    for x in [-1.04, -.07]:
        s.box(x, 1.28, -.39, .089, 1.03, .79, BODY)
    s.box(-.555, 1.81, -.39, 1.06, .12, .79, BLUE)
    for y in [.90, 1.08, 1.26, 1.44, 1.62]:
        for x in [-.98, -.13]:
            s.box(x, y, -.39, .10, .05, .70, SILVER)
        if y != 1.26:
            s.box(-.55, y+.045, -.39, .85, .045, .66, PCB)
            s.box(-.55, y+.055, -.05, .81, .047, .045, GOLD)
    s.box(.59, .95, -.14, .82, .39, 1.12, FOG)
    for x in [.23, .96]:
        s.barrel((x, 1.16, -.66), (x, 1.16, .39), .042, STEEL)
    board = Part()
    board.box(.59, 1.285, -.06, .82, .06, .66, PCB)
    board.box(.59, 1.289, -.40, .73, .056, .042, GOLD)
    for dx in [-.22, 0, .22]:
        for dz in [-.20, 0, .20]:
            board.box(.59+dx, 1.345, -.06+dz, .17, .07, .17, SOCKET)
            board.box(.59+dx, 1.392, -.06+dz, .11, .035, .115, INK)
    # Approach the cassette from the front, guide the board home, then unload.
    m.motion('Burn-in board load and unload', board, (0, 0, 0), 'location',
             [(1, (0, 0, 0)), (10, (0, 0, .47)), (21, (-1.14, 0, .47)), (27, (-1.14, 0, -.33)),
              (32, (-1.14, 0, .47)), (42, (0, 0, .47)), (49, (0, 0, 0))])
    tower(s, -.99, 1.88, -.68)


def wafer_prober(m):
    s = cabinet(m, 2.44, 1.47)
    # Exposed wafer chuck under the microscope; three radial micromanipulators.
    cx, cz = -.10, .13
    s.disc(cx, .94, cz, .57, .30, STEEL, n=32)
    s.disc(cx, 1.10, cz, .54, .06, INK, n=32)
    wafer(s, cx, 1.15, cz, .46)
    for x, z in [(-.92, -.23), (-.69, .61), (.71, .38)]:
        s.box(x, .97, z, .28, .39, .28, BLUE)
        s.disc(x, 1.20, z, .13, .09, FOG)
        end_x, end_z = cx+.47*(x-cx), cz+.47*(z-cz)
        s.barrel((x, 1.26, z), (end_x, 1.23, end_z), .058, SILVER)
        point_x, point_z = cx+.30*(x-cx), cz+.30*(z-cz)
        s.barrel((end_x, 1.23, end_z), (point_x, 1.185, point_z), .028, GOLD, tip=.008, n=8)
    s.box(.64, 1.44, -.52, .29, 1.36, .38, BODY)
    s.box(.27, 2.11, -.42, 1.02, .18, .54, ACCENT)
    optics = Part()
    optics.box(-.11, 1.96, -.20, .38, .30, .43, BLUE)
    optics.barrel((-.11, 1.98, -.20), (-.11, 1.77, .10), .13, FOG)
    optics.disc(-.11, 1.65, .10, .10, .23, INK, tip=.067)
    for x in [-.21, -.015]:
        optics.barrel((x, 2.06, -.21), (x, 2.24, -.07), .063, STEEL)
    stroke(m, 'Wafer probe microscope focus', optics, (0, -.14, 0))
    tower(s, .70, 2.20, -.54)


def laser_repair(m):
    s = cabinet(m, 2.44, 1.47)
    # Pump housing feeds the overhead optical path. A slit nozzle scans the fuse array.
    s.box(-.85, 1.35, -.34, .44, 1.20, .76, BLUE)
    s.box(-.85, 1.99, -.34, .51, .12, .82, ACCENT)
    for i in range(5):
        s.box(-.85, 1.15+i*.13, .053, .29, .047, .025, STEEL)
    s.box(.44, 1.47, -.54, .27, 1.42, .34, BODY)
    s.box(-.10, 2.01, -.35, 1.34, .28, .36, FOG)
    s.barrel((-.75, 2.03, -.12), (.44, 2.03, -.12), .073, COPPER)
    s.box(.44, 1.91, -.10, .39, .32, .58, BLUE)
    s.disc(.44, 1.68, .13, .13, .27, STEEL, tip=.077)
    s.disc(.44, 1.49, .13, .074, .145, INK, tip=.046)
    beam = Part()
    beam.disc(.44, 1.25, .13, .018, .345, HEAT, n=8)
    # Briefly pulse at each fuse site during the indexing stage's dwell.
    m.motion('Fuse trim laser pulse', beam, (.44, 1.4225, .13), 'scale',
             [(frame, (1, 1, depth)) for frame, depth in [(1, .01), (9, .01), (11, 1), (15, .01),
                                                           (28, .01), (30, 1), (34, .01), (49, .01)]])
    s.box(.32, .88, .16, 1.19, .23, .90, STEEL)
    stage = Part()
    stage.box(.29, 1.015, .16, .81, .062, .69, INK)
    stage.box(.29, 1.055, .16, .63, .024, .50, SILICON)
    for i in range(5):
        for j in range(3):
            stage.box(.045+i*.123, 1.075, -.005+j*.152, .083, .013, .041, GOLD)
    m.motion('Fuse array indexing stage', stage, (0, 0, 0), 'location',
             [(1, (.15, 0, 0)), (16, (.15, 0, 0)), (26, (-.096, 0, 0)),
              (35, (-.096, 0, 0)), (49, (.15, 0, 0))])
    tower(s, -.94, 2.05, -.65)


def tape_reel(m):
    s = cabinet(m, 2.44, 1.47)
    # Carrier and take-up spools bracket the camera, transport rollers and cover sealer.
    for i, (x, y, r) in enumerate([(-.78, 1.46, .44), (.78, 1.33, .37)]):
        s.box(x, 1.12, -.37, .18, .75, .23, BODY)
        s.barrel((x, y, -.44), (x, y, .08), .118, STEEL)
        spool = Part()
        pkg.reel(spool, x, y, -.06, r, .29, SOCKET if i == 0 else BLUE)
        spin(m, 'Take-up reel' if i else 'Carrier tape reel', spool, (x, y, -.06), 1)
    s.box(0, 1.35, -.45, .17, 1.13, .20, BODY)
    s.box(0, 1.91, -.22, .32, .15, .62, ACCENT)
    s.box(0, 1.76, .035, .27, .23, .26, BLUE)
    s.disc(0, 1.57, .035, .087, .16, INK)
    pkg.track(s, 0, 1.005, -.02, 1.64, .31)
    s.box(0, 1.075, -.02, 1.56, .028, .205, GOLD)
    for i in range(9):
        s.box(-.65+i*.163, 1.094, -.02, .105, .023, .11, INK)
    for x in [-.37, .37]:
        s.barrel((x, 1.18, -.18), (x, 1.18, .15), .096, SILVER)
    tower(s, .99, .74, -.63)


TEST_MODELS = {
    'memory-ate': memory_ate, 'tray-handler': tray_handler, 'turret-handler': turret_handler,
    'slt-rack': slt_rack, 'bib-loader': bib_loader, 'wafer-prober': wafer_prober,
    'laser-repair': laser_repair, 'tape-reel': tape_reel,
}


# Reliability lab equipment. Chamber faces look toward positive workshop front.
def rel_board(s, x, y, z, width, depth):
    board_detail(s, x, y, z, width, .042, depth, '#437c6f')
    board_detail(s, x, y+.005, z+depth/2, width*.87, .024, .032, GOLD)
    for dx in [-.26, .26]:
        for dz in [-.23, .23]:
            board_detail(s, x+dx*width, y+.042, z+dz*depth, width*.23, .055, depth*.29, INK)


def rel_burn_in(m):
    s = cabinet(m, 2.44, 1.47)
    cx = -.32
    # The split between the insulated bay and the air plenum exposes the slot rails.
    s.box(cx, 1.37, -.88, 1.21, 1.28, .22, WINDOW)
    for side in [-1, 1]:
        s.box(cx+side*.61, 1.37, -.52, .14, 1.29, .83, BODY)
    s.box(cx, .83, -.53, 1.33, .17, .88, BODY)
    m.surface('panel','roof').box(cx,1.96,-.53,1.33,.17,.88,BODY)
    for row in range(4):
        y = .99 + row*.237
        for side in [-1, 1]:
            s.box(cx+side*.53, y, -.52, .077, .067, .69, SILVER)
        rel_board(s, cx, y+.02, -.495, 1.02, .62)
    s.box(.68, 1.39, -.56, .58, 1.28, .80, FOG)
    for i in range(6):
        s.box(.68, 1.19+.11*i, -.152, .40, .041, .025, STEEL)
    s.box(.68, .98, -.143, .31, .13, .029, WINDOW)
    s.box(.68, .98, -.125, .21, .039, .010, HEAT)
    door = Part()
    for x in [cx-.50,cx+.50]:
        door.box(x,1.39,-.061,.18,1.13,.12,ACCENT)
    for y in [.90,1.88]:
        door.box(cx,y,-.061,.82,.15,.12,ACCENT)
    door.solid([(cx-.41,.965,-.061),(cx+.41,.965,-.061),(cx+.41,1.81,-.061),(cx-.41,1.81,-.061)],
               [(0,1,2,3)],pkg.GLASS)
    door.box(cx+.50, 1.36, .052, .054, .32, .091, SILVER)
    for y in [1.04, 1.72]:
        s.disc(cx-.58, y, -.054, .047, .15, STEEL)
    m.motion('Insulated BIB loading door', door, (cx-.58,1.39,-.054), 'rotation_euler',
             [(1,-.64), (14,-.64), (29,-.03), (36,-.03), (49,-.64)], 2)
    tower(s, .72, 2.03, -.78)


def rel_htol(m):
    s = cabinet(m, 2.44, 1.47)
    # Card cage with a rear power bus, indexed guide rails and individual bias indicators.
    for x in [-1.00, .39]:
        s.box(x, 1.42, -.06, .15, 1.36, 1.0, STEEL)
        s.box(x, 1.43, .448, .14, 1.31, .055, FOG)
    s.box(-.30, 1.43, -.51, 1.42, 1.32, .12, WINDOW)
    m.surface('panel','roof').box(-.30,2.08,-.42,1.60,.12,.34,BODY)
    m.surface('frame','roof').box(-.30,2.08,.42,1.60,.12,.10,BODY)
    s.box(-.30, 2.09, .485, 1.51, .070, .034, ACCENT)
    for row in range(5):
        y = .91 + .224*row
        for x in [-.89, .28]:
            board_detail(s, x, y, -.04, .067, .062, .85, FOG)
        board = Part() if row == 3 else s
        rel_board(board, -.305, y+.027, -.045, 1.16, .73)
        board_detail(board, -.30, y+.09, .332, 1.08, .091, .049, '#437c6f')
        for x in [-.72, -.58, .11]:
            board_detail(board, x, y+.093, .365, .056, .038, .014, MINT)
        if row == 3:
            stroke(m, 'Bias board carrier', board, (0,0,.38))
    s.box(.76, 1.42, -.09, .56, 1.33, .76, BODY)
    for row in range(3):
        y = 1.04 + row*.31
        s.box(.76, y, .304, .48, .248, .049, INK)
        s.box(.71, y+.022, .335, .238, .113, .017, WINDOW)
        s.box(.71, y+.015, .346, .15, .034, .012, MINT)
        s.barrel((.925,y,.33),(.925,y,.369),.038,GOLD,n=10)
    tower(s, .77, 2.09, -.27)


def rel_thermal_shock(m):
    s = cabinet(m, 2.44, 1.47)
    # Side-by-side insulated hot and cold zones share an overhead transfer rail.
    for x, finish in [(-.55, HEAT), (.55, '#79cadd')]:
        s.box(x, 1.29, -.42, .98, 1.06, .13, WINDOW)
        s.box(x, .86, -.03, 1.0, .18, .91, FOG)
        m.surface('panel','roof').box(x, 1.83, -.02, 1.0, .17, .91, BODY)
        for i in range(3):
            s.box(x, 1.10+i*.16, -.327, .72, .054, .045, finish)
        s.box(x, 1.835, .456, .80, .079, .041, finish)
        s.disc(x, 1.966, -.19, .16, .12, STEEL)
        s.disc(x, 2.035, -.19, .20, .041, SILVER, bore=.13)
    for x in [-1.06, 1.06]:
        s.box(x, 1.35, -.02, .13, 1.18, .92, BODY)
        s.box(x, 1.64, .39, .12, .68, .15, FOG)
    s.barrel((-1.06,1.77,.43),(1.06,1.77,.43),.048,STEEL)
    basket = Part()
    basket.box(-.55,1.74,.43,.31,.16,.18,ACCENT)
    for x in [-.85, -.25]:
        basket.box(x,1.45,.24,.046,.47,.046,STEEL)
        basket.barrel((-.55,1.71,.42),(x,1.66,.24),.028,SILVER,n=8)
    basket.box(-.55,1.17,.13,.70,.083,.55,STEEL)
    rel_board(basket,-.55,1.235,.13,.59,.44)
    for z in [-.12,.38]:
        basket.box(-.55,1.29,z,.73,.086,.044,FOG)
    m.motion('Zone transfer basket', basket, (0,0,0), 'location',
             [(1,(0,0,0)), (9,(0,0,0)), (24,(1.10,0,0)), (34,(1.10,0,0)), (49,(0,0,0))])
    tower(s, .99, 1.92, -.33)


def rel_hast(m):
    s = cabinet(m, 2.44, 1.47)
    cx, cy = -.30, 1.40
    for z in [-.36,.30]:
        s.box(cx,.88,z,1.13,.28,.17,STEEL)
    s.barrel((cx,cy,-.55),(cx,cy,.41),.55,FOG,n=32)
    for z in [-.42,.26]:
        s.barrel((cx,cy,z),(cx,cy,z+.065),.58,ACCENT,bore=.535,n=32)
    s.barrel((cx,cy,.39),(cx,cy,.53),.59,STEEL,n=32)
    s.barrel((cx,cy,.52),(cx,cy,.61),.53,SILVER,tip=.46,n=32)
    s.barrel((cx,cy,.615),(cx,cy,.645),.25,INK,bore=.214,n=24)
    s.barrel((cx,cy,.615),(cx,cy,.64),.218,WINDOW,n=24)
    for i in range(8):
        angle = i*math.tau/8
        x, y = cx+.485*math.cos(angle), cy+.485*math.sin(angle)
        s.barrel((x,y,.571),(x,y,.637),.043,GOLD,n=6)
    s.box(.62,1.27,-.19,.50,1.01,.62,BODY)
    # Analog gauge and steam return line on the compressor pedestal.
    s.barrel((.62,1.75,-.15),(.62,1.92,-.15),.040,COPPER)
    s.barrel((.62,1.92,-.21),(.62,1.92,-.10),.152,STEEL,n=20)
    s.barrel((.62,1.92,-.096),(.62,1.92,-.08),.122,SILVER,n=20)
    s.barrel((.62,1.92,-.065),(.70,1.97,-.065),.013,INK,n=6)
    for a,b in [((.43,1.50,.10),(.30,1.50,.10)),((.30,1.50,.10),(.30,1.74,-.13)),
                ((.30,1.74,-.13),(.03,1.74,-.13))]:
        s.barrel(a,b,.036,COPPER)
    s.disc(cx,1.98,-.24,.069,.18,STEEL)
    s.disc(cx,2.083,-.24,.105,.045,INK,bore=.061)
    puff = Part()
    for x,y,z,r in [(0,.06,0,.068),(.035,.15,-.018,.087),(.105,.25,-.033,.101)]:
        puff.disc(cx+x,2.10+y,-.24+z,r,.090,'#c4dde0',tip=r*.66,n=9)
    m.motion('Steam relief puff', puff,(cx,2.10,-.24),'scale',
             [(f,(k,k,k)) for f,k in [(1,.04),(10,.04),(20,1),(28,.05),(36,.04),(42,.71),(49,.04)]])
    tower(s, .85, 1.78, -.46)


def rel_thb(m):
    s = cabinet(m,2.44,1.47)
    s.box(-.23,1.40,-.09,1.52,1.32,.94,BODY,.09)
    s.box(-.23,1.44,.403,1.38,1.13,.096,ACCENT)
    s.box(-.29,1.46,.462,1.08,.82,.072,INK)
    s.box(-.29,1.46,.503,.96,.70,.035,WINDOW)
    for i in range(3):
        s.box(-.28,1.22+i*.131,.528,.82,.025,.017,STEEL)
    # Dew streaks catch the light on the chamber window.
    for dx,dy in [(-.33,.14),(-.15,.11),(.12,.18),(.30,.06),(.02,-.03)]:
        s.barrel((-.29+dx,1.46+dy,.542),(-.29+dx+.019,1.54+dy,.542),
                 .021,'#8cbac4',tip=.006,n=7)
    s.box(.39,1.45,.507,.046,.36,.10,SILVER)
    s.box(.73,1.24,-.03,.36,.96,.70,FOG)
    s.box(.73,1.36,.326,.23,.54,.038,WINDOW)
    s.box(.73,1.30,.354,.12,.30,.025,'#75c9c8')
    for y in [1.18,1.28,1.38,1.48]:
        s.box(.79,y,.374,.049,.020,.010,SILVER)
    s.barrel((.72,1.73,-.20),(.72,1.83,-.20),.049,COPPER)
    s.barrel((.72,1.83,-.20),(.49,1.83,-.20),.049,COPPER)
    # Exposed roof recirculator above the temperature/humidity cell.
    s.disc(-.24,2.10,-.12,.34,.096,STEEL,n=28)
    s.disc(-.24,2.16,-.12,.314,.043,INK,n=28)
    fan = Part()
    for i in range(5):
        a = i*math.tau/5
        fan.barrel((-.24+.067*math.cos(a),2.19,-.12+.067*math.sin(a)),
                   (-.24+.23*math.cos(a+.45),2.19,-.12+.23*math.sin(a+.45)),.049,SILVER,tip=.061,n=8)
    fan.disc(-.24,2.21,-.12,.075,.064,ACCENT)
    spin(m,'Humidity recirculation impeller',fan,(-.24,2.19,-.12),2)
    tower(s,.40,2.06,-.38)


def rel_esd(m):
    s = cabinet(m,2.44,1.47)
    # Pulse generator, shielded lead and the electrode over the grounded socket.
    s.box(-.64,1.22,-.13,.72,.96,.80,BODY)
    s.box(-.64,1.70,-.13,.77,.095,.84,ACCENT)
    for y in [1.03,1.34]:
        s.box(-.64,y,.286,.61,.23,.052,INK)
        s.box(-.76,y,.32,.27,.12,.019,WINDOW)
        for i in range(3):
            s.box(-.85+.061*i,y-.017,.336,.034,.046,.013,MINT)
        s.barrel((-.45,y,.309),(-.45,y,.354),.057,FOG,n=12)
    s.box(.34,.88,.17,.91,.23,.72,STEEL)
    rel_board(s,.34,1.025,.17,.69,.53)
    s.box(.34,1.096,.17,.29,.086,.25,INK)
    s.box(.52,1.35,-.41,.25,1.15,.24,BODY)
    s.box(.41,1.88,-.21,.54,.16,.68,ACCENT)
    s.barrel((-.60,1.72,-.13),(-.45,1.96,-.22),.041,INK)
    s.barrel((-.45,1.96,-.22),(.15,2.01,-.22),.041,INK)
    s.barrel((.15,2.01,-.22),(.34,1.87,.11),.041,INK)
    probe = Part()
    probe.disc(.34,1.61,.17,.095,.37,FOG)
    for i in range(3):
        probe.disc(.34,1.53+i*.085,.17,.13,.044,INK)
    probe.disc(.34,1.37,.17,.081,.15,COPPER,tip=.091)
    probe.barrel((.34,1.30,.17),(.34,1.22,.17),.045,GOLD,tip=.015)
    m.motion('ESD electrode',probe,(0,0,0),'location',
             [(1,(0,0,0)),(13,(0,-.066,0)),(23,(0,-.066,0)),(31,(0,.045,0)),(49,(0,0,0))])
    pulse = Part()
    for a,b in [((.34,1.16,.17),(.29,1.135,.20)),((.29,1.135,.20),(.37,1.128,.21)),
                ((.37,1.128,.21),(.35,1.108,.194))]:
        pulse.barrel(a,b,.015,HEAT,n=6)
    m.motion('Socket discharge',pulse,(.34,1.13,.19),'scale',
             [(f,(k,k,k)) for f,k in [(1,.01),(13,.01),(15,1.4),(17,.01),(19,1.2),(22,.01),(49,.01)]])
    tower(s,-.86,1.75,-.40)


def rel_shaker(m):
    s = cabinet(m,2.44,1.47)
    # A two-column drop guide straddles the electrodynamic shaker's suspended table.
    cx = -.24
    s.disc(cx,.91,.11,.48,.32,STEEL,n=24)
    s.disc(cx,1.12,.11,.38,.16,ACCENT,n=24)
    for i in range(3):
        s.disc(cx,1.20+i*.042,.11,.31-i*.01,.031,INK,n=20)
    for x in [cx-.59,cx+.59]:
        s.box(x,.85,.01,.27,.18,.31,BODY)
        s.disc(x,1.52,.01,.060,1.23,SILVER)
    s.box(cx,2.12,.01,1.42,.16,.32,ACCENT)
    s.disc(cx,2.26,.01,.115,.14,STEEL)
    platen = Part()
    platen.box(cx,1.36,.10,1.29,.14,.78,FOG)
    for x in [cx-.59,cx+.59]:
        platen.disc(x,1.40,.01,.097,.22,STEEL,bore=.061)
    rel_board(platen,cx,1.47,.13,.77,.54)
    platen.box(cx,1.55,.14,.36,.13,.28,INK)
    # Clamp jaws keep the DUT fastened for both the slow pick-up and rapid return.
    for x in [cx-.44,cx+.44]:
        platen.box(x,1.50,.13,.11,.16,.41,COPPER)
    offsets = [(1,0),(6,.08),(9,0),(14,.07),(17,0),(25,.29),(29,.29),(31,0),
               (34,.10),(37,0),(41,.06),(44,0),(49,0)]
    m.motion('Shaker table and drop fixture',platen,(0,0,0),'location',
             [(f,(0,h,0)) for f,h in offsets])
    s.box(.81,1.12,-.14,.45,.74,.59,BODY)
    for i in range(3):
        s.box(.81,1.05+i*.11,.167,.29,.047,.033,WINDOW)
    tower(s,.82,1.49,-.36)


def rel_fa(m):
    s = cabinet(m,2.44,1.47)
    # Hooded decapsulation cup and exhaust at left, exposed optical stage at right.
    s.box(-.64,.87,.02,.81,.23,.81,FOG)
    s.disc(-.64,1.02,.11,.25,.13,INK,bore=.16)
    s.disc(-.64,1.035,.11,.153,.032,COPPER)
    s.box(-.65,1.31,-.34,.83,1.04,.16,BODY)
    for x in [-1.00,-.29]:
        s.box(x,1.38,-.03,.054,.99,.059,STEEL)
    s.box(-.64,1.84,-.08,.93,.15,.77,ACCENT)
    s.box(-.64,1.92,-.10,.61,.12,.49,FOG)
    s.disc(-.64,2.10,-.19,.122,.28,STEEL)
    s.disc(-.64,2.245,-.19,.155,.048,INK,bore=.10)
    nozzle = Part()
    nozzle.disc(-.64,1.56,.11,.091,.31,SILVER)
    nozzle.barrel((-.64,1.43,.11),(-.64,1.31,.11),.055,COPPER,tip=.026)
    stroke(m,'Decapsulation nozzle',nozzle,(0,-.17,0))
    cx = .46
    s.box(cx,.86,.13,.78,.19,.77,INK,.08)
    s.profile([(.59,.88),(.86,.88),(.86,1.38),(.69,1.72),(.53,1.71),(.68,1.32)],-.21,.03,BODY)
    s.box(cx,1.04,.15,.62,.09,.54,STEEL)
    s.box(cx,1.101,.16,.24,.037,.18,GOLD)
    s.box(cx,1.127,.16,.13,.035,.10,INK)
    for x in [.48,.83]:
        s.barrel((x,1.36,-.08),(x+.052,1.36,-.08),.115,INK,n=12)
    optics = Part()
    optics.barrel((.67,1.68,-.11),(cx,1.70,.14),.14,BODY)
    optics.disc(cx,1.58,.14,.145,.17,FOG)
    for dx in [-.068,.065]:
        optics.barrel((cx+dx,1.54,.14),(cx+dx*1.55,1.39,.14),.041,INK,tip=.034)
        a = (cx+dx,1.72,.16)
        b = (cx+dx*1.85,1.92,.36)
        optics.barrel(a,b,.064,STEEL)
        optics.barrel(b,(b[0]+dx*.25,1.973,.413),.081,INK,n=12)
    stroke(m,'Microscope fine focus',optics,(0,-.086,0))
    tower(s,-.99,1.92,-.33)


def rel_tracer(m):
    s = cabinet(m,2.44,1.47)
    # Raise the cabinet skirt above four swivel casters, keeping the worktop at bench height.
    for part in [m.body, *m.housing.values()]:
        part.points = [(x, .22 + y * (.47/.69) if y < .69 else y, z) for x,y,z in part.points]
    for x in [-1.04, 1.04]:
        for z in [-.84, .87]:
            s.box(x, .208, z, .14, .13, .16, STEEL)
            s.barrel((x-.065,.124,z), (x+.065,.124,z), .124, INK, n=16)
            s.barrel((x-.072,.124,z), (x+.072,.124,z), .053, SILVER, n=12)
    for z in [-.52,.27]:
        s.barrel((1.09,.78,z), (1.22,1.04,z), .033, STEEL)
    s.barrel((1.22,1.04,-.52), (1.22,1.04,.27), .040, INK)
    # Rack scope with a graticule and a family of device I–V characteristics.
    s.box(-.19,1.34,-.18,1.73,1.09,.82,BODY,.09)
    s.box(-.19,1.86,-.18,1.76,.11,.84,ACCENT)
    s.box(-.42,1.38,.246,1.11,.82,.095,INK,.08)
    s.box(-.42,1.38,.309,.995,.68,.052,WINDOW,.07)
    for col in range(1,6):
        s.box(-.91+col*.164,1.38,.340,.010,.625,.013,STEEL)
    for row in range(1,5):
        s.box(-.42,1.04+row*.136,.340,.948,.010,.013,STEEL)
    sweep = [(-.86,1.11),(-.77,1.19),(-.67,1.245),(-.48,1.27),(-.22,1.283),(.005,1.297)]
    for i in range(3):
        for (x1,h1),(x2,h2) in zip(sweep,sweep[1:]):
            s.barrel((x1,1.10+(h1-1.10)*(1+i*.64),.36),
                     (x2,1.10+(h2-1.10)*(1+i*.64),.36),.013,MINT,n=6)
    dot = Part()
    dot.barrel((-.86,1.11,.366),(-.86,1.11,.393),.036,GOLD,n=10)
    keys = [(f,(x+.86,(y-1.11)*1.64,0)) for f,(x,y) in zip([1,5,9,16,23,30],sweep)]
    m.motion('I-V sweep cursor',dot,(0,0,0),'location',keys+[(34,keys[-1][1]),(49,(0,0,0))])
    for y in [1.13,1.47,1.69]:
        for x in [.32,.55]:
            s.barrel((x,y,.23),(x,y,.308),.069,INK,n=12)
            s.box(x,y+.030,.314,.017,.049,.012,FOG)
    s.box(.35,.86,.59,.73,.21,.44,STEEL)
    s.box(.35,.99,.59,.53,.086,.30,INK)
    s.box(.35,1.052,.59,.21,.067,.142,GOLD)
    for x, finish in [(.19,COPPER),(.51,INK)]:
        s.barrel((x,1.04,.61),(x-.035,1.11,.44),.022,finish,n=8)
        s.barrel((x-.035,1.11,.44),(x,1.13,.306),.022,finish,n=8)
    s.box(.91,1.15,-.09,.28,.78,.54,FOG)
    for i in range(4):
        s.box(.91,.98+.097*i,.192,.20,.042,.032,STEEL)
    tower(s,.53,1.93,-.41)


RELIABILITY_MODELS = {
    'burn-in-oven': rel_burn_in, 'htol-rack': rel_htol, 'thermal-shock': rel_thermal_shock,
    'hast-vessel': rel_hast, 'thb-chamber': rel_thb, 'esd-tester': rel_esd,
    'vibration-shaker': rel_shaker, 'fa-bench': rel_fa, 'curve-tracer': rel_tracer,
}


MODELS = {**TEST_MODELS, **RELIABILITY_MODELS}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('raw_dir', type=Path)
    parser.add_argument('sheet', type=Path, nargs='?')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    pkg.export(args.raw_dir, MODELS)
    if args.sheet:
        pkg.contact_sheet(args.raw_dir, args.sheet, MODELS, 'TEST & RELIABILITY  /  Equipment catalog', frame=13)
