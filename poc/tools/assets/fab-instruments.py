"""Author the seven data-fab GLBs. Scene coordinates here are X, height, front (+Z)."""
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector


INK = '#263e50'
STEEL = '#60808c'
FOG = '#acc1c8'
IVORY = '#e8f0eb'
DARK = '#163c46'
MINT = '#71edc6'
SKY = '#7fc9f1'
AMBER = '#ffbe72'
CORAL = '#e77f63'
INDIGO = '#857cbe'
PI = math.pi


def blender(p):
    return Vector((p[0], -p[2], p[1]))


def linear(value):
    srgb = int(value, 16) / 255
    return srgb / 12.92 if srgb <= .04045 else ((srgb + .055) / 1.055) ** 2.4


class Surface:
    """A colored set of solids exported together as one draw call."""
    def __init__(self):
        self.vertices, self.faces, self.colors = [], [], []

    def solid(self, vertices, faces, color):
        offset = len(self.vertices)
        self.vertices.extend(blender(p) for p in vertices)
        self.faces.extend([offset + i for i in face] for face in faces)
        self.colors.extend([color] * len(faces))

    def rings(self, rings, color):
        n = len(rings[0])
        faces = [list(reversed(range(n)))]
        for ri in range(len(rings) - 1):
            for i in range(n):
                j = (i + 1) % n
                a = ri * n
                faces.append((a + i, a + j, a + n + j, a + n + i))
        faces.append([n * (len(rings) - 1) + i for i in range(n)])
        self.solid([point for ring in rings for point in ring], faces, color)

    def box(self, x, h, z, w, height, d, color, bevel=.055):
        # Octagonal stock with upper and lower chamfers.
        r = min(bevel, w * .15, height * .24, d * .15)
        rings = []
        for lift, inset in [(-height / 2, r * .6), (-height / 2 + r, 0),
                            (height / 2 - r, 0), (height / 2, r * .6)]:
            a, b = w / 2 - inset, d / 2 - inset
            rim = [(a-r,b), (a,b-r), (a,-b+r), (a-r,-b),
                   (-a+r,-b), (-a,-b+r), (-a,b-r), (-a+r,b)]
            rings.append([(x + px, h + lift, z + pz) for px, pz in rim])
        self.rings(rings, color)

    def tube(self, a, b, radius, color, end=None, n=20):
        a, b = Vector(a), Vector(b)
        axis = (b-a).normalized()
        u = axis.cross(Vector((1, 0, 0)) if abs(axis.x) < .9 else Vector((0, 1, 0))).normalized()
        v = axis.cross(u)
        rings = [[center + r * (u * math.cos(i*2*PI/n) + v * math.sin(i*2*PI/n))
                  for i in range(n)] for center, r in [(a, radius), (b, radius if end is None else end)]]
        self.rings(rings, color)

    def puck(self, x, h, z, r, height, color, end=None):
        self.tube((x,h-height/2,z), (x,h+height/2,z), r, color, end, n=32)

    def mesh(self, name, pivot=(0,0,0)):
        origin = blender(pivot)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([p-origin for p in self.vertices], [], self.faces)
        mesh.update()
        layer = mesh.color_attributes.new(name="Tint", type='BYTE_COLOR', domain='CORNER')
        palette = {c: (*[linear(c[i:i+2]) for i in (1,3,5)], 1) for c in set(self.colors)}
        for face, color in zip(mesh.polygons, self.colors):
            for i in face.loop_indices:
                layer.data[i].color = palette[color]
        mesh.materials.append(coating)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = origin
        return obj


def base(s, x, z, w, d, h=.94, accent=STEEL):
    s.box(x,.12,z,w-.16,.24,d-.16,INK)
    s.box(x,h/2+.18,z,w,h-.16,d,IVORY,.12)
    s.box(x,h-.04,z,w+.04,.14,d+.035,accent)
    s.box(x,h+.07,z,w+.08,.11,d+.07,FOG)
    for side in [-1,1]:
        for i in range(3):
            s.box(x + side*w*.31,.38+i*.10,z+d/2,.49,.042,.034,STEEL,.014)


def screen(s,x,h,z,w,d):
    s.box(x,h,z,w+.13,d+.12,.16,INK,.09)
    s.box(x,h,z+.088,w,d,.035,DARK)
    return z+.113


def graph(s,x,h,z,w,height,color,points):
    line = [(x+w*(px-.5),h+height*(py-.5),z) for px,py in points]
    for a,b in zip(line,line[1:]):
        s.tube(a,b,.027,color,n=8)


def loop(obj, keys, rotate=False):
    channel = "rotation_euler" if rotate else "location"
    base_loc = obj.location.copy()
    for frame, offset in keys:
        if rotate:
            obj.rotation_euler.z = offset
        else:
            obj.location = base_loc + blender(offset)
        obj.keyframe_insert(data_path=channel, frame=frame)
    obj.animation_data.action.name = "Sampling cycle"


def survey_column(s, moving):
    base(s,0,0,3.85,2.1,accent='#559b97')
    x = -.8
    s.puck(x,1.17,-.34,.83,.32,STEEL)
    s.puck(x,1.44,-.34,.73,.24,IVORY,.53)
    s.puck(x,2.03,-.34,.55,1.0,IVORY)
    # SEM lens, focusing coils and fluorescent focus ring.
    for h in [1.70,2.17,2.40]:
        s.puck(x,h,-.34,.59,.115,INK)
    s.puck(x,2.72,-.34,.51,.58,IVORY,.41)
    s.puck(x,3.10,-.34,.48,.19,'#559b97')
    s.puck(x,3.29,-.34,.30,.21,FOG,.19)
    s.box(x,1.85,.08,.65,.51,.56,INK)
    s.tube((x,1.77,.30),(x,1.54,.59),.18,FOG,.12)
    s.puck(x,1.14,.64,.44,.11,INK)
    s.puck(x,1.22,.64,.34,.045,SKY)
    s.box(1.05,1.38,-.25,.13,.71,.17,STEEL)
    front = screen(s,1.07,1.99,-.25,1.29,1.01)
    for i, val in enumerate([.17,.35,.57,.73,.54,.30,.16]):
        s.box(.55+i*.17,1.60+val/2,front,.115,val,.029,SKY if i<3 else MINT,.015)
    moving.box(1.07,1.99,front+.04,.036,.84,.025,AMBER,.01)
    return ((0,0,0), [(1,(-.51,0,0)),(49,(.51,0,0)),(97,(-.51,0,0))], False)


def correlation(s, moving):
    base(s,0,0,4.1,2.2,.89,INDIGO)
    for side in [-1,1]:
        x = side*1.04
        s.box(x,1.45,-.70,.16,.99,.16,STEEL)
        front = screen(s,x,2.22,-.71,1.55,.85)
        for i in range(12):
            px = x-.58+(i%6)*.217+(i//6)*.045
            py = 1.98+(i%6)*.087+math.sin(i*2.4)*.09
            s.tube((px,py,front),(px,py,front+.02),.046,MINT if side<0 else AMBER,n=10)
        s.puck(side*1.50,1.14,.43,.29,.22,STEEL)
        elbow=(side*1.28,1.84,.30)
        s.tube((side*1.50,1.26,.43),elbow,.115,INDIGO)
        s.tube(elbow,(side*.54,1.64,.46),.097,IVORY)
        s.tube((side*.54,1.64,.46),(side*.21,1.28,.49),.067,INK,.018)
    s.tube((-.62,2.72,-.74),(.62,2.72,-.74),.07,INDIGO)
    s.puck(0,1.05,.47,.57,.16,INK)
    moving.puck(0,1.16,.47,.43,.045,SKY)
    moving.box(.20,1.194,.47,.14,.022,.13,AMBER)
    return ((0,1.16,.47),[(1,0),(49,PI),(97,2*PI)],True)


def timeseries(s,moving):
    base(s,0,0,2.95,1.84,.67,STEEL)
    for i in range(2):
        h=1.26+i*1.06
        s.box(0,h,-.16,2.81,1.04,1.43,IVORY,.12)
        front=screen(s,-.29,h,.55,1.83,.70)
        for j in range(1,5):
            s.box(-1.21+j*.36,h,front,.019,.64,.017,STEEL)
        for j in [-.19,0,.19]:
            s.box(-.29,h+j,front,1.76,.013,.017,STEEL)
        for j in range(3):
            s.tube((1.01,h+.26-j*.255,.55),(1.01,h+.26-j*.255,.73),.093,INK)
            s.tube((1.01,h+.26-j*.255,.73),(1.01,h+.26-j*.255,.76),.058,AMBER if j==0 else FOG)
        wave=[(j/26,.5+.34*math.sin(j*(.65 if i==0 else .31))*(.7+.3*math.cos(j*.60))) for j in range(27)]
        graph(moving,-.29,h,front+.028,1.39,.76,MINT if i==0 else AMBER,wave)
    for side in [-1,1]:
        xx=side*1.13
        for dz in [-.52,.35]:
            s.tube((xx,2.84,dz),(xx,3.05,dz),.077,STEEL)
        s.tube((xx,3.05,-.52),(xx,3.05,.35),.077,STEEL)
    return ((0,0,0),[(1,(-.14,0,0)),(49,(.14,0,0)),(97,(-.14,0,0))],False)


def anomaly(s,moving):
    base(s,0,0,3.50,2.47,.75,'#51a7a6')
    for side in [-1,1]:
        s.box(side*1.31,1.53,-.19,.62,1.58,1.76,IVORY,.16)
        s.box(side*1.31,1.57,.71,.41,.70,.035,STEEL)
    s.box(0,2.38,-.19,3.22,.55,1.82,IVORY,.19)
    s.box(0,2.40,.73,1.20,.14,.038,'#51a7a6')
    s.box(0,1.49,-.95,2.26,1.53,.1,DARK)
    s.puck(0,2.03,-.16,.54,.24,STEEL,.69)
    s.puck(0,1.89,-.16,.33,.10,SKY)
    s.box(0,.94,.24,1.47,.16,1.73,INK)
    s.puck(0,1.08,.28,.60,.05,INDIGO)
    for side in [-1,1]:
        s.box(side*.62,1.14,.26,.058,.055,1.50,FOG)
    moving.box(0,1.27,.26,1.66,.095,.088,MINT)
    for side in [-1,1]:
        moving.box(side*.85,1.22,.26,.13,.24,.20,INK)
    return ((0,0,0),[(1,(0,0,-.61)),(49,(0,0,.60)),(97,(0,0,-.61))],False)


def validation(s,moving):
    base(s,0,0,4.10,2.00,1.03,AMBER)
    s.box(0,1.18,-.17,3.87,.19,1.49,STEEL)
    s.box(0,1.83,-.46,3.71,1.21,1.00,IVORY,.14)
    s.box(0,1.85,.072,3.45,.97,.069,DARK)
    s.box(0,2.48,-.40,3.85,.19,1.33,FOG,.09)
    for side,color in [(-1,AMBER),(1,MINT)]:
        x=side*.92
        s.box(x,2.22,.116,.77,.059,.029,color,.015)
        # Rubber sleeves emerging from twin glove ports and paired tablet cartridges.
        s.tube((x,1.82,.11),(x,1.82,.19),.33,FOG)
        s.tube((x,1.82,.19),(x,1.82,.24),.263,INK)
        s.tube((x,1.81,.24),(x-side*.14,1.65,.54),.19,STEEL,.13)
        s.tube((x-side*.14,1.65,.54),(x-side*.24,1.64,.65),.14,FOG,.09)
        s.box(x,1.18,.80,.75,.085,.34,INK)
        s.box(x,1.234,.80,.63,.030,.25,color)
    moving.box(0,2.23,.122,.32,.084,.03,MINT)
    return ((0,0,0),[(1,(-.54,0,0)),(49,(.54,0,0)),(97,(-.54,0,0))],False)


def sampler(s,moving):
    base(s,0,0,3.94,2.24,.85,'#dc9365')
    arm=(-.03,1.23,-.22)
    s.puck(arm[0],1.05,arm[2],.47,.27,STEEL)
    moving.puck(arm[0],1.28,arm[2],.34,.26,INK)
    elbow=(-.42,2.25,-.22)
    wrist=(.56,2.63,-.19)
    for a,b,r in [((-.03,1.37,-.22),elbow,.20),(elbow,wrist,.16),(wrist,(1.12,2.07,-.18),.105)]:
        moving.tube(a,b,r,AMBER,r*.82)
        x,h,z=b
        moving.tube((x,h,z-.16),(x,h,z+.15),r*1.14,INK)
        moving.tube((x,h,z+.15),(x,h,z+.18),r*.69,IVORY)
    moving.tube((1.12,2.11,-.18),(1.12,1.89,-.18),.065,STEEL)
    moving.puck(1.12,1.85,-.18,.26,.07,SKY)
    for side,col in [(-1,INDIGO),(1,SKY)]:
        x=side*1.23
        s.box(x,1.04,.11,.83,.16,1.23,INK)
        for j in range(4):
            s.puck(x,1.16+j*.085,.03,.355,.052,col)
    return (arm,[(1,-.30),(22,.07),(49,PI*.86),(69,PI*.89),(97,-.30)],True)


def visualization(s,moving):
    for x in [-1.41,1.41]:
        s.box(x,.11,.08,.69,.20,1.13,STEEL)
        s.box(x,.77,-.08,.17,1.39,.27,FOG)
    s.box(0,1.98,-.11,4.28,2.14,.34,IVORY,.14)
    front=screen(s,0,2.00,.065,3.97,1.81)
    # Distinct dashboard tiles with an overview trend, distribution and a heat map.
    s.box(-.76,2.03,front,2.13,1.49,.02,'#255362')
    s.box(-1.21,2.62,front+.017,.79,.06,.018,FOG)
    graph(s,-.76,1.98,front+.03,1.79,.82,MINT,[(0,.23),(.15,.48),(.25,.37),(.35,.49),
          (.5,.41),(.65,.85),(.74,.66),(.87,.91),(1,.81)])
    for i,val in enumerate([.21,.28,.47,.54,.32,.24]):
        s.box(.60+i*.18,2.09+val/2,front+.017,.135,val,.03,SKY if i<3 else MINT)
    for i in range(5):
        for j in range(2):
            s.box(.64+i*.227,1.43+j*.204,front+.017,.171,.147,.025,[STEEL,INDIGO,CORAL,AMBER,SKY][(i+3*j)%5])
    moving.box(-.76,1.98,front+.06,.039,1.08,.02,AMBER)
    return ((0,0,0),[(1,(-.81,0,0)),(49,(.81,0,0)),(97,(-.81,0,0))],False)


output = Path(sys.argv[sys.argv.index('--')+1])
output.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
coating = bpy.data.materials.new("Powder-coated alloy")
coating.use_nodes = True
shader = coating.node_tree.nodes.get("Principled BSDF")
shader.inputs["Roughness"].default_value = .58
tint = coating.node_tree.nodes.new("ShaderNodeVertexColor")
tint.layer_name = "Tint"
coating.node_tree.links.new(tint.outputs["Color"], shader.inputs["Base Color"])
bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1,97
for name, build in {
    "histogram":survey_column, "correlation":correlation, "timeseries":timeseries,
    "anomaly":anomaly, "validation":validation, "sampler":sampler, "visualization":visualization
}.items():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    s, moving = Surface(), Surface()
    pivot, keys, rotating = build(s, moving)
    s.mesh("Enclosure")
    obj = moving.mesh("Carriage", pivot)
    loop(obj, keys, rotating)
    bpy.context.scene.frame_set(1)
    bpy.ops.export_scene.gltf(filepath=str(output/(name+'.glb')),export_format='GLB',
        export_animation_mode='ACTIVE_ACTIONS',
        export_texcoords=False,export_cameras=False,export_lights=False)
