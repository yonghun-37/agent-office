"""Small unrigged props. +Z up, -Y toward the viewer; origins are grip / support points."""
from math import cos, pi, sin
from pathlib import Path
import sys
import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from forms import linear

COLORS = {
    "Porcelain": "E9E3D2", "Tea": "76543E", "Glaze": "709D94", "Graphite": "354754",
    "Glass": "587684", "Display": "BAD9CB", "Paper": "ECE9DC", "Clip": "9EAEB0",
    "Leather": "847362", "Shell": "779EA1", "Door": "476979", "ID": "E9BF74",
}


def material(name):
    mat = bpy.data.materials.get(name)
    if not mat:
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = linear(COLORS[name])
        mat.roughness = 0.66
    return mat


def box(name, loc, dims, color, bevel=.008):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = bpy.context.object
    obj.name = name
    for v in obj.data.vertices:
        for i in range(3):
            v.co[i] *= dims[i]
    obj.data.materials.append(material(color))
    if bevel:
        mod = obj.modifiers.new("Moulded corners", "BEVEL")
        mod.width = bevel
        mod.segments = 1 if min(dims) < .013 else 3
        mod = obj.modifiers.new("Panel normals", "WEIGHTED_NORMAL")
    return obj


def lathe(name, center, rows, color):
    vertices = []
    segments = 48
    for radius, height in rows:
        for i in range(segments):
            phi = 2*pi*i/segments
            vertices.append((center[0]+radius*cos(phi), center[1]+radius*sin(phi), height))
    faces = [(j*segments+i, j*segments+(i+1)%segments, (j+1)*segments+(i+1)%segments, (j+1)*segments+i)
             for j in range(len(rows)-1) for i in range(segments)]
    faces.extend([tuple(reversed(range(segments))), tuple(range(len(vertices)-segments,len(vertices)))])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.materials.append(material(color))
    for face in list(mesh.polygons)[:-2]:
        face.use_smooth = True
    bpy.context.collection.objects.link(bpy.data.objects.new(name, mesh))


def tube(name, points, radius, color):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth, curve.bevel_resolution = radius, 3
    curve.resolution_u = 8
    spl = curve.splines.new("BEZIER")
    spl.bezier_points.add(len(points)-1)
    for p, xyz in zip(spl.bezier_points, points):
        p.co = xyz
        p.handle_left_type = p.handle_right_type = "AUTO"
    curve.use_fill_caps = True
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(material(color))
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj.select_set(False)


def cup():
    # Hand wraps around handle at origin; vessel lies inward from the right hand.
    center = (.105, 0)
    lathe("Stoneware", center, [(.046,-.077),(.058,-.073),(.067,-.06),(.076,.063),(.074,.071),(.067,.072),(.064,.064),(.058,-.05)], "Porcelain")
    lathe("Coffee", center, [(.065,.053),(.066,.055)], "Tea")
    lathe("Glazed foot", center, [(.057,-.073),(.062,-.066)], "Glaze")
    tube("Handle", [(.047,0,.043),(.001,0,.046),(-.016,0,.009),(-.005,0,-.032),(.052,0,-.034)], .012, "Porcelain")


def tablet():
    box("Tablet case",(0,0,.135),(.235,.024,.33),"Graphite",.015)
    box("Touch glass",(0,-.014,.138),(.211,.008,.288),"Glass",.004)
    for i, width in enumerate([.126,.158,.112]):
        box("Readout",(width/2-.083,-.020,.235-.026*i),(width,.003,.007),"Display",.001)
    for i,h in enumerate([.036,.060,.048,.079,.090]):
        box("Control chart",(-.070+.034*i,-.020,.045+h/2),(.019,.003,h),"Display",.001)


def clipboard():
    box("Board",(0,0,.127),(.249,.024,.355),"Leather",.015)
    box("Checklist",(0,-.014,.125),(.222,.006,.313),"Paper",.004)
    for i in range(5):
        z=.205-.044*i
        box("Checkbox",(-.076,-.020,z),(.013,.003,.013),"Glaze",.001)
        box("Ruled line",(.02,-.020,z),(.132,.003,.004),"Clip",.001)
    box("Spring clip",(0,-.023,.278),(.093,.020,.036),"Clip",.007)


def foup():
    # Centre of mass is the origin; solve its placement between both palms.
    box("Carrier",(0,0,0),(.39,.29,.294),"Shell",.037)
    box("Sealed wafer door",(0,-.145,0),(.334,.038,.241),"Door",.016)
    box("Door insert",(0,-.165,.004),(.287,.009,.19),"Glass",.011)
    for s in [-1,1]:
        for j in range(4):
            box("Reinforcement",(s*.188,.002,-.085+.049*j),(.030,.219,.016),"Door",.007)
        box("Latch",(s*.149,-.169,-.072),(.024,.015,.052),"ID",.006)
    box("Overhead coupling",(0,0,.154),(.104,.078,.023),"Graphite",.005)
    box("Flange",(0,0,.174),(.158,.116,.019),"Door",.006)
    box("Lot tag",(-.070,-.172,.060),(.092,.007,.025),"Porcelain",.003)


def laptop():
    box("Deck",(0,0,.015),(.447,.292,.03),"Graphite",.012)
    for r in range(4):
        for i in range(11):
            box("Key",((i-5)*.032,.069-r*.024,.034),(.026,.018,.006),"Clip",.002)
    box("Trackpad",(0,-.081,.032),(.121,.066,.004),"Glass",.005)
    screen = box("Lid",(0,.162,.164),(.445,.021,.284),"Graphite",.012)
    screen.rotation_euler.x = -.18
    glass = box("Panel",(0,.150,.163),(.413,.008,.25),"Glass",.005)
    glass.rotation_euler.x = -.18


PROPS = {"coffee-cup":cup, "tablet":tablet, "clipboard":clipboard, "foup":foup, "laptop":laptop}

if __name__ == "__main__":
    dest = Path(sys.argv[sys.argv.index("--") + 1])
    dest.mkdir(parents=True, exist_ok=True)
    for name, make in PROPS.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        make()
        # Join evaluated parts and preserve material regions, rounded edges, and grip origin.
        objects = list(bpy.context.scene.objects)
        for obj in objects:
            bpy.context.view_layer.objects.active = obj
            for mod in list(obj.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.join()
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        bpy.context.object.name = name
        bpy.ops.export_scene.gltf(filepath=str(dest / (name + ".glb")), export_animations=False)
