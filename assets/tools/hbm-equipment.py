"""HBM wafer and stack tools. Run in Blender with -- RAW_DIRECTORY [CONTACT_SHEET.png]."""
import argparse
import math
from importlib import import_module
from pathlib import Path
import sys

import bpy

# Both packs use the same workshop coordinates, finishes and mechanical interfaces.
sys.path.insert(0, str(Path(__file__).resolve().parent))
pkg = import_module('pkg-equipment')
Part, cabinet, tower, wafer, stroke, spin = pkg.Part, pkg.cabinet, pkg.tower, pkg.wafer, pkg.stroke, pkg.spin
BODY, ACCENT, HEAT = pkg.BODY, pkg.ACCENT, pkg.HEAT
INK, STEEL, FOG, WINDOW = pkg.INK, pkg.STEEL, pkg.FOG, pkg.WINDOW
SILICON, GOLD, COPPER, SILVER = pkg.SILICON, pkg.GOLD, pkg.COPPER, pkg.SILVER
CERAMIC, AQUA, PLUM = '#ede1cd', '#78c7c2', '#827b99'


def deck(machine):
    return cabinet(machine, 2.44, 1.47)


def collar(s, x, y, z, r, finish):
    s.disc(x, y, z, r, .06, finish, bore=r*.80, n=24)


def gantry(s, y, z, span=1.86):
    for x in [-span/2, span/2]:
        s.box(x, (.73+y)/2, z, .145, y-.73, .28, FOG)
        s.box(x, .80, z, .26, .14, .39, STEEL)
    s.box(0, y, z, span+.17, .18, .30, BODY)
    s.box(0, y+.075, z, span+.19, .055, .32, ACCENT)
    s.barrel((-span/2, y-.035, z+.16), (span/2, y-.035, z+.16), .045, SILVER)


def etcher(m):
    s = deck(m)
    # Three lidded plasma chambers around the faceted central vacuum hub.
    cx, cz = 0, .17
    s.disc(cx, 1.02, cz, .54, .40, STEEL, n=8)
    s.disc(cx, 1.24, cz, .58, .10, SILVER, n=8)
    s.disc(cx, 1.301, cz, .50, .035, WINDOW, n=8)
    for x, z in [(-.81, .15), (0, -.61), (.81, .15)]:
        s.barrel((cx, 1.10, cz), (x, 1.10, z), .19, FOG, n=8)
        s.disc(x, 1.11, z, .37, .69, BODY, n=12)
        s.disc(x, 1.44, z, .40, .12, ACCENT, n=12)
        s.disc(x, 1.54, z, .31, .14, SILVER, tip=.24)
        for h in [1.61, 1.67, 1.73]:
            s.disc(x, h, z, .20, .043, COPPER)
        s.disc(x, 1.77, z, .14, .08, STEEL)
    robot = Part()
    robot.disc(0, 1.37, cz, .11, .10, INK)
    robot.barrel((0, 1.38, cz), (-.19, 1.38, .39), .066, FOG)
    robot.barrel((-.19, 1.40, .39), (.13, 1.40, .54), .05, SILVER)
    robot.disc(.19, 1.43, .56, .17, .024, SILICON)
    m.motion('Vacuum wafer robot', robot, (0,1.38,cz), 'rotation_euler',
             [(1,-1.1), (17,0), (33,1.2), (49,-1.1)], 2)
    tower(s, -.99, .74, -.72)


def ecp(m):
    s = deck(m)
    for x, z in [(-.62,.28), (.45,.28), (-.62,-.48), (.45,-.48)]:
        s.disc(x, .98, z, .35, .41, FOG, n=20)
        s.disc(x, 1.185, z, .36, .095, CERAMIC, bore=.28, n=24)
        s.disc(x, 1.185, z, .28, .022, AQUA, n=24)
        collar(s, x, 1.209, z, .235, COPPER)
    # Cathode ring lifts the plated wafer out of the front cell.
    gantry(s, 1.97, -.46)
    lift = Part()
    for x in [-.85,-.39]:
        lift.box(x, 1.63, -.02, .045, .48, .065, STEEL)
        lift.box(x, 1.86, -.16, .06, .065, .38, STEEL)
    lift.box(-.62, 1.86, -.25, .58, .12, .19, ACCENT)
    lift.disc(-.62, 1.41, .22, .31, .073, INK, bore=.25)
    lift.disc(-.62, 1.427, .22, .256, .035, COPPER, n=28)
    stroke(m, 'Cathode wafer lift', lift, (0,-.20,0))
    tower(s, .94, 2.08, -.47)


def cmp(m):
    s = deck(m)
    for i, (x,z) in enumerate([(-.57,.27), (.52,.28), (-.03,-.48)]):
        s.disc(x,.90,z,.46,.27,STEEL,n=24)
        pad = Part()
        pad.disc(x,1.05,z,.46,.10,CERAMIC,n=32)
        for r in [.36,.25,.14]:
            pad.disc(x,1.104,z,r,.013,FOG,bore=r-.015,n=28)
        for sign in [-1,1]:
            pad.box(x+sign*.27,1.114,z,.28,.012,.023,COPPER)
        spin(m, 'Polishing platen '+str(i+1), pad, (x,1.05,z), 2)
    for x in [-.96,.96]:
        s.disc(x,1.12,-.20,.13,.76,BODY)
        s.barrel((x,1.47,-.20),(x*.64,1.47,.16),.095,ACCENT)
        s.disc(x*.64,1.30,.16,.20,.31,FOG)
    arm = Part()
    arm.disc(.73,1.29,-.54,.13,.34,STEEL)
    arm.barrel((.73,1.42,-.54),(.18,1.42,-.31),.061,SILVER)
    arm.disc(.18,1.26,-.31,.115,.28,COPPER)
    m.motion('Pad conditioner sweep', arm, (.73,1.42,-.54), 'rotation_euler', [(1,-.40),(25,.55),(49,-.40)], 2)
    tower(s,-.98,.74,-.75)


def temporary(m):
    s = deck(m)
    # Matched heated carrier platens on the left, optical debond station on the right.
    for x in [-.95,-.16]:
        s.disc(x,1.39,-.17,.062,1.26,SILVER)
    s.box(-.55,1.98,-.12,1.02,.16,.57,BODY)
    s.disc(-.55,1.90,.08,.16,.24,ACCENT)
    s.disc(-.55,.93,.10,.44,.27,INK)
    s.disc(-.55,1.083,.10,.39,.046,AQUA,n=28)
    wafer(s,-.55,1.13,.10,.34)
    press = Part()
    press.disc(-.55,1.68,.10,.12,.29,STEEL)
    press.disc(-.55,1.48,.10,.38,.16,FOG)
    press.disc(-.55,1.386,.10,.37,.043,COPPER)
    stroke(m,'Carrier bond platen',press,(0,-.21,0))
    s.disc(.58,.94,.17,.40,.25,STEEL)
    s.disc(.58,1.087,.17,.35,.048,AQUA,n=28)
    s.box(.56,1.35,-.43,.43,1.19,.34,BODY)
    s.box(.55,1.91,-.21,.88,.19,.69,PLUM)
    laser = Part()
    laser.box(.35,1.76,.12,.32,.28,.33,FOG)
    laser.disc(.35,1.58,.14,.093,.14,INK,tip=.055)
    laser.disc(.35,1.31,.14,.018,.40,AQUA,n=8)
    stroke(m,'Laser debond optics',laser,(.43,0,0))
    tower(s,-.93,2.06,-.22)


def reveal(m):
    s = deck(m)
    # Twin coarse/fine spindle columns and a separate post-grind reveal station.
    for i,(x,z) in enumerate([(-.72,.16),(-.04,-.25)]):
        s.box(x,1.38,z-.38,.39,1.28,.34,BODY)
        s.box(x,1.95,z-.15,.51,.21,.70,ACCENT)
        tool = Part()
        tool.disc(x,1.58,z+.08,.14,.54,FOG)
        tool.disc(x,1.29,z+.08,.24,.12,STEEL)
        collar(tool,x,1.21,z+.08,.23,CERAMIC)
        stroke(m,'Fine spindle' if i else 'Coarse spindle',tool,(0,-.13,0))
        s.disc(x,.94,z+.08,.34,.21,INK)
        wafer(s,x,1.067,z+.08,.30)
    s.disc(.70,.95,.29,.37,.29,STEEL)
    s.disc(.70,1.112,.29,.33,.04,SILICON,n=28)
    for dx in [-.15,0,.15]:
        for dz in [-.15,0,.15]:
            s.disc(.70+dx,1.145,.29+dz,.032,.038,COPPER,n=8)
    s.barrel((.94,.76,-.47),(.94,1.57,-.47),.050,AQUA)
    s.barrel((.94,1.57,-.47),(.73,1.41,.18),.047,AQUA)
    tower(s,-.72,2.06,-.24)


def oven_zone(s, x, z, width):
    # Cutaway thermal tunnel with an open mouth and recessed amber emitters.
    for side in [-1,1]:
        s.box(x+side*(width/2-.06),1.16,z,.12,.78,.86,BODY)
    s.box(x,1.53,z,width,.18,.88,BODY,.07)
    s.box(x,1.45,z+.45,width,.095,.05,ACCENT)
    s.box(x,1.42,z,width-.24,.055,.74,HEAT)
    s.box(x,1.65,z,.37,.07,.36,STEEL)
    s.disc(x,1.75,z,.12,.16,FOG)
    s.disc(x,1.85,z,.15,.05,INK,bore=.09)


def micro_bump(m):
    s = deck(m)
    s.disc(-.59,1.00,.06,.47,.38,FOG,n=24)
    collar(s,-.59,1.21,.06,.46,COPPER)
    s.disc(-.59,1.20,.06,.36,.03,AQUA)
    gantry(s,1.83,-.48)
    mask = Part()
    mask.box(-.58,1.58,-.09,.13,.52,.15,STEEL)
    mask.disc(-.58,1.42,.10,.32,.067,SILICON,n=24)
    for dx in [-.15,0,.15]:
        for dz in [-.15,0,.15]:
            mask.disc(-.58+dx,1.467,.10+dz,.04,.043,GOLD,n=8)
    stroke(m,'Bump plating rack',mask,(0,-.18,0))
    oven_zone(s,.57,-.02,1.02)
    pkg.track(s,.57,.90,.15,.74,1.25)
    pallet = Part()
    wafer(pallet,.56,1.002,.49,.29)
    for dx in [-.14,0,.14]:
        for dz in [-.14,0,.14]:
            pallet.disc(.56+dx,1.048,.49+dz,.042,.047,SILVER,tip=.027,n=8)
    stroke(m,'Bump reflow pallet',pallet,(0,0,-.58))
    tower(s,-.94,1.94,-.49)


def tc_bonder(m):
    s = deck(m)
    gantry(s,2.04,-.23)
    feed, target, z = -.57,.51,.16
    s.box(feed,.88,z,.72,.26,.70,STEEL)
    s.box(feed,1.024,z,.60,.045,.58,WINDOW)
    s.disc(target,.91,z,.49,.28,INK,n=28)
    wafer(s,target,1.09,z,.43)
    s.box(target,1.14,z,.46,.056,.43,GOLD)
    # Pick the top layer of the supply magazine and press it onto the growing stack.
    # Each rigid die retains its full thickness during transport and placement.
    pitch, travel = .066, 1.74
    head = Part()
    head.box(0,.28,0,.34,.25,.37,BODY)
    head.disc(0,.15,0,.13,.22,STEEL)
    head.box(0,.025,0,.29,.05,.28,COPPER)
    # A travelling carriage guides the vertical slide behind the heated head.
    carriage = Part()
    carriage.box(0,2.025,-.083,.39,.22,.28,STEEL)
    carriage.box(0,1.70,.012,.15,.72,.09,SILVER)
    head_keys = []
    for i in range(8):
        frame = 1+24*i
        pickup = 1.046+(7-i)*pitch
        landing = 1.168+i*pitch
        poses = [(frame,(feed,travel,z)),(frame+4,(feed,pickup+pitch,z)),
                 (frame+8,(feed,travel,z)),(frame+13,(target,travel,z)),
                 (frame+17,(target,landing+pitch,z)),(frame+21,(target,travel,z))]
        head_keys.extend(poses)
        die = Part()
        die.box(0,.037,0,.37,.054,.35,SILICON,.008)
        die.box(0,.005,0,.362,.010,.342,COPPER,.002)
        die.box(-.127,.064,.111,.051,.004,.038,SILVER,.001)
        keys = [(1,(feed,pickup,z)),(frame+4,(feed,pickup,z)),
                (frame+8,(feed,travel-pitch,z)),(frame+13,(target,travel-pitch,z)),
                (frame+17,(target,landing,z)),(207,(target,landing,z))]
        m.motion(f'Stack die {i+1:02}',die,(0,0,0),'location',keys)
    head_keys.extend([(193,(feed,travel,z)),(207,(feed,travel,z))])
    m.motion('Thermocompression bond head',head,(0,0,0),'location',head_keys)
    m.motion('Bond head carriage',carriage,(0,0,0),'location',
             [(frame,(position[0],0,0)) for frame,position in head_keys])
    bpy.context.scene.frame_end = 207
    tower(s,.92,2.14,-.27)


def hybrid(m):
    s = deck(m)
    # Mini-environment with a sectioned front, HEPA canopy and paired viewing optics.
    for x in [-.98,.98]:
        s.box(x,1.38,-.03,.17,1.24,1.26,BODY)
        s.box(x,1.38,.63,.13,1.22,.055,FOG)
    s.box(0,1.39,-.66,1.87,1.24,.11,WINDOW)
    roof = m.surface('panel','roof')
    roof.box(0,1.99,-.52,2.19,.20,.44,BODY,.08)
    for x in [-.50,.48]:
        roof.box(x,2.105,-.52,.80,.07,.37,FOG)
        for dz in [-.17,-.06,.06,.17]:
            roof.box(x,2.146,-.52+dz*.78,.66,.02,.030,STEEL)
    s.box(0,1.95,.28,2.10,.077,.045,ACCENT)
    s.disc(0,.96,.10,.47,.29,STEEL)
    wafer(s,0,1.13,.10,.41)
    collar(s,0,1.17,.10,.40,COPPER)
    chuck = Part()
    chuck.disc(0,1.68,.10,.16,.32,SILVER)
    chuck.disc(0,1.48,.10,.39,.13,FOG)
    chuck.disc(0,1.40,.10,.35,.045,COPPER)
    stroke(m,'Direct bond chuck',chuck,(0,-.18,0))
    optics = Part()
    for sign in [-1,1]:
        a,b = (sign*.75,1.68,.32),(sign*.47,1.34,.22)
        optics.barrel(a,b,.10,INK,tip=.079)
        optics.barrel(b,(sign*.43,1.29,.20),.081,AQUA,tip=.06)
    stroke(m,'Split alignment optics',optics,(0,0,-.37))
    tower(s,-.90,2.10,-.48)


def mr_muf(m):
    s = deck(m)
    # Longitudinal reflow hood with open conveyor ends and a cutaway viewport.
    s.box(.64,1.19,-.24,1.06,.83,.16,BODY)
    s.box(.64,1.62,.12,1.12,.17,.89,BODY,.07)
    s.box(.64,1.52,.54,1.10,.10,.06,ACCENT)
    for x in [.32,.65,.98]:
        s.box(x,1.51,.17,.21,.07,.68,HEAT)
        s.box(x,1.72,.10,.20,.066,.51,FOG)
    s.disc(.63,1.82,-.11,.15,.17,STEEL)
    collar(s,.63,1.92,-.11,.16,INK)
    s.box(-.67,1.33,-.55,.44,1.12,.29,BODY)
    s.box(-.51,1.87,-.28,.74,.15,.79,ACCENT)
    nozzle = Part()
    nozzle.disc(-.50,1.70,.07,.16,.48,FOG)
    for y in [1.50,1.90]:
        nozzle.disc(-.50,y,.07,.18,.055,COPPER)
    nozzle.disc(-.50,1.40,.07,.12,.15,STEEL,tip=.16)
    nozzle.disc(-.50,1.25,.07,.032,.17,INK,tip=.095)
    stroke(m,'Mold underfill dispenser',nozzle,(0,0,.32))
    pkg.track(s,0,.87,.20,2.28,.50)
    carrier = Part()
    for x in [-.52,.43]:
        carrier.box(x,.969,.23,.42,.08,.38,GOLD)
        for layer in range(3):
            carrier.box(x,1.019+.039*layer,.23,.28,.033,.25,SILICON)
    stroke(m,'Mass reflow carrier',carrier,(.27,0,0))
    s.disc(-.97,1.10,-.52,.14,.65,CERAMIC)
    s.barrel((-.97,1.41,-.52),(-.78,1.80,-.39),.039,STEEL)
    tower(s,-.70,1.96,-.52)


def kgd(m):
    s = deck(m)
    # Cantilever test head, annular PCB and inward-facing probe needles.
    s.box(-.65,1.36,-.43,.50,1.24,.41,BODY)
    s.box(-.24,1.91,-.28,1.29,.20,.66,FOG)
    s.disc(.08,1.67,.04,.22,.36,STEEL)
    s.disc(.08,1.48,.04,.47,.10,'#466f61',bore=.19,n=24)
    for i in range(12):
        angle = math.tau*i/12
        def radial(r,h):
            return (.08+r*math.cos(angle),h,.04+r*math.sin(angle))
        s.barrel(radial(.37,1.54),radial(.37,1.555),.038,GOLD,n=8)
        s.barrel(radial(.29,1.437),radial(.14,1.32),.021,GOLD,tip=.009,n=8)
    pkg.track(s,0,.85,.19,1.94,.86)
    chuck = Part()
    chuck.disc(.08,1.00,.10,.44,.19,INK)
    wafer(chuck,.08,1.13,.10,.40)
    m.motion('Probe chuck XY and touchdown',chuck,(0,0,0),'location',
             [(1,(-.49,0,.16)),(16,(0,0,0)),(22,(0,.145,0)),(28,(0,0,0)),(39,(.26,0,.13)),(49,(-.49,0,.16))])
    for i in range(4):
        s.barrel((-.66+i*.08,1.97,-.42),(-.66+i*.08,1.16,-.79),.032,PLUM)
    tower(s,-.68,2.01,-.42)


def xray_sat(m):
    s = deck(m)
    # Shielded CT gantry section with opposed source/detector and a SAT immersion bath.
    s.box(.42,1.35,-.56,1.35,1.19,.22,BODY,.09)
    s.box(.42,1.39,-.43,1.14,.88,.05,WINDOW)
    m.surface('panel','roof').box(.42,1.97,-.52,1.53,.19,.35,BODY,.08)
    for x in [-.25,1.11]:
        s.box(x,1.36,-.17,.14,1.21,.81,FOG)
    g = Part()
    x,y,z = .43,1.39,.02
    g.barrel((x,y,z-.16),(x,y,z),.44,STEEL,bore=.365,n=28)
    g.barrel((x-.40,y,z+.06),(x-.22,y,z+.06),.118,COPPER,tip=.052)
    g.box(x+.34,y,z+.065,.093,.27,.18,AQUA)
    spin(m,'Tomography source and detector',g,(x,y,z),1)
    s.box(x,1.37,.34,.17,.05,.65,SILICON)
    for i in range(3):
        s.box(x,1.41+i*.035,.08,.12,.027,.12,GOLD if i==0 else INK)
    s.box(-.75,1.01,.19,.72,.44,.82,FOG)
    s.box(-.75,1.23,.19,.60,.033,.68,AQUA)
    s.box(-.78,1.45,-.40,.23,.84,.22,BODY)
    s.box(-.77,1.88,-.12,.53,.13,.72,ACCENT)
    transducer = Part()
    transducer.disc(-.89,1.59,.15,.078,.47,STEEL)
    transducer.disc(-.89,1.32,.15,.10,.12,PLUM,tip=.072)
    stroke(m,'SAT immersion transducer',transducer,(.27,0,0))
    tower(s,1.01,2.07,-.45)


MODELS = {
    'tsv-etcher': etcher, 'tsv-ecp': ecp, 'cmp': cmp, 'temporary-bonder': temporary,
    'backside-reveal': reveal, 'micro-bump': micro_bump, 'tc-bonder': tc_bonder,
    'hybrid-bonder': hybrid, 'mr-muf': mr_muf, 'kgd-prober': kgd, 'xray-sat': xray_sat,
}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('raw_dir', type=Path)
    parser.add_argument('sheet', type=Path, nargs='?')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    pkg.export(args.raw_dir, MODELS)
    if args.sheet:
        pkg.contact_sheet(args.raw_dir, args.sheet, MODELS, 'HBM  /  Wafer processing and stack assembly', frame=188)
