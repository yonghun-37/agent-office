"""Build the 12 back-end process tools. Usage: blender -b -P pkg-equipment.py -- RAW_DIR [SHEET.png].

Workshop coordinates are (X, height, front). Convert vertices, pivots and strokes
together to scene metres so rotating tooling, screens and load ports keep their proportions.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


BODY = 'pkg-body'
ACCENT = 'pkg-accent'
SIGNAL = 'pkg-signal'
HEAT = 'pkg-heat'
GLASS = 'housing-safety-glass'
INK = '#263e50'
STEEL = '#60808c'
FOG = '#acc1c8'
WINDOW = '#214653'
SILICON = '#6887ad'
MINT = '#71edc6'
GOLD = '#e8b974'
COPPER = '#bf825e'
SILVER = '#d1dbd8'


METRES_PER_UNIT = 1.62


def coord(point, metres_per_unit=METRES_PER_UNIT):
    x, height, front = point
    return Vector((x, -front, height)) * metres_per_unit


def rgba(hexcode):
    rgb = [int(hexcode[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb], 1)


def material(name, color, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    mat.diffuse_color = rgba(color)
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = mat.diffuse_color
    shader.inputs['Roughness'].default_value = .54
    if glow:
        shader.inputs['Emission Color'].default_value = mat.diffuse_color
        shader.inputs['Emission Strength'].default_value = glow
    return mat


def palette():
    mats = {BODY: material(BODY, '#e8f0eb'), ACCENT: material(ACCENT, '#559b97'),
            SIGNAL: material(SIGNAL, '#e0a21b', .35), HEAT: material(HEAT, '#ff954f', .8)}
    metal = material('pkg-tooling', '#ffffff')
    tint = metal.node_tree.nodes.new('ShaderNodeVertexColor')
    tint.layer_name = 'Finish'
    metal.node_tree.links.new(tint.outputs['Color'], metal.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    mats['detail'] = metal
    pane = material(GLASS, '#a2dada')
    shader = pane.node_tree.nodes['Principled BSDF']
    pane.diffuse_color = (*pane.diffuse_color[:3], .145)
    shader.inputs['Alpha'].default_value = .145
    shader.inputs['Roughness'].default_value = .29
    pane.use_backface_culling = False
    pane.surface_render_method = 'BLENDED'
    mats[GLASS] = pane
    return mats


class Part:
    """Batch disconnected solids into one mesh for a fixed or animated rigid assembly."""
    def __init__(self):
        self.points, self.faces, self.finishes = [], [], []

    def solid(self, vertices, faces, finish):
        offset = len(self.points)
        self.points.extend(vertices)
        for face in faces:
            self.faces.append([offset + i for i in face])
            self.finishes.append(finish)

    def rings(self, rows, finish, closed=False):
        n = len(rows[0])
        faces = [] if closed else [list(reversed(range(n)))]
        for j in range(len(rows) if closed else len(rows) - 1):
            a, b = j * n, (j + 1) % len(rows) * n
            for i in range(n):
                k = (i + 1) % n
                faces.append((a + i, a + k, b + k, b + i))
        if not closed:
            faces.append([(len(rows) - 1) * n + i for i in range(n)])
        self.solid([v for row in rows for v in row], faces, finish)

    def box(self, x, y, z, w, h, d, finish, bevel=.035):
        r = min(bevel, w * .13, d * .13, h * .24)
        rows = []
        for dy, inset in [(-h / 2, r * .6), (-h / 2 + r, 0), (h / 2 - r, 0), (h / 2, r * .6)]:
            a, b = w / 2 - inset, d / 2 - inset
            rim = [(a-r, b), (a, b-r), (a, -b+r), (a-r, -b),
                   (-a+r, -b), (-a, -b+r), (-a, b-r), (-a+r, b)]
            rows.append([(x + dx, y + dy, z + dz) for dx, dz in rim])
        self.rings(rows, finish)

    def sheet(self, x, y, z, w, h, d, finish):
        # Folded sheet stock and glazing beads have square edges.
        rim = [(w/2, d/2), (w/2, -d/2), (-w/2, -d/2), (-w/2, d/2)]
        self.rings([[(x+dx, y+dy, z+dz) for dx, dz in rim] for dy in (-h/2, h/2)], finish)

    def barrel(self, start, end, radius, finish, tip=None, bore=0, n=16):
        """Solid, tapered, or hollow cylinder around an arbitrary axis."""
        a, b = Vector(start), Vector(end)
        axis = (b-a).normalized()
        u = axis.cross(Vector((1, 0, 0)) if abs(axis.x) < .9 else Vector((0, 1, 0))).normalized()
        v = axis.cross(u)
        basis = [u * math.cos(i * math.tau / n) + v * math.sin(i * math.tau / n) for i in range(n)]
        profile = [(a, radius), (b, tip if tip is not None else radius)]
        if bore:
            profile.extend([(b, bore), (a, bore)])
        self.rings([[p + r * radial for radial in basis] for p, r in profile], finish, bool(bore))

    def disc(self, x, y, z, r, h, finish, **options):
        self.barrel((x, y-h/2, z), (x, y+h/2, z), r, finish, **options)

    def profile(self, outline, back, front, finish):
        # Counterclockwise outline in the front (X,height) plane.
        self.rings([[(x, y, z) for x, y in outline] for z in (back, front)], finish)

    def mesh(self, name, mats, pivot=(0, 0, 0), *, metres_per_unit=METRES_PER_UNIT):
        origin = coord(pivot, metres_per_unit)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([coord(v, metres_per_unit) - origin for v in self.points], [], self.faces)
        mesh.update()
        keys = list(dict.fromkeys(f if f in mats else 'detail' for f in self.finishes))
        for key in keys:
            mesh.materials.append(mats[key])
        colors = {f: rgba(f) if f.startswith('#') else (1, 1, 1, 1) for f in set(self.finishes)}
        attr = mesh.color_attributes.new(name='Finish', type='BYTE_COLOR', domain='CORNER')
        for face, finish in zip(mesh.polygons, self.finishes):
            face.material_index = keys.index(finish if finish in mats else 'detail')
            for i in face.loop_indices:
                attr.data[i].color = colors[finish]
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = origin
        return obj


class SheetMetalPart(Part):
    """Keep the small flat details on instrument chassis square-cut."""
    def box(self, x, y, z, w, h, d, finish, bevel=.035):
        if min(w, h, d) <= .115:
            self.sheet(x, y, z, w, h, d, finish)
        else:
            super().box(x, y, z, w, h, d, finish, bevel)


class Machine:
    def __init__(self, mats):
        self.body, self.tooling, self.mats = SheetMetalPart(), SheetMetalPart(), mats
        self.housing = {}
        self.hood = {}

    def surface(self, category, side):
        return self.housing.setdefault(f'housing_{category}_{side}', SheetMetalPart())

    def motion(self, name, part, pivot, channel, keys, axis=None):
        name = 'mechanism_' + name.replace(' ', '_')
        obj = part.mesh(name, self.mats, pivot)
        for frame, value in keys:
            if channel == 'location':
                obj.location = coord(pivot) + coord(value)
            elif channel == 'scale':
                obj.scale = value
            else:
                obj.rotation_euler[axis] = value
            obj.keyframe_insert(data_path=channel, frame=frame)
        # Blender merges every active object action under one named clip at export.
        obj.animation_data.action.name = name
        return obj


def stroke(m, name, part, offset, frames=(1, 25, 49)):
    m.motion(name, part, (0, 0, 0), 'location', list(zip(frames, [(0, 0, 0), offset, (0, 0, 0)])))


def spin(m, name, part, pivot, axis):
    # Euler Z is exported Y (vertical), Euler Y is exported -Z (front axle).
    m.motion(name, part, pivot, 'rotation_euler', [(1, 0), (13, math.pi/2), (25, math.pi),
              (37, math.pi*1.5), (49, math.tau)], axis)


def cabinet(m, w, d, h=.69, *, side_feed=False):
    s = m.body
    # Leave a service chase behind the tooling and a loading apron in front of it.
    w, d = max(2.60, w + .16), d + .71
    m.deck = (w, d, h)
    s.box(0, .08, 0, w-.13, .16, d-.10, INK, .055)
    s.box(0, .12+(h-.12)/2, 0, w-.025, h-.12, d-.025, BODY, .07)
    s.box(0, h-.08, 0, w, .105, d, ACCENT)
    s.box(0, h+.012, 0, w, .09, d, STEEL)
    front = d/2
    s = m.surface('panel', 'front')
    s.box(-w*.22, .37, front-.004, w*.40, .32, .025, FOG)
    s.box(-w*.22, .38, front+.010, w*.37, .28, .025, BODY)
    for i in range(3):
        s.box(-w*.30, .32+.058*i, front+.026, w*.14, .025, .012, STEEL)
    s.box(w*.235,.37,front-.004,w*.39,.32,.025,FOG)
    s.box(w*.235,.38,front+.010,w*.36,.28,.025,BODY)
    s.box(w*.11,.39,front+.029,.026,.11,.017,STEEL)
    # The cassette nest projects beyond the cabinet, with a pair of retaining guides.
    s = m.body
    if not side_feed:
        load_x = -w * .20
        s.box(load_x, h-.10, front+.02, .68, .20, .24, BODY)
        s.box(load_x, h+.015, front+.005, .92, .10, .44, STEEL)
        s.box(load_x, h+.079, front+.012, .78, .046, .39, WINDOW)
        for side in [-1, 1]:
            s.box(load_x+side*.37, h+.122, front+.016, .044, .065, .35, FOG)
    s.box(0, h+.12, -front+.12, w-.18, .19, .22, BODY)
    for i in range(5):
        s.box(-w*.30+i*.15, h+.222, -front+.12, .08, .018, .13, STEEL)
    # A slight tilt and a forward offset keep the operator screen legible at the load bay.
    x, y, z = w*.335, 1.00, front-.11
    s.disc(x,h+.077,z-.02,.085,.07,INK)
    s.box(x,(h+.98)/2,z-.02,.072,.98-h,.065,STEEL)
    panel_start = len(s.points)
    s.box(x,y,z,.54,.29,.065,INK)
    s.box(x-.048,y+.004,z+.036,.33,.185,.012,WINDOW)
    for i, height in enumerate([.045,.079,.107,.070]):
        s.box(x-.148+i*.057,y-.052+height/2,z+.046,.030,height,.008,MINT)
    for dy,color in [(.046,COPPER),(-.046,SILVER)]:
        s.barrel((x+.157,y+dy,z+.032),(x+.157,y+dy,z+.052),.026,color,n=10)
    angle = math.radians(15)
    for i in range(panel_start,len(s.points)):
        px,py,pz = s.points[i]
        dy,dz = py-y,pz-z
        s.points[i] = (px,y+dy*math.cos(angle)+dz*math.sin(angle),
                       z+dz*math.cos(angle)-dy*math.sin(angle))
    # Side service door and hinge blocks remain visible in the oblique floor view.
    s = m.surface('panel', 'right')
    side = w/2-.030
    s.box(side,.39,0,.028,.34,d*.68,FOG)
    s.box(side+.014,.39,0,.021,.30,d*.64,BODY)
    for dz in [-.24,.24]:
        s.box(side+.020,.40,dz,.018,.115,.033,STEEL)
    return m.tooling


def enclosure(m, *, top=None, left=None, right=None, back=None, front=None):
    """Set custom guard bounds in workshop units (X, height, front)."""
    m.hood = {k: v for k, v in dict(top=top, left=left, right=right, back=back, front=front).items()
              if v is not None}


def tower(s, x, y, z):
    # Reserve the beacon's mounting side. The enclosure sets its final roof elevation.
    s.beacon = (x, y, z)


def close_machine(m):
    w, d, deck = m.deck
    x_light, original_top, _ = m.tooling.beacon
    # The original tower elevations and fixed tooling distinguish tall presses from low wet benches.
    top = m.hood.get('top', max(1.81, original_top + .08, max(y for _, y, _ in m.tooling.points) + .067))
    left = m.hood.get('left', -w/2+.045)
    right = m.hood.get('right', w/2-.045)
    back = m.hood.get('back', -d/2+.048)
    # Leave the cassette's complete vertical prism clear at the front apron.
    front = m.hood.get('front', d/2-.355)
    base = deck+.055
    span, depth = right-left, front-back
    mid, center = (left+right)/2, (front+back)/2
    steel = '#b0c0c2'
    seal = '#455963'
    white = '#e0e9e7'
    mats = m.mats


    # One glass sheet per face. The rear extraction plenum occupies a narrow strip
    # at the back of the skylight, leaving a direct view down onto moving tooling.
    brow, sill, plenum = .070, .074, min(.24, depth*.16)
    low, high = base+sill, top-brow
    def glass(side, points):
        m.surface('glass', side).solid(points, [(0, 1, 2, 3)], GLASS)
    glass('front', [(left,low,front),(right,low,front),(right,high,front),(left,high,front)])
    glass('back', [(right,low,back),(left,low,back),(left,high,back),(right,high,back)])
    for side, x in [('left',left),('right',right)]:
        points = [(x,low,back),(x,low,front),(x,high,front),(x,high,back)]
        glass(side, points if side == 'left' else points[::-1])
    glass('roof', [(left,top,back+plenum),(left,top,front),(right,top,front),(right,top,back+plenum)])

    for side, z in [('front',front), ('back',back)]:
        frame = m.surface('frame', side)
        frame.sheet(mid, low, z, span, .026, .038, seal)
        frame.sheet(mid, high, z, span, .027, .042, seal)
        for x in (left, right):
            frame.sheet(x, (high+low)/2, z, .045, high-low, .049, steel)
        panel = m.surface('panel', side)
        panel.sheet(mid, top-brow/2, z, span+.045, brow, .055, white)
        panel.sheet(mid, base+sill/2, z, span+.045, sill, .049, white)
    # Recessed dark handle and hinge pins identify the interlocked operator door.
    frame = m.surface('frame', 'front')
    frame.sheet(right-.082, low+(high-low)*.39, front+.022, .043, .19, .04, seal)
    for y in (low+.13, high-.13):
        frame.sheet(left+.019, y, front+.019, .073, .068, .033, steel)
    for side, x in [('left',left),('right',right)]:
        frame = m.surface('frame', side)
        frame.sheet(x, low, center, .038, .028, depth, seal)
        frame.sheet(x, high, center, .038, .028, depth, seal)
        panel = m.surface('panel', side)
        panel.sheet(x, top-brow/2, center, .047, brow, depth, white)
        panel.sheet(x, base+sill/2, center, .047, sill, depth, white)
        panel.sheet(x, (high+low)/2, back+.077, .050, high-low, .155, white)
    roof = m.surface('panel', 'roof')
    roof.sheet(mid, top, back+plenum/2, span+.046, .057, plenum, white)
    for i in range(6):
        roof.sheet(mid+(i-2.5)*.102, top+.032, back+plenum/2, .041, .010, plenum*.64, seal)
    frame = m.surface('frame', 'roof')
    for x in (left, right):
        frame.sheet(x, top, center, .033, .026, depth, steel)
    for z in (back+plenum, front):
        frame.sheet(mid, top, z, span, .026, .031, steel)

    x = left+.14 if x_light < 0 else right-.14
    z = back+plenum/2
    # A rear cable riser supports the process beacon even when the skin is removed.
    m.tooling.sheet(x, (top+base)/2, z, .080, top-base, .082, steel)
    beacon_scale = min(1, (2.68-top)/.347)
    for y, radius, height, finish in [
        (.04,.073,.056,seal), (.101,.034,.09,steel), (.158,.060,.035,seal),
        (.198,.058,.050,'#77bda2'), (.253,.058,.054,SIGNAL), (.304,.057,.043,'#c5776f'),
        (.336,.061,.021,seal)]:
        m.tooling.disc(x, top+y*beacon_scale, z, radius, height*beacon_scale, finish, n=12)
    m.body.mesh('Body', mats)
    m.tooling.mesh('mechanism_fixed', mats)
    for name, part in m.housing.items():
        part.mesh(name, mats)


def wafer(s, x, y, z, r, ring=False):
    if ring:
        s.disc(x, y, z, r*1.18, .045, SILVER, bore=r*1.05, n=28)
    s.disc(x, y, z, r, .04, SILICON, n=28)
    for i in [-1, 0, 1]:
        delta = i*r*.44
        width = math.sqrt(r*r - delta*delta)*1.88
        s.box(x+delta, y+.024, z, .012, .008, width, FOG)
        s.box(x, y+.029, z+delta, width, .008, .012, FOG)


def track(s, x, y, z, length, depth):
    s.box(x, y, z, length, .10, depth, INK)
    for side in [-1, 1]:
        s.box(x, y+.063, z+side*(depth/2-.025), length, .07, .047, SILVER)


def strip(s, x, y, z, length, count=4):
    s.box(x, y, z, length, .028, .29, GOLD)
    for i in range(count):
        xx = x + length*((i+.5)/count-.5)
        s.box(xx, y+.028, z, length/count*.55, .04, .19, INK)


def reel(s, x, y, z, radius, length, finish):
    """Axle faces front so the flange spokes can be seen from the map camera."""
    for dz in [-length/2, length/2]:
        s.barrel((x,y,z+dz-.018), (x,y,z+dz+.018), radius, STEEL, bore=radius*.77, n=24)
    s.barrel((x,y,z-length/2+.012), (x,y,z+length/2-.012), radius*.84, finish, n=24)
    for angle in [0, 2.094, 4.189]:
        face = z+length/2+.023
        s.barrel((x,y,face), (x+radius*.82*math.cos(angle),y+radius*.82*math.sin(angle),face),
                 radius*.07, FOG, n=8)
    s.barrel((x,y,z+length/2), (x,y,z+length/2+.05), radius*.20, INK)


def grinder(m):
    s = cabinet(m, 2.15, 1.48)
    s.box(.05, 1.22, -.43, .62, 1.06, .44, BODY, .08)
    s.box(-.13, 1.87, -.16, .96, .24, .90, ACCENT, .09)
    s.box(-.27, 1.76, .16, .61, .22, .55, BODY)
    chuck = Part()
    chuck.disc(-.28,.83,.12,.49,.14,INK,n=28)
    wafer(chuck,-.28,.925,.12,.43)
    chuck.box(-.61,.954,.10,.08,.026,.12,GOLD)
    spin(m, 'Wafer chuck', chuck, (-.28,.83,.12), 2)
    wheel = Part()
    wheel.disc(-.27,1.51,.16,.19,.36,STEEL)
    wheel.disc(-.27,1.31,.16,.285,.12,FOG)
    wheel.disc(-.27,1.23,.16,.32,.07,COPPER)
    stroke(m,'Grind spindle',wheel,(0,-.23,0))
    for i in range(3):
        s.disc(.65,.80+i*.057,.12,.29,.038,SILICON,n=22)
    tower(s,.18,1.99,-.38)


def mounter(m):
    s = cabinet(m,2.22,1.45)
    # Two open reel stands leave the tape web and the wafer load ring visible.
    for x, height in [(-.60,1.47),(.71,1.17)]:
        s.box(x,(height+.73)/2,-.33,.20,height-.73,.24,BODY)
        s.barrel((x,height,-.42),(x,height,.12),.085,INK)
    supply = Part()
    reel(supply,-.60,1.47,-.07,.39,.40,FOG)
    spin(m,'Tape supply reel',supply,(-.60,1.47,-.07),1)
    reel(s,.71,1.17,-.10,.24,.35,ACCENT)
    s.profile([(-.64,1.14),(.65,.96),(.67,1.00),(-.62,1.18)],-.24,.11,MINT)
    wafer(s,-.04,.82,.24,.34,True)
    nip = Part()
    for z in [-.17,.24]:
        nip.box(.0,1.19,z,.16,.42,.075,STEEL)
    nip.barrel((0,1.04,-.20),(0,1.04,.27),.098,ACCENT)
    stroke(m,'Laminating roller',nip,(.30,-.04,0))
    tower(s,.91,.75,-.48)


def saw(m):
    s = cabinet(m,2.25,1.46)
    # Cutting spindle projects out from the rear enclosure, exposing the saw plane.
    s.box(-.20,1.15,-.40,1.42,.82,.49,BODY,.095)
    s.box(-.22,1.55,-.38,1.47,.13,.55,ACCENT)
    s.barrel((-.18,1.35,-.31),(-.18,1.35,.14),.20,STEEL)
    blade = Part()
    blade.barrel((-.18,1.35,.11),(-.18,1.35,.16),.335,SILVER,n=32)
    blade.barrel((-.18,1.35,.15),(-.18,1.35,.21),.13,INK)
    for angle in [0,2.094,4.189]:
        x, y = -.18+.217*math.cos(angle),1.35+.217*math.sin(angle)
        blade.barrel((x,y,.157),(x,y,.167),.031,STEEL,n=8)
    spin(m,'Dicing blade',blade,(-.18,1.35,.135),1)
    track(s,0,.805,.23,1.96,.54)
    stage = Part()
    stage.disc(-.27,.885,.22,.34,.08,STEEL)
    wafer(stage,-.27,.946,.22,.29,True)
    stroke(m,'X stage',stage,(.51,0,0))
    for a,b in [((.54,1.50,-.25),(.48,1.62,.12)),((.48,1.62,.12),(.15,1.29,.22))]:
        s.barrel(a,b,.043,ACCENT)
    s.barrel((.15,1.29,.22),(.03,1.14,.22),.055,GOLD,tip=.020)
    tower(s,-.68,1.62,-.45)


def die_bonder(m):
    s = cabinet(m,2.50,1.45)
    wafer(s,-.61,.84,.09,.39,True)
    track(s,.54,.86,.20,.97,.38)
    strip(s,.54,.94,.20,.86,3)
    s.box(.05,1.22,-.38,.34,.95,.36,BODY)
    s.box(.02,1.68,-.31,1.66,.18,.32,ACCENT)
    s.barrel((-.74,1.59,-.14),(.78,1.59,-.14),.052,SILVER)
    head = Part()
    head.box(-.58,1.56,-.06,.35,.35,.37,STEEL)
    head.box(-.58,1.47,.12,.27,.25,.24,BODY)
    head.disc(-.58,1.29,.17,.085,.17,INK)
    head.disc(-.58,1.18,.17,.061,.08,GOLD,tip=.027)
    m.motion('Die pick head',head,(0,0,0),'location',[(1,(0,0,0)),(8,(0,-.20,0)),
             (15,(0,0,0)),(30,(1.09,0,0)),(37,(1.09,-.14,0)),(43,(1.09,0,0)),(49,(0,0,0))])
    tower(s,.77,1.77,-.34)


def wire_bonder(m):
    s = cabinet(m,2.05,1.45)
    s.profile([(-.76,.74),(-.28,.74),(-.28,1.15),(.10,1.46),(.03,1.64),(-.38,1.64),(-.76,1.36)],-.51,-.09,BODY)
    reel(s,-.46,1.72,-.20,.253,.20,GOLD)
    # Gold bond wire travels from the spool via the guides to the capillary.
    for a,b in [((-.48,1.94,-.07),(-.08,1.88,.03)),((-.08,1.88,.03),(.21,1.53,.21))]:
        s.barrel(a,b,.016,GOLD,n=8)
    track(s,.05,.82,.22,1.66,.36)
    strip(s,.03,.90,.22,1.47)
    s.box(.70,1.08,-.22,.38,.66,.55,STEEL)
    for i in range(5):
        s.box(.71,.88+i*.105,.039,.32,.039,.23,GOLD)
    head = Part()
    head.barrel((-.13,1.56,-.08),(.20,1.39,.20),.12,ACCENT,tip=.092)
    head.disc(.20,1.29,.20,.082,.21,FOG)
    head.barrel((.20,1.19,.20),(.20,1.02,.20),.051,GOLD,tip=.017)
    m.motion('Wire capillary',head,(0,0,0),'location',[(1,(0,0,0)),(11,(0,-.07,0)),(22,(.19,.03,0)),(31,(.19,-.07,0)),(49,(0,0,0))])
    s.box(-.60,1.45,-.42,.44,.15,.24,BODY)
    tower(s,-.78,1.53,-.42)


def oven(m):
    s = cabinet(m,2.78,1.38,.63,side_feed=True)
    # The inline conveyor is served through its left end rather than the front apron.
    enclosure(m, left=-.798, right=1.04, back=-.72, front=.56, top=1.86)
    track(s,0,.78,.06,2.73,.70)
    # A flush side-loading nest remains stationary while the downstream belt indexes.
    s.sheet(-1.17,.847,.14,.56,.114,.64,STEEL)
    for z in [-.23,.51]:
        s.sheet(-1.17,.902,z,.55,.068,.041,FOG)
    for x in [-.54,.075,.69]:
        # Each oven zone hangs from its own hood, with a front inspection slit.
        s.box(x,1.10,-.32,.60,.78,.42,BODY)
        s.box(x,1.43,-.05,.60,.28,.91,BODY,.085)
        s.box(x,1.31,.40,.55,.13,.10,ACCENT)
        s.box(x,1.423,.412,.42,.105,.045,INK)
        s.box(x,1.425,.441,.33,.048,.015,HEAT)
        s.box(x,1.12,-.071,.48,.20,.04,WINDOW)
        s.box(x,1.13,-.046,.38,.09,.028,HEAT)
        s.barrel((x,1.52,-.24),(x,1.72,-.24),.099,STEEL)
        s.disc(x,1.74,-.24,.135,.055,INK)
    belt = Part()
    # A walking-beam conveyor lifts on its feed stroke and retracts below the rails.
    for x in [-.57,.03,.63]:
        strip(belt,x,.89,.14,.42,2)
    m.motion('Conveyor pallets',belt,(0,0,0),'location',[(1,(0,0,0)),(6,(0,.023,0)),
             (29,(.36,.023,0)),(34,(.36,-.09,0)),(44,(0,-.09,0)),(49,(0,0,0))])
    glow = Part()
    for x in [-.54,.075,.69]:
        glow.box(x,1.218,.28,.49,.078,.31,HEAT)
    m.motion('Heater banks',glow,(0,1.26,.23),'scale',[(1,(1,1,.5)),(25,(1,1,1.7)),(49,(1,1,.5))])
    tower(s,-.84,1.58,-.40)


def mold(m):
    s = cabinet(m,2.15,1.48)
    for x in [-.66,.49]:
        for z in [-.42,.28]:
            s.disc(x,1.34,z,.072,1.20,SILVER)
            s.disc(x,.86,z,.11,.13,INK)
    s.box(-.09,1.98,-.08,1.55,.30,1.01,BODY,.09)
    s.disc(-.09,2.19,-.12,.30,.19,ACCENT)
    s.disc(-.09,2.31,-.12,.22,.08,STEEL)
    s.box(-.09,.91,-.04,1.05,.25,.70,INK)
    strip(s,-.09,1.055,-.04,.81)
    ram = Part()
    ram.disc(-.09,1.72,-.08,.20,.39,STEEL)
    ram.box(-.09,1.54,-.07,1.34,.19,.87,ACCENT)
    ram.box(-.09,1.40,-.04,1.02,.14,.66,INK)
    stroke(m,'Moving platen',ram,(0,-.25,0))
    gate = Part()
    gate.box(-.09,1.05,.49,1.20,.075,.08,COPPER)
    for x in [-.66,.48]:
        gate.box(x,1.19,.49,.07,.32,.08,STEEL)
    stroke(m,'Load safety gate',gate,(0,.27,0))
    tower(s,.48,2.13,-.37)


def marker(m):
    s = cabinet(m,2.18,1.42)
    track(s,0,.80,.17,1.76,.52)
    strip(s,0,.892,.17,1.49)
    for x in [-.75,.75]:
        s.box(x,1.29,-.17,.13,1.06,.31,STEEL)
        s.box(x,1.76,-.11,.22,.25,.44,BODY)
    # Rear laser shield has a tinted viewing window and a return on both edges.
    s.box(0,1.26,-.48,1.75,1.00,.11,BODY)
    s.box(0,1.30,-.41,1.52,.65,.035,WINDOW)
    for x in [-.82,.82]:
        s.box(x,1.24,-.34,.10,.97,.27,BODY)
    s.box(0,1.79,-.13,1.61,.15,.24,ACCENT)
    head = Part()
    head.box(-.44,1.73,.05,.40,.36,.44,BODY)
    head.disc(-.44,1.50,.16,.132,.19,INK)
    head.disc(-.44,1.37,.16,.11,.11,STEEL,tip=.069)
    head_obj = m.motion('Laser gantry',head,(0,0,0),'location',[(1,(0,0,0)),(25,(.88,0,0)),(49,(0,0,0))])
    beam = Part()
    beam.disc(-.44,1.13,.16,.019,.38,HEAT,n=8)
    beam.disc(-.44,.949,.16,.058,.018,HEAT,n=12)
    beam_obj = m.motion('Pulsed laser beam',beam,(-.44,1.13,.16),'scale',
                        [(f,(k,k,k)) for f,k in [(1,1),(8,.04),(13,1),(21,.08),(27,1),(34,.05),(41,1),(45,.08),(49,1)]])
    beam_obj.parent = head_obj
    tower(s,.76,1.89,-.25)


def trim(m):
    s = cabinet(m,1.92,1.44)
    # Open C-frame with eccentric flywheel and a narrow two-level stamping die.
    s.profile([(-.77,.73),(-.41,.73),(-.41,1.46),(.38,1.46),(.51,1.56),(.47,1.88),
               (.27,2.01),(-.48,2.01),(-.77,1.77)],-.43,-.08,BODY)
    fly = Part()
    reel(fly,-.43,1.66,-.01,.275,.15,ACCENT)
    spin(m,'Eccentric flywheel',fly,(-.43,1.66,-.01),1)
    track(s,0,.82,.20,1.79,.43)
    strip(s,.10,.90,.21,1.53)
    s.box(.20,1.00,.18,.58,.16,.42,STEEL)
    s.box(.20,1.56,-.03,.39,.24,.48,ACCENT)
    punch = Part()
    punch.box(.20,1.36,.14,.22,.33,.18,STEEL)
    punch.box(.20,1.22,.16,.46,.12,.33,INK)
    for x in [.06,.20,.34]:
        punch.box(x,1.13,.19,.058,.10,.13,SILVER)
    stroke(m,'Trim punch',punch,(0,-.078,0))
    tower(s,-.52,2.01,-.31)


def ball_attach(m):
    s = cabinet(m,2.30,1.48)
    # Inverted conical ball hopper, metering neck and a perforated placement head.
    s.disc(-.60,1.57,-.10,.135,.34,STEEL,tip=.38,n=24)
    s.disc(-.60,1.81,-.10,.38,.18,FOG,n=24)
    s.disc(-.60,1.91,-.10,.41,.05,ACCENT,bore=.33,n=24)
    for row in range(3):
        for col in range(4):
            x, z = -.60+(col-1.5)*.108+(row%2)*.035, -.10+(row-1)*.12
            s.disc(x,1.918,z,.067,.077,SILVER,tip=.028,n=8)
    for side in [-1,1]:
        s.box(-.60+side*.26,1.17,-.20,.071,.84,.10,STEEL)
    s.barrel((-.60,1.44,-.10),(-.59,1.27,-.10),.082,INK)
    s.barrel((-.59,1.27,-.10),(.28,1.47,-.10),.075,STEEL)
    s.box(.49,1.14,-.40,.24,.77,.22,BODY)
    s.box(.35,1.53,-.18,.57,.18,.62,BODY)
    track(s,.45,.83,.18,1.07,.67)
    s.box(.42,.91,.16,.70,.07,.57,INK)
    head = Part()
    head.disc(.40,1.37,.13,.11,.26,STEEL)
    head.box(.40,1.23,.13,.68,.15,.53,ACCENT)
    for i in range(4):
        for j in range(3):
            x, z = .174+.15*i, -.044+.167*j
            head.disc(x,1.121,z,.026,.081,FOG,n=8)
            s.disc(x,.967,z,.044,.038,SILVER,tip=.023,n=8)
    stroke(m,'Ball placement tooling',head,(0,-.105,0))
    tower(s,.86,.75,-.47)


def inspection(m):
    s = cabinet(m,2.36,1.50)
    for side, x in [('left',-.96),('right',.96)]:
        shell = m.surface('panel', side)
        shell.box(x,1.32,-.48,.33,1.18,.40,BODY,.08)
        shell.box(x,1.32,.46,.21,1.18,.12,BODY)
    s.box(0,1.29,-.61,1.82,1.09,.16,WINDOW)
    roof = m.surface('panel','roof')
    roof.box(0,1.94,-.48,2.20,.23,.39,BODY,.08)
    roof.box(0,1.94,.49,2.20,.13,.17,BODY)
    roof.box(.12,1.94,.578,1.11,.075,.044,ACCENT)
    s.box(0,.88,.15,1.78,.18,.79,STEEL)
    strip(s,.20,.987,.21,1.17)
    # The yoke rotates about the board, with the X-ray source opposite its flat detector.
    yoke = Part()
    x, y = .36,1.38
    yoke.barrel((x,y,-.05),(x,y,.03),.34,FOG,bore=.262,n=24)
    for side in [-1,1]:
        yoke.box(x+side*.28,y,.155,.083,.13,.33,FOG)
    yoke.box(x+.28,y,.35,.11,.27,.26,MINT)
    yoke.barrel((x-.35,y,.33),(x-.19,y,.33),.115,GOLD,tip=.065)
    spin(m,'Detector yoke',yoke,(x,y,.02),1)
    door = Part()
    for x in [-.80,-.16]:
        door.box(x,1.40,.53,.07,.87,.095,FOG)
    for y in [1.00,1.80]:
        door.box(-.48,y,.53,.58,.07,.095,FOG)
    door.solid([(-.765,1.03,.53),(-.195,1.03,.53),(-.195,1.77,.53),(-.765,1.77,.53)],[(0,1,2,3)],GLASS)
    door.box(-.22,1.24,.618,.043,.20,.056,INK)
    stroke(m,'Shield door',door,(.78,0,0))
    tower(s,-.88,2.055,-.43)


def handler(m):
    s = cabinet(m,2.55,1.46)
    # Open elevator tower at left, socket bed and rail-mounted transfer arm at right.
    for x in [-1.01,-.45]:
        for z in [-.32,.24]:
            s.box(x,1.39,z,.068,1.24,.068,STEEL)
    s.box(-.73,2.02,-.04,.72,.13,.75,BODY)
    lift = Part()
    for i in range(5):
        y = .93+i*.11
        lift.box(-.73,y,-.04,.56,.048,.53,INK)
        lift.box(-.73,y+.025,.22,.46,.027,.035,GOLD if i==4 else FOG)
    stroke(m,'Tray elevator',lift,(0,.30,0))
    for x in [-.38,1.01]:
        s.box(x,1.18,-.36,.15,.83,.19,BODY)
    s.box(.32,1.62,-.33,1.61,.17,.23,ACCENT)
    s.barrel((-.44,1.53,-.21),(1.09,1.53,-.21),.045,SILVER)
    track(s,.52,.83,.11,1.18,.67)
    for i in range(3):
        for j in range(2):
            x, z = .15+i*.36,-.04+j*.27
            s.box(x,.91,z,.25,.11,.21,FOG)
            s.box(x,.97,z,.16,.05,.13,INK)
    shuttle = Part()
    shuttle.box(-.29,1.56,-.09,.35,.25,.44,STEEL)
    shuttle.box(-.29,1.45,.145,.30,.20,.24,BODY)
    shuttle.disc(-.29,1.29,.16,.079,.19,INK)
    m.motion('Test shuttle',shuttle,(0,0,0),'location',[(1,(0,0,0)),(20,(.94,0,0)),
             (26,(.94,-.16,0)),(33,(.94,0,0)),(49,(0,0,0))])
    tower(s,-.93,2.09,-.24)


MODELS = {
    'back-grinder': grinder, 'wafer-mounter': mounter, 'dicing-saw': saw,
    'die-bonder': die_bonder, 'wire-bonder': wire_bonder, 'mold-press': mold,
    'laser-marker': marker, 'trim-form': trim, 'ball-attach': ball_attach,
    'reflow-oven': oven, 'xray-aoi': inspection, 'final-test-handler': handler,
}


def export(directory, models=MODELS):
    directory.mkdir(parents=True, exist_ok=True)
    for name, build in models.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene = bpy.context.scene
        scene.frame_start, scene.frame_end = 1, 49
        bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
        model = Machine(palette())
        build(model)
        close_machine(model)
        scene.frame_set(1)
        bpy.ops.export_scene.gltf(filepath=str(directory / (name + '.glb')), export_format='GLB',
            export_animation_mode='ACTIVE_ACTIONS', export_nla_strips_merged_animation_name='Work',
            export_texcoords=False, export_cameras=False, export_lights=False)


def contact_sheet(directory, path, models=MODELS, title='PKG  /  Back-end process equipment', frame=1):
    """Render the exported GLBs together through an orthographic product camera."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 14
    scene.cycles.use_denoising = True
    extra_height = max(0, math.ceil(len(models) / 4) - 3) * 3.02
    scene.render.resolution_x = 1760
    scene.render.resolution_y = 1140 + round(extra_height * 1760 / 15.6)
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('Softbox')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (.61, .70, .78, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = .65
    scene.world = world
    camera = bpy.data.cameras.new('Catalog camera')
    cam = bpy.data.objects.new('Catalog camera', camera)
    scene.collection.objects.link(cam)
    toward = Vector((2.8, -6, 4.1)).normalized()
    cam.rotation_euler = (-toward).to_track_quat('-Z', 'Y').to_euler()
    cam.location = toward * 25
    camera.type, camera.ortho_scale = 'ORTHO', 15.6
    scene.camera = cam
    basis = cam.rotation_euler.to_matrix()
    right = basis @ Vector((1, 0, 0))
    up = basis @ Vector((0, 1, 0))
    cam.location -= up * (extra_height / 2)
    camera.ortho_scale = 15.6 * max(1, scene.render.resolution_y / scene.render.resolution_x)

    def print_mat(name, color):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        emission = nodes.new('ShaderNodeEmission')
        emission.inputs[0].default_value = rgba(color)
        mat.node_tree.links.new(emission.outputs[0], nodes['Material Output'].inputs['Surface'])
        return mat

    navy = print_mat('Ink', '#204654')
    label_color = print_mat('Secondary ink', '#417976')
    paper = print_mat('Paper', '#eaf0ef')
    bpy.ops.mesh.primitive_plane_add(size=30, location=-toward * 6)
    page = bpy.context.object
    page.rotation_euler = cam.rotation_euler
    page.data.materials.append(paper)

    def label(words, x, y, size, mat, align='LEFT'):
        curve = bpy.data.curves.new(words, 'FONT')
        curve.body, curve.size, curve.align_x = words, size, align
        obj = bpy.data.objects.new(words, curve)
        scene.collection.objects.link(obj)
        obj.rotation_euler = cam.rotation_euler
        obj.location = right*x + up*y + toward*2.5
        curve.materials.append(mat)

    label(title, -7.35, 4.43, .37, navy)
    label(f'EQUIPMENT CATALOG     01 — {len(models):02d}', 7.32, 4.45, .17, label_color, 'RIGHT')
    for i, name in enumerate(models):
        col, row = i % 4, i // 4
        x, y = (col-1.5)*3.78, 2.60-row*3.02
        before = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(directory / (name+'.glb')))
        root = bpy.data.objects.new('Display - '+name, None)
        scene.collection.objects.link(root)
        for obj in set(scene.objects) - before - {root}:
            if obj.parent is None:
                obj.parent = root
        root.location = right*x + up*(y-.34)
        root.scale = (.46, .46, .46)
        # A beveled presentation plinth picks up local contact shadows.
        pad = Part()
        pad.box(0,-.047,0,3.15,.09,2.76,'Pad')
        pad_obj = pad.mesh('Display plinth', {'Pad': material('Porcelain', '#bccdcb')})
        pad_obj.parent = root
        caption = name.replace('-', ' ').upper().replace('XRAY AOI','X-RAY / AOI')
        label(f'{i+1:02d}   {caption}', x, y-1.36, .195, navy, 'CENTER')
    for name, direction, power, angle in [
            ('Window',(-4,-5,8),2.0, .32), ('Rim',(4,3,5),1.0,.45)]:
        lamp = bpy.data.lights.new(name, 'SUN')
        lamp.energy, lamp.angle = power, angle
        obj = bpy.data.objects.new(name, lamp)
        scene.collection.objects.link(obj)
        obj.rotation_euler = (-Vector(direction)).to_track_quat('-Z','Y').to_euler()
    scene.frame_set(frame)
    path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('raw_dir', type=Path)
    parser.add_argument('sheet', type=Path, nargs='?')
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    export(args.raw_dir)
    if args.sheet:
        contact_sheet(args.raw_dir, args.sheet)
