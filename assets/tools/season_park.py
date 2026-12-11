"""Render three original street-tree silhouettes to one transparent strip per season."""
import math
import random
import bpy
import bmesh
from mathutils import Vector

SEASONS = ("spring", "summer", "autumn", "winter")


def render_park(out, season):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh = bmesh.new()
    bmesh.ops.create_icosphere(mesh, subdivisions=1, radius=1)
    mesh.verts.index_update()
    unit = [v.co.copy() for v in mesh.verts]
    triangles = [tuple(v.index for v in f.verts) for f in mesh.faces]
    mesh.free()
    vertices, faces, colors = [], [], []

    def surface(points, polygons, color):
        start = len(vertices)
        vertices.extend(points)
        faces.extend(tuple(start+i for i in poly) for poly in polygons)
        colors.extend([color]*len(polygons))

    def cluster(center, radii, color, angle=0):
        c, s = math.cos(angle), math.sin(angle)
        rx, ry, rz = radii
        surface([center+Vector((rx*(c*v.x-s*v.y), ry*(s*v.x+c*v.y), rz*v.z)) for v in unit],
                triangles, color)

    def branch(a, b, r, tip, color):
        rotation = (b-a).to_track_quat('Z', 'Y')
        rings = [p + rotation @ Vector((width*math.cos(i*math.tau/6), width*math.sin(i*math.tau/6), 0))
                 for p,width in ((a,r),(b,tip)) for i in range(6)]
        surface(rings, [(i,(i+1)%6,(i+1)%6+6,i+6) for i in range(6)], color)

    bark = "645249" if season != "winter" else "635C5C"
    for tree in range(3):
        form = random.Random(193+tree)
        paint = random.Random(387+tree)
        x = (tree-1)*4
        origin = Vector((x,0,.035))
        crown = []
        forking = (1.18, .90, 1.02)[tree]
        spread = (1.00, .78, 1.14)[tree]
        trunk = origin+Vector((form.uniform(-.11,.11),0,forking))
        branch(origin,trunk,.073,.044,bark)
        for k in range(11):
            a = k*2.4+form.uniform(-.3,.3)
            h = k/11
            root = trunk+Vector((.08*h,0,.94*h))
            direction = Vector((math.cos(a),math.sin(a),0))
            elbow = root+direction*spread*form.uniform(.29,.57)*(1-.5*h)+Vector((0,0,.31))
            branch(trunk,root+Vector((0,0,.06)),.046,.029,bark)
            branch(root,elbow,.037,.023,bark)
            for j in range(3):
                t = a+(j-1)*.70
                tip = elbow+Vector((spread*.42*math.cos(t),spread*.42*math.sin(t),form.uniform(.40,.83)))
                branch(elbow,tip,.023,.009,bark)
                if season == "winter":
                    shift=Vector((0,0,.02))
                    branch(elbow+shift,elbow.lerp(tip,.76)+shift,.015,.006,"E1E7E1")
                for fork in (-1,1):
                    t2 = t+fork*.78
                    end = tip+Vector((spread*.27*math.cos(t2),spread*.27*math.sin(t2),form.uniform(.18,.45)))
                    branch(tip,end,.010,.0035,bark)
                    crown.append(end)
                    if season == "winter" and (j+k+fork)%4 == 0:
                        cluster(tip.lerp(end,.66),(.028,.028,.031),"FFD06A")
        if season == "winter":
            cluster(origin+Vector((0,0,.012)),(.32,.19,.06),"DAE5E9")
            continue
        autumn = (("BA4B37","C76043","D37641"),("C6893D","DCA74F","DB9642"),
                  ("A83F32","B95533","CF7044"))[tree]
        leaves = {"spring":("C39DA8","DEA8B8","EBC4CC","EED8D5"),
                  "summer":("42765C","508867","63935D","749A64"),"autumn":autumn}[season]
        for tip in crown:
            for _ in range(5):
                center = tip+Vector(tuple(paint.uniform(-.19,.19) for _ in range(3)))
                r = paint.uniform(.18,.32)*spread
                cluster(center,(r,.85*r,r*paint.uniform(.65,1.13)),paint.choice(leaves),paint.random()*math.tau)
            if season == "spring":
                for _ in range(5):
                    p = tip+Vector((paint.uniform(-.24,.24),-.18,paint.uniform(-.16,.25)))
                    cluster(p,(.045,.035,.044),paint.choice(("F3D8D6","EAC1CA")))

    data=bpy.data.meshes.new("Park planting")
    data.from_pydata(vertices,[],faces)
    trees=bpy.data.objects.new("Street trees",data)
    bpy.context.collection.objects.link(trees)
    for hex_color in dict.fromkeys(colors):
        mat=bpy.data.materials.new(hex_color)
        rgb=[int(hex_color[i:i+2],16)/255 for i in (0,2,4)]
        mat.diffuse_color=tuple(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in rgb)+(1,)
        data.materials.append(mat)
    indices={m.name:i for i,m in enumerate(data.materials)}
    for polygon,color in zip(data.polygons,colors):
        polygon.material_index=indices[color]

    scene=bpy.context.scene
    scene.render.engine="CYCLES"
    scene.cycles.samples=6
    scene.world=bpy.data.worlds.new("Soft sky")
    scene.world.color=(.73,.73,.73)
    bpy.ops.object.light_add(type="AREA",location=(-3,-5,8))
    lamp=bpy.context.object
    lamp.rotation_euler=(-lamp.location).to_track_quat('-Z','Y').to_euler()
    lamp.data.energy=560
    lamp.data.shape="DISK"
    lamp.data.size=5
    bpy.ops.object.camera_add(location=(0,-14,2))
    camera=bpy.context.object
    camera.rotation_euler=(math.pi/2,0,0)
    camera.data.type="ORTHO"
    camera.data.ortho_scale=12
    scene.camera=camera
    scene.view_settings.view_transform="Standard"
    scene.render.resolution_x=1152
    scene.render.resolution_y=384
    scene.render.resolution_percentage=100
    scene.render.film_transparent=True
    scene.render.image_settings.file_format="WEBP"
    scene.render.image_settings.color_mode="RGBA"
    scene.render.image_settings.quality=94
    scene.render.filepath=str(out/(season+"-park.webp"))
    bpy.ops.render.render(write_still=True)
