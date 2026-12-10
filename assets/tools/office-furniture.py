"""Build procedural office furniture. Run with Blender --python ... -- OUT [SHEET.png].

Dimensions and authored points are in glTF metres (X, height, front = +Z).
Each material exports a standard base color, allowing per-instance palette swaps.
"""
import math
from pathlib import Path
import sys

import bmesh
import bpy
from mathutils import Vector


PAPER = "#EBEEE6"
INK = "#3F525D"
STEEL = "#84979D"
OAK = "#CAAA85"
BLUE = "#7296AC"
CORAL = "#C98368"
GOLD = "#DCB679"
ACCENT = "Accent"
GLASS = "Tinted glass"
TAU = math.tau


def world(point):
    x, h, z = point
    return Vector((x, -z, h))


def rgba(hex_color):
    def linear(i):
        c = int(hex_color[i:i+2], 16) / 255
        return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4
    return (*[linear(i) for i in (1, 3, 5)], 1)


def material(key, accent):
    cached = bpy.data.materials.get(key)
    if cached:
        return cached
    mat = bpy.data.materials.new(key)
    mat.use_nodes = True
    color = {ACCENT: accent, GLASS: "#90C8CB"}.get(key, key)
    mat.diffuse_color = rgba(color)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = mat.diffuse_color
    bsdf.inputs["Roughness"].default_value = .72
    if key == GLASS:
        bsdf.inputs["Alpha"].default_value = .45
        bsdf.inputs["Roughness"].default_value = .22
        mat.surface_render_method = 'BLENDED'
    return mat


class Solids:
    def __init__(self):
        self.verts, self.faces, self.slots = [], [], []

    def solid(self, points, faces, color):
        start = len(self.verts)
        self.verts.extend(world(p) for p in points)
        self.faces.extend(tuple(start+i for i in face) for face in faces)
        self.slots.extend([color] * len(faces))

    def loft(self, rings, color):
        n = len(rings[0])
        faces = [tuple(reversed(range(n)))]
        for k in range(len(rings)-1):
            for i in range(n):
                j = (i+1) % n
                faces.append((k*n+i, k*n+j, (k+1)*n+j, (k+1)*n+i))
        faces.append(tuple(range((len(rings)-1)*n, len(rings)*n)))
        self.solid([p for ring in rings for p in ring], faces, color)

    def box(self, x, h, z, w, height, d, color, bevel=.035, lean=0):
        # Chamfered octagonal stock. Lean offsets the top rim in depth.
        r = min(bevel, w*.19, height*.22, d*.19)
        rings = []
        for y, inset in [(-height/2,r*.64), (-height/2+r,0),
                         (height/2-r,0), (height/2,r*.64)]:
            a, b = w/2-inset, d/2-inset
            rim = [(a-r,b),(a,b-r),(a,-b+r),(a-r,-b),
                   (-a+r,-b),(-a,-b+r),(-a,b-r),(-a+r,b)]
            rings.append([(x+u,h+y,z+v+lean*y/height) for u,v in rim])
        self.loft(rings, color)

    def rod(self, a, b, r, color, end=None, n=12):
        a, b = Vector(a), Vector(b)
        axis = (b-a).normalized()
        u = axis.cross(Vector((1,0,0) if abs(axis.x) < .9 else (0,1,0))).normalized()
        v = axis.cross(u)
        self.loft([[c+rad*(u*math.cos(TAU*i/n)+v*math.sin(TAU*i/n)) for i in range(n)]
                   for c,rad in [(a,r),(b,r if end is None else end)]], color)

    def lathe(self, x, z, profile, color, n=24):
        self.loft([[(x+r*math.cos(TAU*i/n),h,z+r*math.sin(TAU*i/n)) for i in range(n)]
                   for h,r in profile], color)

    def dot(self, x,h,z,r,color,d=.014,n=16):
        self.rod((x,h,z),(x,h,z+d),r,color,n=n)

    def stroke(self, points, r, color):
        for a,b in zip(points,points[1:]):
            self.rod(a,b,r,color,n=8)

    def finish(self, name, accent, pivot=(0,0,0)):
        origin = world(pivot)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([p-origin for p in self.verts],[],self.faces)
        mesh.update()
        keys = list(dict.fromkeys(self.slots))
        for key in keys:
            mesh.materials.append(material(key, accent))
        for face, key in zip(mesh.polygons, self.slots):
            face.material_index = keys.index(key)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(name,mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = origin
        return obj


def bookcase(s,m):
    s.box(0,1.08,-.315,2.27,2.06,.09,"#9B8067")
    for x in [-1.14,1.14]:
        s.box(x,1.09,0,.12,2.18,.72,OAK)
    for h in [.08,.77,1.46,2.12]:
        s.box(0,h,0,2.16,.12,.72,OAK)
    # Spine labels, thumb holes, and small open storage boxes.
    for row,base in enumerate([.14,.83,1.52]):
        for i in range([6,4,5][row]):
            x = -.92+i*.232
            ht = [.50,.46,.51,.48][(i+row)%4]
            col = [ACCENT,BLUE,INK,CORAL][(i//2+row)%4]
            s.box(x,base+ht/2,.014,.207,ht,.46,col)
            s.box(x,base+ht*.69,.25,.137,.145,.015,PAPER)
            s.dot(x,base+.083,.248,.032,INK)
        if row != 1:
            for j in range(2):
                s.box(.79,base+.063+j*.13,.014,.48,.115,.46,[BLUE,PAPER][j])
        else:
            for x in [.30,.80]:
                s.box(x,base+.195,.02,.45,.39,.47,OAK)
                s.box(x,base+.265,.263,.19,.067,.016,INK)


def board(s,m):
    for x in [-.89,.89]:
        s.box(x,.18,0,.13,.10,.86,STEEL)
        for z in [-.30,.30]:
            s.rod((x-.055,.084,z),(x+.055,.084,z),.084,INK)
        s.box(x,.69,0,.09,1.02,.09,STEEL)
    s.box(0,.55,0,1.80,.08,.06,STEEL)
    s.box(0,1.51,0,2.5,1.31,.16,STEEL)
    s.box(0,1.51,.081,2.38,1.19,.025,PAPER)
    # Yield trend and stacked bar mini-chart on a rolling dry-erase board.
    for h in [1.14,1.36,1.58]:
        s.box(-.45,h,.099,1.23,.012,.013,STEEL)
    s.stroke([(x,h,.12) for x,h in [(-1.04,1.20),(-.85,1.32),(-.64,1.24),(-.40,1.56),(-.18,1.46),(.15,1.75)]],.025,ACCENT)
    for i,ht in enumerate([.25,.44,.34,.55]):
        s.box(.38+i*.18,1.12+ht/2,.10,.122,ht,.023,ACCENT if i%2 else CORAL)
    s.box(0,.86,.12,1.97,.055,.22,STEEL)
    s.rod((.27,.908,.16),(.56,.908,.16),.025,ACCENT)
    s.box(.73,.917,.15,.21,.056,.105,INK)


def purifier(s,m):
    s.box(0,.08,0,.79,.16,.69,INK)
    s.box(0,.46,0,.90,.67,.82,PAPER,.08)
    s.box(0,.51,.408,.65,.39,.008,ACCENT)
    s.box(0,1.03,-.22,.88,.56,.36,PAPER,.06)
    for x in [-.40,.40]:
        s.box(x,1.03,-.04,.10,.57,.59,PAPER)
    s.box(0,1.385,-.015,.90,.27,.77,ACCENT,.08)
    s.box(0,1.42,.376,.46,.115,.022,INK)
    for x,c in [(-.12,BLUE),(.12,CORAL)]:
        s.dot(x,1.42,.39,.039,c)
        s.lathe(x,.225,[(1.12,.040),(1.15,.044),(1.18,.063),(1.26,.055)],INK,12)
    s.box(0,.82,.13,.72,.075,.49,INK)
    s.lathe(-.12,.225,[(.865,.064),(.989,.084),(.997,.075)],PAPER,16)
    s.lathe(-.12,.225,[(.996,.073),(.998,.070)],STEEL,16)
    for i in range(6):
        s.box(-.24+i*.096,.861,.16,.036,.012,.29,STEEL)


def copier(s,m):
    s.box(-.05,.12,0,1.15,.24,.89,INK)
    s.box(-.05,.50,0,1.30,.65,1.02,PAPER,.065)
    for h in [.36,.60]:
        s.box(-.05,h,.512,1.17,.212,.035,STEEL)
        s.box(-.05,h+.066,.535,.46,.045,.02,INK)
    s.box(-.05,.84,-.17,1.30,.19,.66,INK)
    s.box(-.49,.98,-.04,.37,.42,.81,PAPER)
    s.box(.11,.88,.12,.81,.035,.44,PAPER)
    s.box(-.04,1.11,-.02,1.32,.155,.93,ACCENT,.065)
    s.box(-.11,1.237,-.08,1.05,.13,.74,PAPER,.065)
    s.box(-.08,1.323,-.13,.78,.07,.57,STEEL)
    s.box(.40,1.154,.448,.40,.10,.20,INK)
    s.box(.39,1.208,.449,.24,.019,.134,BLUE)


def lockers(s,m):
    s.box(0,.075,0,2.03,.15,.64,INK)
    s.box(0,1.11,-.015,2.10,2.02,.67,STEEL,.05)
    s.box(0,2.02,.33,2,.15,.035,ACCENT)
    for i in range(3):
        x = (i-1)*.68
        s.box(x,1.03,.317,.646,1.79,.070,ACCENT)
        for h in [1.63,1.70,1.77]:
            s.box(x,h,.354,.29,.030,.011,INK)
        s.box(x,1.42,.354,.223,.116,.01,PAPER)
        s.box(x-.222,1.01,.35,.05,.22,.02,INK)
        s.dot(x-.22,1.08,.36,.022,PAPER,.009)


def cabinet(s,m):
    s.box(0,.055,0,1.12,.11,.68,INK)
    s.box(0,.74,-.015,1.20,1.27,.72,STEEL)
    for i in range(3):
        h = .335+i*.406
        s.box(0,h,.329,1.10,.373,.078,ACCENT)
        s.box(0,h-.036,.372,.33,.101,.014,PAPER)
        s.box(0,h+.112,.360,.43,.049,.038,INK)
    s.box(0,1.365,0,1.20,.047,.76,OAK)


def partition(s,m):
    for x in [-1.03,1.03]:
        s.box(x,.05,0,.21,.10,.72,STEEL)
        s.box(x,.40,0,.072,.68,.08,STEEL)
    s.box(0,.99,0,2.4,1.18,.135,OAK)
    s.box(0,.99,.067,2.27,1.055,.03,ACCENT)
    for x,h,w,ht,c in [(-.73,1.09,.47,.48,PAPER),(-.17,.86,.36,.39,GOLD),(.37,1.12,.47,.51,PAPER),(.83,.83,.25,.26,BLUE)]:
        s.box(x,h,.091,w,ht,.02,c)
        s.dot(x,h+ht*.39,.106,.025,CORAL)
        if x == .37:
            s.dot(x,h-.035,.107,.145,BLUE)
            # Singulated die field on a pinned wafer inspection print.
            for dx,dy in [(0,0),(.072,0),(-.072,0),(0,.072),(0,-.072)]:
                s.box(x+dx,h-.035+dy,.123,.057,.057,.007,PAPER)
        elif c == PAPER:
            for i in range(3):
                s.box(x-.035,h+.045-i*.077,.107,w*(.67-.11*i),.021,.008,STEEL)
    s.box(0,.43,.063,2.32,.086,.14,STEEL)


def screen_feet(s, offset, depth, height):
    for x in [-offset, offset]:
        s.box(x,.042,0,.17,.084,depth,INK)
        s.box(x,height/2,0,.065,height,.075,STEEL)


def desk_screen(s,m):
    screen_feet(s,.88,.38,1.1)
    s.box(0,.79,0,2.06,.72,.11,ACCENT)
    s.box(0,.435,0,2.07,.046,.12,STEEL)
    for face in [-1,1]:
        s.box(0,1.08,face*.056,1.98,.018,.007,"#BED0C0")


def glass_screen(s,m):
    screen_feet(s,1.06,.44,1.56)
    s.box(0,.55,0,2.19,.86,.12,ACCENT)
    s.box(0,.99,0,2.19,.045,.13,STEEL)
    s.box(0,1.266,0,2.07,.51,.038,GLASS)
    s.box(0,1.536,0,2.19,.039,.075,STEEL)
    # A broken visibility stripe across both faces of the clear top light.
    for i in range(9):
        s.box((i-4)*.23,1.29,0,.16,.021,.041,PAPER,.002)


def acoustic_screen(s,m):
    screen_feet(s,.94,.50,1.50)
    s.box(0,.94,0,2.18,1.52,.14,"#8B6256")
    for i in range(9):
        x = (i-4)*.236
        s.box(x,.94,0,.218,1.48,.19,ACCENT,.06)
    for x in [-.49,.49]:
        # The timber handrail caps stop short of the centre join.
        s.box(x,1.707,0,.95,.045,.15,OAK)


def planter_screen(s,m):
    s.box(0,.075,0,2.04,.15,.46,INK)
    s.box(0,.40,0,2.20,.56,.52,ACCENT,.075)
    s.box(0,.69,0,2.23,.065,.55,OAK)
    s.box(0,.726,0,2.06,.018,.42,"#564D40")
    for i in range(7):
        x = (i-3)*.29
        for j in range(6):
            a = TAU*j/6 + i*.79
            dx, dz = math.cos(a), math.sin(a)
            spread = .12 + .035*((i+j)%3)
            height = .40 + .13*((i+2*j)%4)
            stem = Vector((x,.72,((i%2)-.5)*.09))
            tip = stem + Vector((spread*dx,height,spread*dz))
            mid = stem.lerp(tip,.58) + Vector((.035*dx,.06,.035*dz))
            edge = Vector((-.053*dz,0,.053*dx))
            keel = mid - Vector((.032*dx,0,.032*dz))
            s.solid([stem,mid+edge,keel,tip,mid-edge],
                    [(0,2,1),(1,2,3),(0,4,2),(2,4,3)],
                    ["#547F6B","#79996D","#3E705E"][(i+j)%3])


def speed_gate(s,m):
    for side in [-1,1]:
        x = side*.84
        s.box(x,.065,0,.31,.13,1.34,INK)
        s.box(x,.56,0,.30,.94,1.40,STEEL,.085)
        s.box(x,1.04,0,.32,.11,1.44,INK,.05)
        # Reader windows, contactless-card symbol and orientation chevrons.
        for end in [-1,1]:
            z = end*.53
            s.box(x,1.099,z,.195,.014,.23,"#29444B")
            s.box(x,1.111,z-.018,.099,.009,.075,PAPER)
            s.box(x,1.118,z-.003,.075,.006,.012,STEEL)
            s.stroke([(x-.05,1.104,end*.34),(x,1.104,end*.27),
                      (x+.05,1.104,end*.34)],.012,ACCENT)
        hinge = side*.68
        s.rod((hinge,.19,0),(hinge,.99,0),.048,INK)
        wing = Solids()
        # Beveled free corners define the glass even against a light floor.
        outline = [(hinge,.29),(side*.13,.29),(side*.035,.39),
                   (side*.035,.84),(side*.12,.93),(hinge,.93)]
        wing.loft([[(xx,hh,z) for xx,hh in outline] for z in [-.021,.021]],GLASS)
        wing.box(side*.345,.76,0,.57,.035,.045,ACCENT)
        wing.box(hinge,.62,0,.077,.73,.077,STEEL)
        obj = wing.finish("WingLeft" if side < 0 else "WingRight","#67C7B0",(hinge,0,0))
        for frame,angle in [(1,0),(13,side*math.radians(84))]:
            obj.rotation_euler.z = angle
            obj.keyframe_insert(data_path='rotation_euler',frame=frame)
    bpy.context.scene.frame_end = 13
    bpy.context.scene.frame_set(1)


def coat_rack(s,m):
    s.lathe(0,0,[(0,.33),(.045,.37),(.09,.33),(.135,.12)],INK)
    s.lathe(0,0,[(.10,.076),(1.93,.057),(1.97,.036)],ACCENT,12)
    for i in range(5):
        a = TAU*i/5+.15
        x,z = math.cos(a),math.sin(a)
        h = 1.45+(i%2)*.18
        s.stroke([(0,h,0),(.32*x,h+.15,.32*z),(.39*x,h+.33,.39*z)],.044,ACCENT)
        s.rod((.39*x,h+.30,.39*z),(.39*x,h+.37,.39*z),.062,OAK)
    # Navy visitor scarf folded over a front hook.
    s.box(.10,1.30,.32,.18,.62,.08,BLUE,.032,lean=-.055)
    s.box(.14,1.38,.23,.18,.48,.08,BLUE)
    s.box(.10,1.035,.35,.18,.045,.09,PAPER)


def clock(s,m):
    h = .47
    s.dot(0,h,-.064,.47,INK,.11,48)
    s.dot(0,h,.041,.449,ACCENT,.024,48)
    s.dot(0,h,.058,.412,PAPER,.011,48)
    for i in range(12):
        a = TAU*i/12
        s.stroke([(math.sin(a)*r,h+math.cos(a)*r,.071) for r in [.324 if i%3==0 else .349,.385]],.014,INK)
    s.stroke([(0,h,.073),(-.14,h+.15,.073)],.022,INK)
    s.stroke([(0,h,.074),(.22,h+.163,.074)],.015,INK)
    m.stroke([(0,h-.053,.077),(0,h+.313,.077)],.008,ACCENT)
    m.dot(0,h,.071,.036,ACCENT,.009)
    return ((0,h,.077),"rotation_euler",[(1,0),(361,math.pi/2),(721,math.pi),(1081,1.5*math.pi),(1441,TAU)],"Seconds")


def palm(s,m):
    s.lathe(0,0,[(0,.26),(.05,.29),(.52,.365),(.59,.37),(.61,.347)],OAK)
    s.lathe(0,0,[(.585,.34),(.613,.332)],INK)
    s.lathe(0,0,[(.60,.084),(1.18,.066),(1.70,.043),(1.99,.028)],"#957C61",12)
    for h in [.78,1.02,1.26,1.49,1.71]:
        r = .088-(h-.78)*.047
        s.lathe(0,0,[(h,r),(h+.033,r*.94)],OAK,12)
    # Curved, split palm fronds, each with paired tapered pinnae.
    for j in range(11):
        angle = TAU*j/11+.16
        ux,uz = math.cos(angle), math.sin(angle)
        dx,dz = -uz,ux
        span = .70 if j%3 else .51
        H = 1.70 + (j%3)*.17
        def center(t):
            return Vector((ux*(.055+span*t),H+.25*math.sin(t*math.pi)-.16*t,uz*(.055+span*t)))
        c0 = center(0)
        s.rod((0,H-.18,0),c0,.025,ACCENT,.018,8)
        for k in range(5):
            s.rod(center(k/5),center((k+1)/5),.018,ACCENT,.009,8)
        for k in range(6):
            t = .04+k*.141
            mid = center(t)
            spread = .22*(1-t*.68)
            for side in [-1,1]:
                tip = mid+Vector((.13*ux+side*spread*dx,-.11-.10*t,.13*uz+side*spread*dz))
                ridge = mid.lerp(tip,.48)+Vector((0,.040,0))
                lateral = Vector((ux*.060,0,uz*.060))
                s.solid([mid,ridge+lateral,ridge,tip,ridge-lateral],[(0,2,1),(1,2,3),(0,4,2),(2,4,3)],ACCENT if j%3 else "#477966")


def lamp(s,m):
    s.lathe(0,0,[(0,.28),(.035,.32),(.085,.28),(.10,.10)],INK)
    s.lathe(0,0,[(.09,.038),(1.66,.034)],STEEL,12)
    s.lathe(0,0,[(1.47,.405),(1.50,.43),(1.89,.235),(1.92,.208)],ACCENT)
    s.lathe(0,0,[(1.47,.392),(1.479,.394)],PAPER)
    s.rod((.14,1.48,.12),(.14,1.31,.12),.009,INK, n=8)
    s.lathe(.14,.12,[(1.285,.025),(1.32,.027)],OAK,12)


def chair(s,m):
    for side in [-1,1]:
        for z in [-.37,.36]:
            s.rod((side*.47,0,z*1.08),(side*.40,.40,z*.87),.052,OAK,.061)
    s.box(0,.38,0,1.11,.19,.95,OAK,.08)
    s.box(0,.54,.09,.90,.235,.88,ACCENT,.12)
    s.box(0,.765,-.409,1.13,.64,.21,ACCENT,.10,lean=-.14)
    for side in [-1,1]:
        s.box(side*.535,.608,-.022,.17,.345,.976,ACCENT,.080,lean=-.065)
        s.box(side*.535,.795,-.055,.168,.060,.935,OAK,.075)
    s.box(0,.756,-.239,.73,.258,.123,"#AEC2AE",.084,lean=-.06)


def rack(s,m):
    s.box(0,.072,0,.92,.144,.84,INK)
    s.box(0,1.07,-.012,1.00,1.95,.886,STEEL)
    s.box(0,1.075,.418,.91,1.79,.083,INK)
    for i in range(7):
        h = .40+i*.208
        s.box(0,h,.454,.79,.163,.025,"#536974")
        for k in range(3):
            s.box(-.24+k*.098,h,.469,.052,.090,.011,INK)
        s.dot(.24,h,.467,.027,GOLD,.014)
        m.dot(.326,h,.465,.027,ACCENT,.019)
    s.box(0,1.843,.449,.71,.092,.037,INK)
    s.box(0,1.846,.467,.36,.038,.014,PAPER)
    return ((0,0,0),"location",[(1,0),(39,0),(40,-.035),(45,-.035),(46,0),(83,0)],"Drive activity")


def vending(s,m):
    s.box(0,.065,0,1.19,.13,.81,INK)
    s.box(0,1.055,-.08,1.30,1.93,.72,ACCENT,.07)
    s.box(0,1.847,.32,1.30,.346,.245,ACCENT,.055)
    s.box(0,.367,.32,1.30,.55,.245,ACCENT,.055)
    s.box(-.605,1.154,.32,.09,1.13,.24,ACCENT)
    s.box(.456,1.154,.32,.383,1.13,.24,ACCENT)
    s.box(0,1.87,.443,1.17,.17,.029,PAPER)
    s.box(-.158,1.13,.29,.87,1.11,.068,INK)
    # Three shelves of visible canned beverages, with contrasting paper labels.
    for row in range(3):
        h = .655+row*.335
        s.box(-.158,h,.426,.795,.042,.058,STEEL)
        for i in range(4):
            x = -.45+.193*i
            col = [GOLD,PAPER,CORAL,BLUE][(i+row//2)%4]
            s.lathe(x,.362,[(h+.023,.052),(h+.045,.064),(h+.228,.064),(h+.249,.053)],col,12)
            s.lathe(x,.363,[(h+.113,.065),(h+.155,.065)],PAPER if col != PAPER else BLUE,12)
    s.box(.42,1.19,.437,.224,.42,.035,INK)
    s.box(.42,1.31,.45,.151,.093,.020,BLUE)
    for x in [.379,.458]:
        for h in [1.08,1.15]:
            s.dot(x,h,.448,.021,PAPER)
    s.box(-.11,.383,.443,.76,.25,.046,INK)
    s.box(-.11,.445,.458,.67,.074,.020,STEEL)
    # A short light in the display header blinks behind the opaque outer fascia.
    s.box(-.158,1.68,.418,.84,.065,.07,INK)
    m.box(-.158,1.68,.453,.68,.023,.015,GOLD)
    return ((0,0,0),"location",[(1,0),(103,0),(104,-.037),(110,-.037),(111,0),(145,0)],"Display light")


def umbrellas(s,m):
    s.box(0,.05,0,.92,.10,.65,INK)
    for x in [-.40,.40]:
        for z in [-.25,.25]:
            s.box(x,.306,z,.047,.46,.047,STEEL)
        s.box(x,.528,0,.065,.076,.56,ACCENT)
    for z in [-.253,.253]:
        s.box(0,.527,z,.86,.077,.062,ACCENT)
    for i,(x,z,c) in enumerate([(-.27,-.11,BLUE),(-.03,.08,CORAL),(.24,-.02,ACCENT)]):
        top = .81+.071*(i%2)
        s.rod((x-.05,.084,z),(x,top-.13,z),.021,c,.111,8)
        s.rod((x,top-.13,z),(x+.012,top,z),.111,c,.029,8)
        s.rod((x-.018,top-.27,z),(x-.015,top-.235,z),.092,INK,.096,8)
        # Hook handle follows a half-arc in front elevation.
        ox,hh = x+.065,top+.105
        hook = [(x+.012,top,z),(ox-.053,hh,z)]
        hook += [(ox-.053*math.cos(math.pi*k/8),hh+.053*math.sin(math.pi*k/8),z) for k in range(1,9)]
        hook.append((ox+.053,hh-.028,z))
        s.stroke(hook,.020,INK)


def bins(s,m):
    for i,col in enumerate([ACCENT,BLUE,GOLD]):
        x = (i-1)*.61
        s.box(x,.065,0,.48,.13,.52,INK)
        s.box(x,.43,0,.55,.70,.61,PAPER,.065)
        s.box(x,.805,0,.58,.13,.68,col,.065)
        s.box(x,.864,0,.323,.034,.289,INK,.064)
        s.box(x,.51,.306,.31,.222,.019,col)
        # Paper sheet, can, and bottle symbols on each stream.
        if i == 0:
            s.box(x,.51,.321,.108,.143,.012,PAPER)
            s.box(x,.525,.329,.068,.016,.008,col)
        elif i == 1:
            s.box(x,.51,.321,.10,.137,.012,PAPER)
            s.box(x,.55,.329,.09,.014,.008,col)
        else:
            s.box(x,.49,.321,.074,.099,.012,PAPER)
            s.box(x,.555,.321,.040,.046,.012,PAPER)


MODELS = {
    "binderBookcase": (bookcase,"#69978C","Binder bookcase"),
    "chartBoard": (board,"#57948C","Yield chart board"),
    "waterPurifier": (purifier,"#73A4B2","Water purifier"),
    "officeCopier": (copier,"#608495","Office copier"),
    "staffLockers": (lockers,"#7497A1","Staff lockers"),
    "fileCabinet": (cabinet,"#859B8A","Filing cabinet"),
    "pinPartition": (partition,"#BE9474","Pinboard partition"),
    "deskScreen": (desk_screen,"#78A596","Low desk screen"),
    "glassPartition": (glass_screen,"#7A9A9D","Glazed screen"),
    "acousticPartition": (acoustic_screen,"#BD8573","Acoustic screen"),
    "planterPartition": (planter_screen,"#78978B","Planter screen"),
    "speedGate": (speed_gate,"#67C7B0","Speed gate"),
    "coatRack": (coat_rack,"#BD916D","Coat rack"),
    "wallClock": (clock,"#CB856D","Wall clock"),
    "tallPalm": (palm,"#66957B","Tall palm"),
    "floorLamp": (lamp,"#DBB77F","Reading lamp"),
    "loungeChair": (chair,"#739997","Lounge chair"),
    "serverRack": (rack,"#85C7B6","Server rack"),
    "vendingMachine": (vending,"#659599","Vending machine"),
    "umbrellaStand": (umbrellas,"#698B9A","Umbrella stand"),
    "recycleBins": (bins,"#64958C","Recycling station"),
}


def build_models(out):
    out.mkdir(parents=True,exist_ok=True)
    for name,(builder,accent,_) in MODELS.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        fixed, moving = Solids(), Solids()
        motion = builder(fixed,moving)
        points = fixed.verts + moving.verts
        base = Vector(((min(p.x for p in points)+max(p.x for p in points))/2,
                       (min(p.y for p in points)+max(p.y for p in points))/2,
                       min(p.z for p in points)))
        for part in (fixed, moving):
            part.verts = [p-base for p in part.verts]
        fixed.finish(name,accent)
        if motion:
            pivot, channel, keys, clip = motion
            origin = world(pivot)-base
            pivot = (origin.x,origin.z,-origin.y)
            obj = moving.finish(clip,accent,pivot)
            # The clock rotates about its face normal. Indicators change their
            # visibility by moving a few millimetres behind the front panel.
            for frame,value in keys:
                if channel == 'rotation_euler':
                    obj.rotation_euler.y = value
                else:
                    obj.location.y = world(pivot).y-value
                obj.keyframe_insert(data_path=channel,frame=frame)
            action = obj.animation_data.action
            action.name = clip
            for fc in action.fcurves:
                for key in fc.keyframe_points:
                    key.interpolation = 'LINEAR'
            bpy.context.scene.frame_end = keys[-1][0]
            bpy.context.scene.frame_set(1)
        bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',
                                 export_nla_strips_merged_animation_name='Open' if name == 'speedGate' else 'Animation',
                                 export_animation_mode='ACTIVE_ACTIONS',export_force_sampling=False,
                                 export_texcoords=False,export_cameras=False,export_lights=False)


def contact_sheet(out, path):
    # Camera-facing grid gives each item the same scale and its own baseline.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    camera_data = bpy.data.cameras.new("Orthographic")
    camera = bpy.data.objects.new("Sheet camera",camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    facing = Vector((.44,-1,.38)).normalized()
    camera.rotation_euler = (-facing).to_track_quat('-Z','Y').to_euler()
    orientation = camera.rotation_euler.to_matrix()
    right, up = orientation @ Vector((1,0,0)), orientation @ Vector((0,1,0))
    camera.location = facing*18
    camera_data.type = 'ORTHO'
    rows = math.ceil(len(MODELS)/4)
    camera_data.ortho_scale = max(13.4, rows*3.3)
    text_mat = material(INK,"#000000")
    def caption(label,position):
        font = bpy.data.curves.new(label,'FONT')
        font.body, font.align_x, font.size = label, 'CENTER', .223
        obj = bpy.data.objects.new(label,font)
        scene.collection.objects.link(obj)
        obj.location = position
        obj.rotation_euler = camera.rotation_euler
        obj.data.materials.append(text_mat)
    for i,(name,(_,_,label)) in enumerate(MODELS.items()):
        bpy.ops.import_scene.gltf(filepath=str(out/(name+'.glb')))
        root_nodes = [o for o in bpy.context.selected_objects if o.parent is None]
        offset = right*((i%4-1.5)*3.25)+up*(((rows-1)/2-i//4)*2.90-.90)
        for obj in root_nodes:
            # Keep animation tracks in exported assets, freeze their rest pose for this sheet.
            if obj.animation_data:
                obj.animation_data_clear()
            obj.location += offset
        caption(label,offset-up*.40+facing*.92)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    if scene.world is None:
        scene.world = bpy.data.worlds.new("Paper")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get("Background").inputs[0].default_value = (.76,.80,.79,1)
    light = bpy.data.lights.new("Upper left", 'SUN')
    light.energy, light.angle = 1.5, math.radians(24)
    sun = bpy.data.objects.new("Upper left",light)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Vector((.6,.5,-1)).to_track_quat('-Z','Y').to_euler()
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x,scene.render.resolution_y = 1550,1400
    scene.render.resolution_percentage = 100
    path.parent.mkdir(parents=True,exist_ok=True)
    scene.render.filepath = str(path.resolve())
    bpy.ops.render.render(write_still=True)


args = sys.argv[sys.argv.index('--')+1:]
destination = Path(args[0])
build_models(destination)
if len(args)>1:
    contact_sheet(destination,Path(args[1]))
