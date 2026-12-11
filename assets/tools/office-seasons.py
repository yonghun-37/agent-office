"""Original metre-scale Blender models. +Z up, faces -Y (GLTF +Z)."""
import bpy
import math
import sys
from mathutils import Vector
from pathlib import Path

out = Path(sys.argv[sys.argv.index("--")+1])
out.mkdir(parents=True, exist_ok=True)
TAU = math.tau
cream, ink, teal, brass = "F0E6CF", "303E41", "4C8580", "CF995B"
bark, pine, sage, berry = "855E48", "467565", "8DA87E", "AE544C"


def finish(color):
    obj = bpy.context.object
    mat = bpy.data.materials.get(color) or bpy.data.materials.new(color)
    rgb = [int(color[i:i+2],16)/255 for i in (0,2,4)]
    mat.diffuse_color = tuple(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in rgb)+(1,)
    obj.data.materials.append(mat)
    return obj


def oval(p, size, color, tilt=0):
    if max(size) <= .075:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, location=p)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, location=p)
    obj=finish(color); obj.scale=size; obj.rotation_euler.y=tilt
    return obj


def box(p,size,color, bevel=.012):
    bpy.ops.mesh.primitive_cube_add(size=1,location=p)
    obj=finish(color); obj.dimensions=size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel:
        mod=obj.modifiers.new("Soft edge","BEVEL"); mod.width=bevel; mod.segments=2
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def cone(p,r1,r2,h,color,n=16):
    bpy.ops.mesh.primitive_cone_add(vertices=n,radius1=r1,radius2=r2,depth=h,location=p)
    return finish(color)


def stem(a,b,r,color,tip=None):
    a,b=Vector(a),Vector(b)
    obj=cone((a+b)/2,r,tip if tip is not None else r,(a-b).length,color,10)
    obj.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler()
    return obj


def ring(p,major,minor,color,vertical=False):
    bpy.ops.mesh.primitive_torus_add(major_radius=major,minor_radius=minor,major_segments=32,
                                    minor_segments=8,location=p)
    obj=finish(color)
    if vertical: obj.rotation_euler.x=math.pi/2
    return obj


# The rocket source colours also identify the glTF PBR finishes after joining the model.
rocket_tilt = math.radians(25)
rocket_mount = Vector((-.095,0,.571))
rocket_doll_scale = .202
rocket_finishes = {
    "Satin aluminium": (("C6D0D5", "A2B1BC", "8296A3", "667D8B", "465661", "C2A580"), .62, .34),
    "Enamel": (("F4F5F2", "E3E9E8", "CAD2D3", "3C4852", "29353D", "128A91"), .32, .36),
    "Exhaust core": (("FFF9E3", "FFE68C"), .0, .55),
    "Exhaust amber": (("FFA13D", "FF7026"), .0, .68),
    "Exhaust ember": (("EA4929", "BA4230"), .0, .72),
    "Exhaust haze": (("C6B7A9",), .0, .95),
}
rocket_emission = {"Exhaust core": 1.15, "Exhaust amber": .88, "Exhaust ember": .62}


def rocket_shader(mat, label):
    colors, metallic, roughness = rocket_finishes[label]
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    if label in rocket_emission:
        glow = (1,.78,.36,1) if label == "Exhaust core" else bpy.data.materials[colors[0]].diffuse_color
        shader.inputs["Emission Color"].default_value = glow
        shader.inputs["Emission Strength"].default_value = rocket_emission[label]
    if label == "Exhaust haze":
        shader.inputs["Alpha"].default_value = .16
        mat.surface_render_method = "BLENDED"


def painted_mesh(name, vertices, faces, colors):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    unique = list(dict.fromkeys(colors))
    for color in unique:
        finish(color)
    for poly, color in zip(mesh.polygons, colors):
        poly.material_index = unique.index(color)
    return obj


def rocket_shell(name, profile, colors, fluted=()):
    # Profiles run from the engine to the nose. Section colours can alternate by sector.
    count = 32
    vertices = [(radius*math.cos(i*TAU/count), radius*math.sin(i*TAU/count), z)
                for z, radius in profile for i in range(count)]
    faces, paint = [], []
    for section, color in enumerate(colors):
        for i in range(count):
            low = section*count
            j = (i+1)%count
            faces.append((low+i, low+j, low+count+j, low+count+i))
            paint.append(color if isinstance(color, str) else color[(i//2)%len(color)])
    obj = painted_mesh(name, vertices, faces, paint)
    for poly in obj.data.polygons:
        poly.use_smooth = poly.index//count not in fluted
    return obj


def rocket_fin(angle):
    outline = [(.102,.115), (.236,.048), (.233,.087), (.119,.318), (.103,.321)]
    vertices = [(x,y,z) for y in (-.006,.006) for x,z in outline]
    vertices += [(.139,-.017,.162), (.139,.017,.162)]
    faces, colors = [], []
    for i in range(5):
        j = (i+1)%5
        faces.extend([(i,j,10), (i+5,11,j+5), (i,i+5,j+5,j)])
        colors.extend(["A2B1BC" if i in (1,2) else "E3E9E8", "CAD2D3", "667D8B"])
    painted_mesh("Swept stabilizer", vertices, faces, colors).rotation_euler.z = angle


def rocket_text(body, location, size, color):
    bpy.ops.object.text_add(location=location)
    obj = bpy.context.object
    obj.data.body = body
    obj.data.align_x = obj.data.align_y = "CENTER"
    obj.data.size = size
    bpy.ops.object.convert(target="MESH")
    finish(color)
    obj.name = body
    return obj


def rocket_flame():
    # A scalloped boundary lets the hottest stream show through the orange and red tongues.
    rows = [(-.438,.0015,.000), (-.369,.017,.040), (-.283,.030,.068),
            (-.232,.044,.081), (-.172,.055,.062), (-.119,.057,.057),
            (-.078,.067,.042), (-.031,.056,.018), (.006,.055,.0)]
    colors = ["BA4230","EA4929","FF7026","FFA13D","FFE68C","FFF9E3","FFE68C","FFF9E3"]
    count = 24
    vertices, faces, paint = [], [], []
    for k,(z,r,distortion) in enumerate(rows):
        for i in range(count):
            a = i*TAU/count
            ridge = .5+.5*math.cos(5*a+k*.21)
            radius = r*(.83+.17*ridge)
            vertices.append((radius*math.cos(a)+.008*(1-k/8)*math.sin(k),
                             radius*math.sin(a), z-distortion*ridge))
    for k,color in enumerate(colors):
        for i in range(count):
            a = k*count+i
            b = k*count+(i+1)%count
            faces.append((a,b,b+count,a+count))
            paint.append(color)
    obj = painted_mesh("Incandescent exhaust stream", vertices, faces, paint)
    for poly in obj.data.polygons:
        poly.use_smooth = True


def rocket(variant):
    from mathutils import Matrix

    # A single axial profile keeps stage diameters, interstage flutes and fairing seams aligned.
    shell = [( .077,.066),(.094,.095),(.115,.108),(.139,.116),(.166,.117),(.174,.117),
             (.198,.114),(.508,.114),(.512,.116),(.523,.116),(.526,.113),(.551,.113),
             (.555,.114),(.575,.114),(.577,.113),(.615,.093),(.629,.092),(.772,.092),
             (.778,.095),(.793,.095),(.799,.098),(.851,.098),(.891,.085),(.939,.060),
             (.980,.026),(1.013,.002),(1.014,.0)]
    alloy = ("A2B1BC","C6D0D5","8296A3","C6D0D5")
    paint = ["465661","8296A3","E3E9E8",("29353D","3C4852"),"667D8B","CAD2D3",
             "F4F5F2","C6D0D5","A2B1BC","465661",("29353D","3C4852"),"667D8B",
             "128A91","C6D0D5",alloy,"C6D0D5","E3E9E8","465661","A2B1BC","CAD2D3",
             "F4F5F2","F4F5F2","F4F5F2","E3E9E8","C6D0D5","C6D0D5"]
    rocket_shell("Launch vehicle • stages and fairing", shell, paint, (3,10,14))
    rocket_shell("Bell • throat, jacket and rolled lip",
                 [(.06,.013),(.045,.024),(.012,.052),(.001,.061),(.0,.069),(.008,.071),
                  (.014,.068),(.043,.047),(.071,.034),(.082,.038)],
                 ["29353D","465661","29353D","C2A580","A2B1BC","465661","667D8B","465661","A2B1BC"])
    for angle in (0,math.pi/2,math.pi,3*math.pi/2):
        rocket_fin(angle+math.pi/4)
    # Raised cable ducts, flanking the white enamel panel reserved for the lettering.
    for a in (-.17,math.pi+.17):
        x,y = .114*math.cos(a),.114*math.sin(a)
        stem((x,y,.215),(x,y,.493),.006,"A2B1BC")
    for a in (.0,math.pi/2,math.pi,3*math.pi/2):
        x,y = .093*math.cos(a),.093*math.sin(a)
        box((x,y,.68),(.006,.014,.077),"3C4852",.002).rotation_euler.z = a
    angle = .18
    front = Vector((math.sin(angle), -math.cos(angle), 0))
    lettering = rocket_text("query-launcher", (.1155*front.x,.1155*front.y,.364), .049, "29353D")
    lettering.rotation_euler = Matrix((Vector((0,0,1)), Vector((-math.cos(angle),-math.sin(angle),0)),
                                       front)).transposed().to_euler()
    rocket_flame()

    cant = Matrix.Rotation(rocket_tilt, 4, 'Y')
    bpy.context.view_layer.update()
    for obj in list(bpy.context.scene.objects):
        obj.matrix_world = Matrix.Translation(rocket_mount) @ cant @ obj.matrix_world

    # An inclined rear arm and cradle carry the model, leaving daylight around the exhaust.
    box((0,0,.048),(.674,.435,.096),"20282E",.028)
    box((0,0,.10),(.689,.448,.026),"667D8B",.009)
    box((0,0,.124),(.676,.435,.036),"29353D",.011)
    box((.163,.062,.156),(.163,.130,.029),"465661",.008)
    stem((.17,.063,.17),(.048,.071,.765),.022,"A2B1BC",.018)
    stem((.048,.071,.765),(.041,.045,.837),.034,"465661",.030)
    for j,(x,y,w,d,h) in enumerate(((-.229,.01,.055,.046,.024),(-.28,.006,.072,.053,.032),
                                    (-.314,.023,.053,.044,.029),(-.264,-.041,.055,.031,.019))):
        oval((x,y,.143+h*.84),(w,d,h),"C6B7A9",.13*math.sin(j))
    if variant == "statue":
        box((0,-.217,.054),(.397,.009,.064),"C2A580",.006)
        inscription = rocket_text("query-launcher",(0,-.222,.054),.053,"29353D")
        inscription.rotation_euler.x = math.pi/2
        for x in (-.184,.184):
            oval((x,-.223,.055),(.006,.003,.006),"667D8B")
    if variant == "winter":
        # The miniature wreath hangs on the display arm, well below the engine.
        ring((.142,.036,.318),.066,.014,pine,True)
        for i in range(12):
            a = TAU*i/12
            oval((.142+.065*math.cos(a),.033,.318+.065*math.sin(a)),
                        (.018,.012,.027),[pine,"648774"][i%2],-a)
        for x in (-.022,0,.022):
            oval((.142+x,.016,.257+abs(x)*.26),(.010,.008,.010),berry)
    if variant != "statue":
        for obj in bpy.context.scene.objects:
            obj.location *= rocket_doll_scale
            obj.scale *= rocket_doll_scale

    for label,(colors,_,_) in rocket_finishes.items():
        for color in colors:
            mat = bpy.data.materials.get(color)
            if mat:
                mat.use_nodes = True
                mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = mat.diffuse_color
                rocket_shader(mat, label)


def wren():
    def shell(name, vertices, faces, color, smooth=False):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], faces)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
        finish(color)
        if smooth:
            for poly in mesh.polygons:
                poly.use_smooth = True
        return obj

    # The crown, throat and puffed breast share a continuous soft silhouette.
    sections = [
        (.277,-.008,.050,.038), (.294,-.007,.125,.102), (.338,-.018,.190,.155),
        (.412,-.021,.239,.194), (.485,-.012,.251,.204), (.541,.008,.244,.193),
        (.593,.043,.217,.175), (.641,.077,.183,.158), (.686,.093,.155,.144),
        (.731,.092,.139,.127), (.767,.081,.106,.099), (.791,.075,.057,.058),
    ]
    segments = 28
    verts, faces, colors = [], [], []
    breast, mantle = Vector((216,216,207))/255, Vector((125,113,100))/255
    for j,(z,x,rx,ry) in enumerate(sections):
        for i in range(segments):
            a = TAU*i/segments
            verts.append((x+rx*math.cos(a),ry*math.sin(a),z))
            # The mantle slopes from the rump up to the eye and wraps over the crown.
            weight = max(0,min(1,(z-(.545+.16*math.cos(a)))/.108+.23))
            colors.append((*breast.lerp(mantle,weight),1))
            if j:
                k = j*segments+i
                n = j*segments+(i+1)%segments
                faces.append((k-segments,n-segments,n,k))
    faces.extend([tuple(reversed(range(segments))),tuple(range(len(verts)-segments,len(verts)))])
    body = shell("Puffed mantle and pearl-grey breast",verts,faces,"D8D8CF",True)
    layer = body.data.color_attributes.new(name="Palette",type="BYTE_COLOR",domain="CORNER")
    for loop in body.data.loops:
        layer.data[loop.index].color_srgb = colors[loop.vertex_index]
    # Keep the editable source's plumage visible before the final palette bake.
    plumage = body.data.materials[0].copy()
    body.data.materials[0] = plumage
    plumage.name = "Wren plumage"
    plumage.use_nodes = True
    paint = plumage.node_tree.nodes.new("ShaderNodeVertexColor")
    paint.layer_name = layer.name
    shader = plumage.node_tree.nodes.get("Principled BSDF")
    plumage.node_tree.links.new(paint.outputs["Color"],shader.inputs["Base Color"])

    def feather(name, root, tip, normal, width, depth, color):
        root,tip = Vector(root),Vector(tip)
        axis = (tip-root).normalized()
        across = Vector(normal).cross(axis).normalized()
        outward = axis.cross(across)
        points = [tuple(root)]
        rings = [(.10,.56),(.27,.95),(.49,1),(.73,.78),(.91,.44)]
        count = 10
        for t,r in rings:
            center = root.lerp(tip,t)
            for i in range(count):
                a = i*TAU/count
                points.append(tuple(center + r*(width*math.cos(a)*across + depth*math.sin(a)*outward)))
        points.append(tuple(tip))
        faces = [(0,1+(i+1)%count,1+i) for i in range(count)]
        for j in range(len(rings)-1):
            for i in range(count):
                k,n = 1+j*count+i,1+j*count+(i+1)%count
                faces.append((k,n,n+count,k+count))
        last = len(points)-1-count
        faces.extend((last+i,last+(i+1)%count,len(points)-1) for i in range(count))
        return shell(name,points,faces,color,True)

    # The female's long, narrow blue-grey rectrices sit well above her back.
    for i,(side,color) in enumerate([(-1,"536675"),(1,"657A87")]):
        feather("Cocked tail feather",(-.149,side*.022,.482),(-.478-i*.012,side*.026,.865+i*.018),
                (0,-1,.25),.032,.012,color)
    for side in (-1,1):
        feather("Folded brown wing",(.043,side*.144,.621),(-.281,side*.127,.422),
                (0,side,0),.093,.053,"806D57")
        for j,c in enumerate(["74624F","89755F","A28E72"]):
            feather("Overlapping flight feather",(-.086+j*.017,side*(.181+.004*j),.549-j*.018),
                    (-.264+j*.020,side*(.146+.006*j),.429-j*.006),
                    (0,side,0),.017,.010,c)

        # Follow the cheek surface from the russet eye ring to the base of the bill.
        lore = []
        for i in range(7):
            t = i/6
            a = 1.00-.83*t
            width = .012*(1-.8*t)
            for z in (.684-.007*t-width,.684-.007*t+width):
                u = (z-.641)/(.686-.641)
                cx = .077+u*(.093-.077)
                rx = .183+u*(.155-.183)
                ry = .158+u*(.144-.158)
                lore.append((cx+(rx+.002)*math.cos(a),side*(ry+.002)*math.sin(a),z))
        quads = [(j,j+1,j+3,j+2) for j in range(0,12,2)]
        shell("Russet lore",lore,quads if side==1 else [q[::-1] for q in quads],"A86438",True)
        normal = Vector((.52,side*.854,0)).normalized()
        eye = Vector((.169,side*.126,.684))
        angle = math.atan2(-normal.x,normal.y)
        for offset,size,c in [(0,(.056,.013,.033),"A86438"),
                              (.009,(.039,.012,.025),"B87747"),
                              (.019,(.023,.012,.022),"302A27")]:
            part = oval(eye+offset*normal,size,c)
            part.rotation_euler.z=angle
        oval(eye+.030*normal+Vector((.004,0,.009)),(.006,.005,.006),"F4ECE0")

    stem((.226,0,.675),(.325,-.005,.691),.026,"AA5738",.002)
    stem((.232,0,.667),(.318,-.005,.688),.018,"C8774A",.002)

    # A flattened irregular granite perch keeps the fine legs and toes legible.
    verts, faces = [], []
    n = 12
    for j,(radius,height) in enumerate([(.80,0),(1,.04),(.89,.092),(.62,.126)]):
        for i in range(n):
            a = i*TAU/n
            r = radius*(1+.085*math.sin(3*a+.3)+.045*math.cos(5*a))
            z = height+(.008*math.cos(2*a+.8) if j in (1,2) else 0)
            verts.append((r*.285*math.cos(a),r*.192*math.sin(a),z))
            if j:
                k,nxt=j*n+i,j*n+(i+1)%n
                faces.append((k-n,nxt-n,nxt,k))
    faces.extend([tuple(reversed(range(n))),tuple(range(3*n,4*n))])
    rock = shell("Weathered granite perch",verts,faces,"8A8980")
    finish("9C9B8F"); finish("A5A69A")
    for i,poly in enumerate(rock.data.polygons):
        poly.material_index = (1 if i%4==0 else 0) if i<2*n else (2 if i%3==0 else 1)
    for side in (-1,1):
        foot = Vector((side*.046,side*.08,.13))
        stem(foot,(side*.063-.013,side*.066,.322),.0075,"AB6949",.012)
        for spread in (-1,0,1):
            end = foot+Vector((.060-abs(spread)*.014,spread*.035,-.003))
            stem(foot,end,.006,"B67551",.0015)
        stem(foot,foot+Vector((-.043,-side*.011,-.003)),.0055,"A5694A",.0015)


def nameplate(name):
    box((0,0,.17),(.77,.66,.34),"526667",.028)
    box((0,0,.345),(.80,.69,.045),"A4ACA0",.012)
    box((0,-.335,.177),(.64,.021,.132),"C4A474")
    bpy.ops.object.text_add(location=(0,-.348,.171),rotation=(math.pi/2,0,0))
    obj=bpy.context.object; obj.data.body=name; obj.data.align_x="CENTER"; obj.data.align_y="CENTER"
    obj.data.size=.105
    obj.data.extrude=.0015; bpy.ops.object.convert(target="MESH"); finish(ink)


def mascot(name,variant):
    if name=="query-launcher":
        rocket(variant)
        return
    wren()
    if variant=="winter":
        scarf = ring((.028,0,.576),.205,.021,berry)
        scarf.scale = (1.10,.88,1)
        flounce = box((.149,-.159,.524),(.056,.029,.108),berry)
        flounce.rotation_euler = (.20,-.22,.52)
    from mathutils import Quaternion
    turn = Quaternion((0,0,1), math.radians(-133))
    scale=1.25 if variant=="statue" else .32
    for obj in bpy.context.scene.objects:
        obj.location*=scale; obj.scale*=scale
        if variant=="statue":
            # The long tail lies across the diagonal of the fixed lobby plinth.
            obj.location = turn @ obj.location + Vector((-.068,-.062,.3675))
            obj.rotation_euler = (turn @ obj.rotation_euler.to_quaternion()).to_euler()
    if variant=="statue": nameplate(name)


def vessel():
    cone((0,0,.105),.092,.116,.21,"B9C7B7")
    cone((0,0,.223),.115,.061,.036,"DCE0C9")
    ring((0,0,.244),.053,.01,cream)


def foliage(style):
    vessel()
    for i in range(7):
        a=i*2.397
        x,y=.165*math.cos(a),.14*math.sin(a)
        h=.41+.15*(i%3)
        stem((0,0,.24),(x,y,h),.009,bark,.004)
        if style=="blossoms":
            for j in range(3):
                t=.53+j*.21; dx=x*t+.058*math.cos(a+j); dy=y*t+.052*math.sin(a+j)
                z=.24+(h-.24)*t
                stem((x*t,y*t,z),(dx,dy,z+.043),.004,bark)
                for k in range(5):
                    b=k*TAU/5
                    oval((dx+.019*math.cos(b),dy+.019*math.sin(b),z+.043),(.018,.017,.011),
                         ["E6B9BB","EFCFD0","F3DBD1"][i%3])
                oval((dx,dy,z+.05),(.010,.010,.008),brass)
        elif style=="maple":
            for j in (-1,0,1):
                oval((x+.03*j,y,h+.024),(.031,.018,.067),["C07450","D19A5F","B7604C"][i%3],j*.55)
        else:
            leaf=oval((x,y,h),(.061,.029,.128 if style=="palm" else .083),
                      ([pine,"759C83",teal] if style=="palm" else [sage,"B4BF82","A0BB92"])[i%3])
            leaf.rotation_euler=(.74*math.sin(a),.74*math.cos(a),a)


def fan():
    oval((0,0,.025),(.118,.088,.025),"A5C6C9")
    stem((0,0,.04),(0,0,.23),.025,teal)
    ring((0,0,.238),.124,.011,teal,True)
    for j in range(3):
        a=j*TAU/3
        oval((.054*math.sin(a),-.006,.238+.054*math.cos(a)),(.039,.012,.072),"AACDD2",a+.38)
    for r in (.062,.105): ring((0,-.024,.238),r,.0035,teal,True)
    oval((0,-.025,.238),(.025,.013,.025),cream)


def drinks():
    for x,y in ((-.08,-.02),(.08,.025)):
        cone((x,y,.084),.044,.060,.168,"BE916C")
        ring((x,y,.17),.055,.007,"CEE0D9")
        for i in (-1,1): box((x+i*.02,y,.17),(.028,.028,.017),"D4DFD4",.003)
        stem((x+.008,y,.16),(x+.029,y,.247),.005,"99BDBE")


def harvest():
    cone((0,0,.047),.084,.16,.094,"AB805D")
    for i in range(3):
        x,y=.087*math.cos(i*TAU/3),.063*math.sin(i*TAU/3)
        for j in range(8):
            a=TAU*j/8
            oval((x+.033*math.cos(a),y+.033*math.sin(a),.14),(.042,.042,.061),["BD794D","C99A64","D6B982"][i])
        stem((x,y,.19),(x+.009,y,.223),.011,bark)


def tree(large=False):
    cone((0,0,.151),.067,.057,.302,bark,12)
    # Each skirt has pointed branch tips, a dark underside and a convex upper slope.
    tiers = [
        (.277,.520 if large else .480,.54,12,"294E42","3C6A51"), (.473,.425,.52,11,"2D5546","416F54"),
        (.646,.362,.48,10,"315A48","467756"), (.815,.294,.414,9,"36624C","4B7D5B"),
        (.974,.222,.35,8,"3B6850","55855F"), (1.121,.151,.254,7,"416E55","60916B"),
    ]

    def edge(tier,angle):
        base,r,h,lobes,_,_ = tiers[tier]
        a = angle-.28*tier
        notch = (1-math.cos(a*lobes))/2
        variation = .024*math.cos(3*a+.8*tier)
        return r*(1-.205*notch+variation), base+h*(.135*notch+.018*math.sin(3*a))

    def surface(tier,a,t):
        base,r,h,_,_,_ = tiers[tier]
        outer,z = edge(tier,a)
        lip = Vector((outer*math.cos(a),outer*math.sin(a),z))
        shoulder = Vector((.71*r*math.cos(a),.71*r*math.sin(a),base+.38*h))
        peak = Vector((0,0,base+h))
        return lip.lerp(shoulder,t/.38) if t<=.38 else shoulder.lerp(peak,(t-.38)/.62)

    for k,(base,r,h,lobes,shadow,needles) in enumerate(tiers):
        count = lobes*4
        angles = [i*TAU/count+.28*k for i in range(count)]
        verts = [(0,0,base+.07*h)]
        for t in (0,.38):
            verts.extend(tuple(surface(k,a,t)) for a in angles)
        verts.append((0,0,base+h))
        faces = [(0,1+(i+1)%count,1+i) for i in range(count)]
        for i in range(count):
            j = (i+1)%count
            faces.extend([(1+i,1+j,1+j+count,1+i+count),(1+i+count,1+j+count,len(verts)-1)])
        mesh = bpy.data.meshes.new("Pointed fir boughs")
        mesh.from_pydata(verts,[],faces)
        obj = bpy.data.objects.new("Evergreen bough tier",mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active=obj
        finish(shadow); finish(needles)
        for i,poly in enumerate(mesh.polygons):
            poly.material_index = int(i>=count)

    for k,(base,r,h,_,_,_) in enumerate(tiers[:-1]):
        # Fine wire and individually luminous lamps sit just proud of each branch surface.
        points = 32
        path = []
        for i in range(points):
            a = i*TAU/points+k*.57
            t = .275-.102*math.cos(3*a+.48*k)
            radial = Vector((math.cos(a),math.sin(a),0))
            here = surface(k,a,t)+radial*.018
            path.append(here)
            if i%2==0:
                bulb = here+radial*.004-Vector((0,0,.008))
                oval(bulb,(.013,.013,.018),"FFCC84")
        wire, faces = [], []
        sides = 5
        for i,here in enumerate(path):
            tangent = (path[(i+1)%points]-path[i-1]).normalized()
            radial = tangent.cross(Vector((0,0,1))).normalized()
            down = tangent.cross(radial)
            for j in range(sides):
                b = j*TAU/sides
                wire.append(here+.0033*(math.cos(b)*radial+math.sin(b)*down))
                u,v = i*sides+j,i*sides+(j+1)%sides
                faces.append((u,v,(v+sides)%(sides*points),(u+sides)%(sides*points)))
        mesh = bpy.data.meshes.new("Light cord")
        mesh.from_pydata(wire,[],faces)
        obj = bpy.data.objects.new("Light cord",mesh)
        bpy.context.collection.objects.link(obj)
        bpy.context.view_layer.objects.active = obj
        finish("827653")
        ornaments = max(3,7-k)
        for j in range(ornaments):
            a = TAU*j/ornaments-1.38+k*.51
            t = .48+.05*math.cos(2*a)
            radial = Vector((math.cos(a),math.sin(a),0))
            cap = surface(k,a,t)+radial*.014
            radius = .034-.0025*k
            cone(cap,.009,.008,.012,brass,8)
            oval(cap-Vector((0,0,radius+.003)),(radius,radius,radius*1.08),
                 [berry,"CD9D57","C7C3A4","AD4E48"][(k+j)%4])

    for x,y,w,d,h,wrap,ribbon in [
        (-.235,-.348,.212,.164,.169,"A6413D","E8BC79"),
        (.243,-.302,.225,.190,.222,"4E8279","DFC499"),
        (.048,-.430,.170,.130,.114,"C09865","8C3D38"),
    ]:
        box((x,y,h/2),(w,d,h),wrap,.008)
        box((x,y,h*.9),(w+.006,d+.006,h*.19),wrap,.004)
        box((x,y,(h+.006)/2),(.027,d+.011,h+.006),ribbon,.002)
        box((x,y,(h+.009)/2),(w+.011,.022,h+.009),ribbon,.002)
        for side in (-1,1):
            loop=ring((x+side*.022,y,h+.016),.021,.004,ribbon,True)
            loop.scale=(1,.52,1)
            loop.rotation_euler.y=-side*.43
        oval((x,y,h+.011),(.012,.011,.009),ribbon)

    center,radius = 1.400,.100
    stem((0,0,1.332),(0,0,center),.008,"AB844A")
    outline = []
    for i in range(10):
        a=i*math.pi/5
        r=radius*(.45 if i%2 else 1)
        outline.append((r*math.sin(a),0,center+r*math.cos(a)))
    mesh=bpy.data.meshes.new("Faceted gilded star")
    mesh.from_pydata(outline+[(0,-.032,center),(0,.032,center)],[],
                     [(i,10,(i+1)%10) for i in range(10)]+[(i,(i+1)%10,11) for i in range(10)])
    obj=bpy.data.objects.new("Star",mesh); bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    finish("ECC16B"); finish("DAA34F")
    for poly in mesh.polygons:
        poly.material_index = poly.index%2

    if large:
        for piece in bpy.context.scene.objects:
            piece.location *= 2.9 / 1.5
            piece.scale *= 2.9 / 1.5


def garland(wreath):
    for i in range(32):
        t=i/31; a=t*TAU
        x,z=(.236*math.sin(a),.28+.236*math.cos(a)) if wreath else (t*1.72-.86,.12-.085*math.sin(t*math.pi))
        oval((x,0,z),(.061,.045,.057),[pine,sage,"658876"][i%3],a)
        if i%4==0: oval((x,-.044,z),(.021,.013,.021),berry)
    if wreath:
        for s in (-1,1): oval((s*.037,-.05,.064),(.052,.026,.032),berry,s*.32)


def lights():
    previous=None
    for i in range(11):
        x=i*.19-.95; z=.12-.092*math.sin(i*math.pi/10)
        if previous: stem(previous,(x,0,z),.005,bark)
        oval((x,0,z-.018),(.021,.021,.03),"FFCC84")
        previous=(x,0,z)


def shelf():
    box((0,0,.033),(1.04,.345,.066),"B49171")
    for x in (-.33,.33): box((x,.11,-.058),(.043,.08,.13),teal)


def lapel_pin(season):
    if season == "spring":
        for j in range(5):
            a=j*TAU/5
            oval((.016*math.sin(a),0,.016*math.cos(a)),(.014,.009,.016),"E3B1BA")
        oval((0,-.008,0),(.008,.005,.008),brass)
    elif season == "summer":
        for side in (-1,1):
            oval((side*.015,0,0),(.019,.012,.013),"89BAC3",side*.3)
        oval((0,-.005,0),(.01,.012,.011),teal)
    else:
        oval((0,0,0),(.016,.013,.022),brass)
        oval((0,0,.015),(.018,.015,.011),bark)


def winter_sprig():
    # A glazed bud vase with three short cedar cuttings and winterberries.
    cone((0,0,.052),.060,.073,.104,"DFD6BD")
    cone((0,0,.123),.073,.041,.038,"DFD6BD")
    ring((0,0,.142),.039,.005,brass)
    for i,(dx,dy,h) in enumerate(((-.088,.022,.345),(.075,.042,.303),(.012,-.043,.388))):
        base,tip=Vector((0,0,.14)),Vector((dx,dy,h))
        stem(base,tip,.006,bark,.002)
        for j in range(6):
            t=.28+j*.10
            mid=base.lerp(tip,t)
            for side in (-1,1):
                span=(1-t)*.082*side
                end=mid+Vector((span,.016*side,.036))
                stem(mid,end,.011,[pine,"668873"][i%2],.001)
    for x,y,z in ((-.043,-.031,.25),(-.060,-.022,.267),(.045,-.018,.236)):
        stem((0,0,.17),(x,y,z),.003,bark)
        oval((x,y,z),(.017,.017,.018),berry)


def lounge_rug(season):
    # A flatwoven field with contrasting selvedges and a lozenge band at each end.
    # Border bands meet edge to edge.
    field,edge,thread,accent={
        "spring":("C89C9B","A27F81","ECDDC9","899E83"),
        "summer":("78A9AA","547D85","DCE2CA","739996"),
        "autumn":("B77C56","855D4D","E4CAA0","B58E53"),
        "winter":("668378","425F56","E0D5B9","A15E54"),
    }[season]
    verts,faces,colors=[],[],[]
    def patch(points,color):
        at=len(verts)
        verts.extend((x,y,0) for x,y in points)
        faces.append(tuple(range(at,at+len(points))))
        colors.append(color)
    def rect(x,y,u,v,color):
        patch([(x,y),(u,y),(u,v),(x,v)],color)
    rect(-2.68,-1.86,2.68,1.86,field)
    for s in (-1,1):
        def strip(x,u,color):
            a,b=sorted((s*x,s*u))
            rect(a,-1.86,b,1.86,color)
        strip(2.68,2.72,thread)
        strip(2.72,2.91,accent)
        strip(2.91,3,edge)
        for i in range(9):
            y=-1.7+i*.40
            x=s*2.52
            # Field accents are raised by a thread thickness after baking.
            patch([(x-.095,y),(x,y-.117),(x+.095,y),(x,y+.117)],thread)
            verts[-4:]=[(px,py,.003) for px,py,_ in verts[-4:]]
        a,b=sorted((s*1.86,s*1.91)); rect(-3,a,3,b,thread)
        a,b=sorted((s*1.91,s*2)); rect(-3,a,3,b,edge)
    painted_mesh("Flatwoven lounge rug",verts,faces,colors)


def runner():
    box((0,0,.004),(.32,1.04,.008),"AE7964",.001)
    for s in (-1,1):
        for j in range(2): box((0,s*(.451+j*.024),.009),(.315,.01,.004),"D8BD95",.001)


def export(name, thumbnail=False):
    # Bake paint into vertex colours, preserving separate surfaces for metal and light.
    meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
    for obj in meshes:
        if obj.data.color_attributes.get("Palette") is not None:
            continue
        layer=obj.data.color_attributes.new(name="Palette",type="BYTE_COLOR",domain="CORNER")
        for poly in obj.data.polygons:
            color=obj.data.materials[poly.material_index].diffuse_color
            for j in poly.loop_indices: layer.data[j].color=color
    bpy.ops.object.select_all(action="SELECT")
    bpy.context.view_layer.objects.active=meshes[0]; bpy.ops.object.join()
    obj=bpy.context.object; obj.name=name
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    palette=bpy.data.materials.new("Paint"); palette.use_nodes=True
    attr=palette.node_tree.nodes.new("ShaderNodeVertexColor"); attr.layer_name="Palette"
    p=palette.node_tree.nodes.get("Principled BSDF")
    palette.node_tree.links.new(attr.outputs["Color"],p.inputs["Base Color"])
    p.inputs["Roughness"].default_value=.81
    materials=list(obj.data.materials)
    indices=[poly.material_index for poly in obj.data.polygons]
    obj.data.materials.clear()
    obj.data.materials.append(palette)
    slots={}
    if name.startswith("query-launcher-"):
        for label,(colors,_,_) in rocket_finishes.items():
            surface=palette.copy()
            surface.name=label
            rocket_shader(surface,label)
            for color in colors:
                slots[color]=len(obj.data.materials)
            obj.data.materials.append(surface)
    elif any(m.name=="FFCC84" for m in materials):
        glow=palette.copy(); glow.name="Warm bulbs"
        shader=glow.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Emission Color"].default_value=bpy.data.materials["FFCC84"].diffuse_color
        shader.inputs["Emission Strength"].default_value=1.6
        slots["FFCC84"]=len(obj.data.materials)
        obj.data.materials.append(glow)
    for poly,idx in zip(obj.data.polygons,indices):
        poly.material_index=slots.get(materials[idx].name,0)
    if name.startswith("query-launcher-"):
        # The static pose stays at weight zero. Only exhaust vertices move along the nozzle axis.
        axis=Vector((math.sin(rocket_tilt),0,math.cos(rocket_tilt)))
        mount=rocket_mount*(1 if name.endswith("-statue") else rocket_doll_scale)
        exhaust_vertices={i for face in obj.data.polygons
                          if obj.data.materials[face.material_index].name in rocket_emission
                          for i in face.vertices}
        obj.shape_key_add(name="Basis")
        stretch=obj.shape_key_add(name="PlumeStretch")
        for i in exhaust_vertices:
            delta=min(0,(obj.data.vertices[i].co-mount).dot(axis))*.07
            stretch.data[i].co+=axis*delta
    bpy.ops.export_scene.gltf(filepath=str(out/(name+".glb")),export_format="GLB",export_vertex_color="ACTIVE",
                              export_animations=False,export_texcoords=False)
    if thumbnail:
        bounds=[Vector(v) for v in obj.bound_box]
        center=sum(bounds,Vector())/8
        size=max(max(v[i] for v in bounds)-min(v[i] for v in bounds) for i in range(3))
        bpy.ops.object.camera_add(location=center+Vector((1.1,-3,1.1))*size)
        cam=bpy.context.object; cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler()
        cam.data.type="ORTHO"; cam.data.ortho_scale=size*1.26
        scene=bpy.context.scene; scene.camera=cam; scene.render.engine="CYCLES"; scene.cycles.samples=12
        scene.world=bpy.data.worlds.new("Studio"); scene.world.color=(.6,.6,.6)
        bpy.ops.object.light_add(type="AREA",location=center+Vector((-2,-3,4))*size)
        light=bpy.context.object; light.data.energy=310*size*size; light.data.shape="DISK"; light.data.size=2*size
        light.rotation_euler=(center-light.location).to_track_quat('-Z','Y').to_euler()
        scene.render.resolution_x=scene.render.resolution_y=192; scene.render.resolution_percentage=100
        scene.render.film_transparent=True; scene.render.image_settings.file_format="WEBP"
        scene.render.filepath=str(out/(name+".webp")); bpy.ops.render.render(write_still=True)


for name,build in {"blossoms":lambda:foliage("blossoms"),"spring-leaves":lambda:foliage("spring"),
    "palm":lambda:foliage("palm"),"maple":lambda:foliage("maple"),"fan":fan,"iced-cups":drinks,
    "harvest-bowl":harvest,"runner":runner,"big-tree":lambda:tree(True),"tree":tree,"wreath":lambda:garland(True),
    "garland":lambda:garland(False),"string-lights":lights,"shelf":shelf,"winter-sprig":winter_sprig,
    **{s+"-rug":lambda s=s:lounge_rug(s) for s in ("spring","summer","autumn","winter")}}.items():
    bpy.ops.wm.read_factory_settings(use_empty=True); build(); export(name,True)
for season in ("spring","summer","autumn"):
    bpy.ops.wm.read_factory_settings(use_empty=True); lapel_pin(season); export(season+"-pin",True)
for name in ("query-launcher","wren"):
    for variant in ("doll","winter","statue"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        mascot(name,variant)
        if variant == "statue":
            # Keep an editable, pre-bake original for each character, plinth and inscription.
            bpy.context.preferences.filepaths.save_version = 0
            bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+".blend")), compress=True)
        export(name+"-"+variant,True)

# Use the same Blender originals for the panorama cards at all four light levels.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from season_park import SEASONS, render_park
for season in SEASONS:
    render_park(out, season)
