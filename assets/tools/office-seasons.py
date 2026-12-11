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


def face(x,y,z):
    oval((x,y,z),(.025,.018,.034),ink)
    oval((x-.007,y-.014,z+.011),(.007,.004,.008),"FAF6DF")


def rocket():
    for side in (-1,1):
        oval((side*.17,-.014,.093),(.128,.14,.09),teal)
        fin=oval((side*.245,.016,.30),(.076,.129,.19),teal,-side*.33)
        oval((side*.26,-.065,.26),(.055,.074,.078),"A0C8B3")
    oval((0,0,.47),(.268,.207,.357),"DFDCC4")
    cone((0,0,.766),.201,.04,.198,teal)
    oval((0,0,.862),(.047,.046,.04),brass)
    oval((0,-.181,.508),(.224,.055,.19),ink)
    # A brass loupe sits proud of the face, with a handle and a glint on the lens.
    ring((0,-.229,.52),.162,.022,brass,True)
    oval((0,-.226,.521),(.153,.020,.149),"90BDB3")
    stem((.11,-.24,.405),(.204,-.24,.31),.022,brass)
    for x in (-.061,.061): face(x,-.247,.54)
    stem((-.025,-.248,.493),(0,-.25,.482),.006,ink)
    stem((0,-.25,.482),(.025,-.248,.493),.006,ink)
    for x in (-.049,0,.049): oval((x,-.18,.278),(.012,.012,.014),teal)


def wren():
    for side in (-1,1):
        oval((side*.121,-.075,.075),(.071,.113,.052),brass)
    # A cocked fan tail and pale eyebrow distinguish the wren's silhouette.
    for i in range(3):
        feather=oval(((i-1)*.059,.225,.40),(.062,.068,.244),["946B4D","79523E","9C7250"][i])
        feather.rotation_euler.x=-.58
    oval((0,.012,.34),(.289,.242,.284),"9D7557")
    oval((0,-.111,.34),(.244,.165,.240),"E7CDA5")
    oval((0,-.039,.554),(.253,.211,.222),"AF835E")
    for s in (-1,1):
        wing=oval((s*.235,.005,.354),(.083,.185,.157),"835E47")
        wing.rotation_euler.x=-.43
        for j in range(2):
            stripe=oval((s*(.288+j*.009),-.008+j*.07,.35+j*.015),(.02,.022,.092),"BB936C")
            stripe.rotation_euler.x=-.55
        oval((s*.121,-.207,.619),(.079,.022,.025),cream,s*.15)
        face(s*.116,-.226,.569)
    stem((0,-.223,.536),(0,-.33,.518),.044,"BF8C52",.003)


def nameplate(name):
    box((0,0,.17),(.77,.66,.34),"526667",.028)
    box((0,0,.345),(.80,.69,.045),"A4ACA0",.012)
    box((0,-.335,.177),(.64,.021,.132),"C4A474")
    bpy.ops.object.text_add(location=(0,-.348,.171),rotation=(math.pi/2,0,0))
    obj=bpy.context.object; obj.data.body=name; obj.data.align_x="CENTER"; obj.data.align_y="CENTER"
    obj.data.size=.075 if name=="query-launcher" else .105
    obj.data.extrude=.0015; bpy.ops.object.convert(target="MESH"); finish(ink)


def mascot(name,variant):
    (rocket if name=="query-launcher" else wren)()
    if variant=="winter":
        if name=="wren":
            ring((0,-.035,.474),.223,.027,berry)
            box((.109,-.214,.395),(.068,.035,.14),berry)
        else:
            cone((0,0,.824),.154,.024,.207,berry)
            ring((0,0,.729),.15,.023,cream)
            oval((0,0,.93),(.033,.033,.035),cream)
    scale=(1.08 if name=="query-launcher" else 1.25) if variant=="statue" else .32
    for obj in bpy.context.scene.objects:
        obj.location*=scale; obj.scale*=scale
        if variant=="statue": obj.location.z+=.36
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


def tree():
    cone((0,0,.081),.113,.135,.162,"B39370")
    for i in range(4):
        cone((0,0,.33+i*.166),.334-i*.071,.018,.398-i*.04,[pine,"527D67","5D896F","709479"][i],13)
    for i in range(37):
        t=i/36; a=t*TAU*3
        r=.317*(1-t)+.026
        oval((r*math.cos(a),r*math.sin(a),.178+.671*t),(.019,.019,.019),"FFCC84")
    for x,y,c in ((.205,-.19,berry),(-.22,-.14,sage)):
        box((x,y,.058),(.134,.108,.116),c)
        box((x,y,.061),(.029,.11,.12),cream,.002)
        box((x,y,.119),(.136,.025,.009),cream,.002)
    # Five-point brass tree topper with front and back relief.
    pts=[(.087*math.sin(i*math.pi/5)*(.46 if i%2 else 1),0,
          .931+.087*math.cos(i*math.pi/5)*(.46 if i%2 else 1)) for i in range(10)]
    mesh=bpy.data.meshes.new("Star"); mesh.from_pydata(pts+[(0,-.026,.931),(0,.026,.931)],[],
        [(i,(i+1)%10,10) for i in range(10)]+[((i+1)%10,i,11) for i in range(10)])
    obj=bpy.data.objects.new("Star",mesh); bpy.context.collection.objects.link(obj)
    finish_material = bpy.data.materials.get(brass) or bpy.data.materials[cream]
    obj.data.materials.append(finish_material)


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


def runner():
    box((0,0,.004),(.32,1.04,.008),"AE7964",.001)
    for s in (-1,1):
        for j in range(2): box((0,s*(.451+j*.024),.009),(.315,.01,.004),"D8BD95",.001)


def export(name, thumbnail=False):
    # Bake the palette into vertex colours: one surface draw per model, plus winter bulbs.
    meshes=[o for o in bpy.context.scene.objects if o.type=="MESH"]
    for obj in meshes:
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
    glow=palette.copy(); glow.name="Warm bulbs"
    shader=glow.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Emission Color"].default_value=(1,.54,.19,1)
    shader.inputs["Emission Strength"].default_value=1.5
    bulbs=[poly.material_index for poly in obj.data.polygons]
    mats=list(obj.data.materials); obj.data.materials.clear()
    obj.data.materials.append(palette)
    if any(m.name=="FFCC84" for m in mats): obj.data.materials.append(glow)
    for poly,idx in zip(obj.data.polygons,bulbs): poly.material_index=int(mats[idx].name=="FFCC84")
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
    "harvest-bowl":harvest,"runner":runner,"tree":tree,"wreath":lambda:garland(True),
    "garland":lambda:garland(False),"string-lights":lights,"shelf":shelf}.items():
    bpy.ops.wm.read_factory_settings(use_empty=True); build(); export(name)
for season in ("spring","summer","autumn"):
    bpy.ops.wm.read_factory_settings(use_empty=True); lapel_pin(season); export(season+"-pin")
for name in ("query-launcher","wren"):
    for variant in ("doll","winter","statue"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        mascot(name,variant)
        if variant == "statue":
            # Keep an editable, pre-bake original for each character, plinth and inscription.
            bpy.context.preferences.filepaths.save_version = 0
            bpy.ops.wm.save_as_mainfile(filepath=str(out/(name+".blend")), compress=True)
        export(name+"-"+variant,True)
