"""Build packaging and HBM metrology instruments: blender -b -P metrology-equipment.py -- RAW_DIR [SHEET.png]."""
import argparse
import math
import sys
from importlib import import_module
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
pkg = import_module('pkg-equipment')
Part, stroke, spin = pkg.Part, pkg.stroke, pkg.spin
INK, STEEL, FOG, SILVER = pkg.INK, pkg.STEEL, pkg.FOG, pkg.SILVER
GOLD, COPPER, MINT, SILICON = pkg.GOLD, pkg.COPPER, pkg.MINT, pkg.SILICON
CERAMIC, PLUM, WATER, BLUE = '#f1e1c7', '#887ca0', '#66b9be', '#506e9b'


def deck(m, top, left, right, front=.69):
    s = pkg.cabinet(m, 2.44, 1.47)
    pkg.enclosure(m, top=top, left=left, right=right, front=front)
    pkg.tower(s, -1.02, top, -.72)
    return s


def coupon(s, x, y, z, w=.65, d=.55):
    """A package substrate, recognisable by its dark die and copper lands."""
    s.box(x, y, z, w, .048, d, '#38685f')
    s.box(x, y+.050, z, w*.58, .060, d*.56, SILICON)
    for dx in [-.32, 0, .32]:
        s.box(x+w*dx, y+.030, z+d*.40, w*.16, .009, d*.09, GOLD)


def microscope_arm(s, x, height, front):
    s.disc(x, .82, -.42, .21, .14, INK)
    s.disc(x, (.87+height)/2, -.42, .102, height-.87, STEEL)
    s.box(x, height, (front-.42)/2, .25, .18, front+.54, FOG)


def objective(s, x, y, z, radius=.115):
    s.disc(x, y, z, radius, .24, INK)
    s.disc(x, y-.13, z, radius*1.03, .07, GOLD)
    s.disc(x, y-.20, z, radius, .09, SILVER, tip=radius*1.12)
    s.disc(x, y-.25, z, radius*.73, .019, BLUE)


def bump_aoi(m):
    s = deck(m, 2.02, -1.01, 1.01)
    # Segmented ring illuminator and four oblique cameras view one bump array.
    microscope_arm(s, .0, 1.80, .06)
    s.box(0, 1.70, .06, .39, .22, .35, PLUM)
    objective(s, 0, 1.55, .06)
    s.disc(0, 1.38, .06, .40, .085, FOG, bore=.29, n=24)
    for x,z in [(-.40,.06),(.40,.06),(0,-.34),(0,.46)]:
        s.barrel((x*1.25,1.59,(z-.06)*1.25+.06), (x*.82,1.36,(z-.06)*.82+.06),
                 .095, BLUE, tip=.074, n=10)
    pkg.track(s, 0, .82, .11, 1.73, .74)
    stage = Part()
    stage.box(-.30, .93, .11, .74, .12, .67, INK)
    stage.box(-.30, 1.01, .11, .60, .06, .51, SILICON)
    for i in range(5):
        for j in range(4):
            stage.disc(-.50+.1*i, 1.051, -.055+.11*j, .031, .032, GOLD, tip=.022, n=8)
    stroke(m, 'Bump array scan stage', stage, (.62,0,0))


def shadow_moire(m):
    s = deck(m, 2.07, -1.13, 1.13)
    # The calibrated grating travels just above the heated package platen.
    s.box(0,.90,.12,1.55,.26,1.02,INK)
    s.box(0,1.05,.12,1.25,.09,.83,COPPER)
    coupon(s,0,1.13,.12,.76,.62)
    grid = Part()
    for x in [-.56,.56]:
        grid.box(x,1.24,.12,.065,.06,.78,STEEL)
    for j in range(15):
        grid.box(0,1.24,-.235+.051*j,1.12,.020,.014,SILVER)
    stroke(m,'Phase stepping grating',grid,(0,0,.045))
    for x in [-.74,.74]:
        s.box(x,1.30,-.42,.12,1.09,.16,STEEL)
    s.box(0,1.81,-.39,1.67,.13,.22,FOG)
    s.barrel((-.69,1.85,-.33),(-.40,1.62,.02),.15,GOLD,tip=.105)
    s.barrel((.69,1.85,-.33),(.40,1.62,.02),.16,BLUE,tip=.09)


def acoustic_scan(m):
    s = deck(m, 2.11, -1.05, .99)
    # Transducer raster-scans an immersion tank. A perforated nest holds the sample.
    s.box(-.18,.89,.04,1.45,.26,1.03,STEEL)
    s.box(-.18,1.018,.04,1.34,.025,.91,WATER)
    for x in [-.88,.52]:
        s.box(x,1.05,.04,.068,.23,1.06,SILVER)
    for z in [-.47,.55]:
        s.box(-.18,1.05,z,1.45,.23,.065,SILVER)
    coupon(s,-.15,1.04,.03,.60,.44)
    for x in [-.84,.83]:
        s.box(x,1.36,-.43,.15,1.15,.19,FOG)
    s.box(0,1.88,-.40,1.85,.14,.27,STEEL)
    head = Part()
    head.box(-.50,1.83,-.14,.29,.23,.67,BLUE)
    head.disc(-.50,1.59,.12,.093,.44,SILVER)
    head.disc(-.50,1.30,.12,.115,.20,PLUM,tip=.07)
    head.disc(-.50,1.15,.12,.047,.15,INK)
    stroke(m,'Immersion transducer raster',head,(.89,0,0))


def interferometer(m):
    s = deck(m, 2.06, -.96, .95)
    # Right-angle reference arm and the vertical interferometric objective share a splitter.
    s.box(.0,.83,.08,1.62,.14,1.05,INK)
    for x in [-.61,.63]:
        s.disc(x,.95,.14,.13,.13,STEEL)
    s.box(-.10,1.01,.06,1.41,.12,.70,FOG)
    coupon(s,-.20,1.10,.10,.61,.50)
    microscope_arm(s,-.20,1.86,.10)
    head = Part()
    head.box(-.20,1.71,.10,.38,.25,.32,PLUM)
    objective(head,-.20,1.52,.10,.15)
    head.barrel((-.01,1.71,.10),(.58,1.71,.10),.094,SILVER)
    head.barrel((.42,1.71,.10),(.62,1.71,.10),.16,GOLD,n=12)
    head.box(.68,1.71,.10,.13,.30,.33,INK)
    stroke(m,'Interferometer Z scan',head,(0,-.085,0))


def coordinate_probe(m):
    s = deck(m, 2.10, -1.08, 1.08, .75)
    # A granite CMM table with bridge rails and a ruby-tipped three-axis star stylus.
    s.box(0,.91,.02,1.85,.27,1.18,'#5c636b')
    for x in [-.84,.84]:
        s.barrel((x,1.045,-.52),(x,1.045,.59),.045,SILVER)
    coupon(s,.06,1.085,.12,.84,.52)
    bridge = Part()
    for x in [-.81,.81]:
        bridge.box(x,1.42,-.17,.19,.84,.24,FOG)
        bridge.box(x,1.09,-.17,.22,.18,.35,STEEL)
    bridge.box(0,1.83,-.17,1.83,.22,.26,CERAMIC)
    bridge.box(.09,1.77,-.05,.33,.32,.29,BLUE)
    bridge.disc(.09,1.50,.03,.074,.34,STEEL)
    bridge.disc(.09,1.31,.03,.035,.09,GOLD)
    for x,y in [(-.12,1.27),(.30,1.27),(.09,1.18)]:
        bridge.barrel((.09,1.27,.03),(x,y,.03),.015,SILVER,n=8)
        bridge.disc(x,y,.03,.030,.043,'#c75972',n=8)
    stroke(m,'CMM bridge traverse',bridge,(0,0,.45))


def film_ellipsometer(m):
    s = deck(m, 1.97, -1.21, 1.21)
    # Incident polariser and reflected-light analyser meet above the wafer's center.
    for side,color in [(-1,GOLD),(1,PLUM)]:
        s.box(side*.77,1.15,-.05,.22,.79,.38,STEEL)
        start,end = (side*.90,1.75,-.04),(side*.29,1.24,-.04)
        s.barrel(start,end,.15,color,tip=.10)
        for t in [.25,.60]:
            x,y = side*(.90-.61*t),1.75-.51*t
            s.barrel((x+.035*side,y+.03,-.04),(x-.035*side,y-.03,-.04),.17,INK,n=16)
    s.disc(0,.85,-.04,.54,.16,STEEL,n=24)
    rotor=Part()
    rotor.disc(0,.98,-.04,.50,.12,INK,n=24)
    pkg.wafer(rotor,0,1.06,-.04,.45)
    rotor.box(.30,1.09,.13,.13,.012,.10,COPPER)
    spin(m,'Ellipsometry wafer chuck',rotor,(0,.98,-.04),2)


def die_shear(m):
    s = deck(m, 1.74, -1.12, .91)
    # Horizontal force transducer pushes its carbide chisel against the side of a die.
    s.box(0,.86,.04,1.86,.20,.94,STEEL)
    s.box(.35,1.00,.03,.82,.16,.78,INK)
    coupon(s,.35,1.12,.03,.65,.59)
    for z in [-.28,.31]:
        s.barrel((-.96,1.16,z),(.04,1.16,z),.046,SILVER)
    s.box(-.85,1.33,.02,.24,.66,.72,FOG)
    s.barrel((-.91,1.43,.02),(-.50,1.43,.02),.17,PLUM)
    head=Part()
    head.box(-.36,1.36,.02,.49,.36,.52,BLUE)
    head.barrel((-.16,1.39,.02),(.09,1.39,.02),.11,SILVER,tip=.071)
    head.profile([(.05,1.43),(.115,1.43),(.115,1.18),(.077,1.18)],-.073,.112,GOLD)
    stroke(m,'Horizontal load cell and shear tool',head,(.105,0,0))


def wire_pull(m):
    s = deck(m, 2.20, -.72, .78)
    # Hook passes under the arched bond wire and travels upward with its force gauge.
    s.disc(0,.89,.13,.50,.26,STEEL,n=24)
    s.box(0,1.035,.13,.75,.07,.48,INK)
    for x in [-.29,.29]:
        s.box(x,1.10,.13,.14,.07,.20,GOLD)
    for i in range(10):
        t0,t1=math.pi*i/10,math.pi*(i+1)/10
        s.barrel((.29*math.cos(t0),1.14+.25*math.sin(t0),.13),
                 (.29*math.cos(t1),1.14+.25*math.sin(t1),.13),.023,COPPER,n=8)
    microscope_arm(s,0,1.94,.13)
    head=Part()
    head.box(0,1.78,.13,.26,.25,.22,PLUM)
    head.disc(0,1.59,.13,.055,.16,SILVER)
    head.barrel((0,1.52,.13),(0,1.36,.13),.019,STEEL,n=8)
    head.barrel((0,1.36,.13),(.083,1.36,.13),.019,STEEL,n=8)
    head.barrel((.083,1.36,.13),(.093,1.40,.13),.019,STEEL,n=8)
    stroke(m,'Bond pull gauge and hook',head,(0,.12,0))


def sem_edx(m):
    s = deck(m, 2.15, -.83, 1.19)
    # Electron column sits on the vacuum chamber; the angled EDX detector enters a side port.
    s.box(-.17,1.06,.02,.86,.65,.77,STEEL,.085)
    s.barrel((-.17,1.05,.36),(-.17,1.05,.45),.25,SILVER,bore=.20,n=20)
    s.barrel((-.17,1.05,.38),(-.17,1.05,.42),.20,BLUE,n=20)
    for y,r,h,c in [(1.43,.29,.17,INK),(1.58,.24,.18,SILVER),(1.73,.16,.17,STEEL),(1.88,.12,.16,CERAMIC)]:
        s.disc(-.17,y,.02,r,h,c,n=20)
    for y in [1.55,1.61,1.67]:
        s.disc(-.17,y,.02,.255,.024,COPPER)
    detector=Part()
    detector.barrel((.21,1.21,.02),(.83,1.62,.02),.094,SILVER)
    detector.barrel((.57,1.46,.02),(.89,1.67,.02),.18,PLUM,tip=.21)
    detector.box(.89,1.67,.02,.26,.26,.32,INK)
    stroke(m,'EDX detector insertion',detector,(-.10,-.066,0))


def section_polisher(m):
    s = deck(m, 1.97, -1.18, 1.15, .74)
    # Three consumable lapping discs hold distinct grit finishes; fixture oscillates above the active disc.
    s.box(0,.83,0,1.99,.15,1.20,INK)
    for x,z,r,c in [(-.36,.08,.43,'#94a3a6'),(.63,-.25,.29,PLUM),(.65,.40,.23,COPPER)]:
        s.disc(x,.97,z,r,.19,STEEL,n=24)
        s.disc(x,1.075,z,r*.94,.036,c,n=28)
        s.disc(x,1.10,z,r*.25,.025,FOG,n=16)
    s.disc(-.69,1.32,-.48,.12,1.02,STEEL)
    arm=Part()
    arm.barrel((-.69,1.68,-.48),(-.34,1.68,.08),.093,FOG)
    arm.disc(-.34,1.51,.08,.115,.34,INK)
    arm.disc(-.34,1.26,.08,.16,.18,CERAMIC)
    arm.disc(-.34,1.145,.08,.13,.06,GOLD)
    m.motion('Lapping fixture sweep',arm,(-.69,1.68,-.48),'rotation_euler',
             [(1,-.19),(25,.24),(49,-.19)],2)


def xray_laminography(m):
    s = deck(m, 2.04, -1.13, 1.11)
    # An oblique source/detector pair images a flat mounted panel on an azimuth turntable.
    s.box(0,.83,.0,1.89,.16,1.12,INK)
    s.profile([(-.98,.9),(-.59,.9),(-.64,1.22),(-.89,1.38)],-.30,.22,FOG)
    s.barrel((-.79,1.10,-.13),(-.43,1.22,-.04),.17,COPPER,tip=.077)
    s.box(.82,1.31,-.33,.20,.90,.26,STEEL)
    s.barrel((.84,1.73,-.30),(.63,1.66,.0),.10,INK)
    # Detector face is normal to the oblique imaging axis.
    s.profile([(.48,1.85),(.57,1.90),(.81,1.47),(.72,1.42)],-.29,.31,BLUE)
    s.barrel((0,.91,0),(0,1.23,0),.14,STEEL)
    table=Part()
    table.disc(0,1.25,0,.43,.09,FOG,bore=.31,n=24)
    table.box(0,1.31,0,.59,.055,.52,CERAMIC)
    coupon(table,0,1.36,0,.49,.41)
    spin(m,'Laminography specimen azimuth',table,(0,1.25,0),2)


def tsv_ir(m):
    s = deck(m, 2.00, -.90, 1.05)
    # Through-wafer IR inspection uses opposing optical heads and a clear-aperture edge chuck.
    s.box(-.59,1.31,-.37,.24,1.12,.31,BLUE)
    for y in [1.04,1.80]:
        s.box(-.32,y,-.31,.80,.17,.32,FOG)
        s.box(.01,y,-.10,.19,.15,.52,FOG)
    s.disc(.01,1.14,.10,.16,.15,INK,tip=.105)
    objective(s,.01,1.71,.10,.12)
    pkg.track(s,.12,.85,.08,1.47,.77)
    stage=Part()
    for x in [-.49,.49]:
        stage.box(x,1.08,.13,.12,.37,.63,STEEL)
    stage.disc(0,1.28,.13,.52,.085,INK,bore=.43,n=28)
    stage.disc(0,1.33,.13,.46,.037,PLUM,n=28)
    for row in range(3):
        for col in range(3):
            stage.disc((col-1)*.18,1.36,.13+(row-1)*.18,.049,.016,COPPER,bore=.026,n=8)
    stroke(m,'IR through-wafer translation',stage,(.14,0,0))


MODELS = {
    'bump-aoi': bump_aoi,
    'shadow-moire': shadow_moire,
    'acoustic-scan': acoustic_scan,
    'white-light-interferometer': interferometer,
    'coordinate-probe': coordinate_probe,
    'film-ellipsometer': film_ellipsometer,
    'die-shear': die_shear,
    'wire-pull': wire_pull,
    'sem-edx': sem_edx,
    'section-polisher': section_polisher,
    'xray-laminography': xray_laminography,
    'tsv-ir': tsv_ir,
}

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('raw_dir', type=Path)
    parser.add_argument('sheet', type=Path, nargs='?')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    pkg.export(args.raw_dir, MODELS)
    if args.sheet:
        pkg.contact_sheet(args.raw_dir, args.sheet, MODELS, 'METROLOGY  /  Packaging and HBM', frame=19)
