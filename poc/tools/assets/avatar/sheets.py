"""Blender contact sheets and deployed picker thumbnails from decoded production Meshopt files."""
import argparse
import json
import random
import sys
from math import hypot, radians
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from bold import HAIR, ACCESSORIES

parser=argparse.ArgumentParser()
parser.add_argument("decoded",type=Path)
parser.add_argument("public",type=Path)
parser.add_argument("screenshots",type=Path)
parser.add_argument("modes",nargs="*",default=["atlas","parity","random","suit"])
args=parser.parse_args(sys.argv[sys.argv.index("--")+1:])
catalog=json.loads((args.public/"avatar-catalog.json").read_text())
mesh_cache={}
material_cache={}
COLORS={"skin":"#DCA784","hair":"#4F3A3D","top":"#8199A1","topAccent":"#BC795A",
        "bottom":"#515B6D","shoes":"#655852","accessory":"#BD805E"}
def rgba(hexcode):
    value=hexcode.lstrip("#")
    srgb=[int(value[i:i+2],16)/255 for i in (0,2,4)]
    return tuple(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in srgb)+(1,)

def mat(color, emission=False):
    key=color,emission
    if key in material_cache:return material_cache[key]
    m=bpy.data.materials.new(color)
    m.diffuse_color=rgba(color)
    m.use_nodes=True
    shader=m.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value=rgba(color)
    shader.inputs["Roughness"].default_value=.8
    if emission:
        shader.inputs["Emission Color"].default_value=rgba(color)
        shader.inputs["Emission Strength"].default_value=.5
    material_cache[key]=m
    return m

def gradient_material(colors):
    root, tip = colors["hair"], colors["hairAccent"]
    stops = next((dye.get("stops", []) for dye in catalog["hairColorPresets"]
                  if dye["hair"].lower() == root.lower() and dye["hairAccent"].lower() == tip.lower()), [])
    palette = (root, *stops, tip)
    if palette in material_cache:
        return material_cache[palette]
    material = mat(root).copy()
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    coordinates = nodes.new("ShaderNodeTexCoord")
    uv = nodes.new("ShaderNodeSeparateXYZ")
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements.remove(ramp.color_ramp.elements[1])
    for i, color in enumerate(palette):
        element = ramp.color_ramp.elements.new(i/(len(palette)-1)) if i else ramp.color_ramp.elements[0]
        element.color = rgba(color)
    links.new(coordinates.outputs["UV"], uv.inputs["Vector"])
    links.new(uv.outputs["X"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
    material_cache[palette] = material
    return material

def meshes(path):
    if path in mesh_cache:return mesh_cache[path]
    before=set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(args.decoded / (path+".glb")))
    created=set(bpy.data.objects)-before
    result=[]
    for ob in created:
        if ob.type=="MESH" and any(mod.type=="ARMATURE" for mod in ob.modifiers):
            mesh=ob.data
            mesh.transform(ob.matrix_world)
            mesh.use_fake_user=True
            result.append(mesh)
    for ob in created:bpy.data.objects.remove(ob,do_unlink=True)
    mesh_cache[path]=result
    return result

def place(path, transform, colors, head_only=False, under_hat=False):
    loaded=meshes(path)
    if under_hat:
        cache_key = path+"#under-hat"
        if cache_key not in mesh_cache:
            fit = catalog["hairUnderHat"]
            fitted = [mesh.copy() for mesh in loaded]
            for mesh in fitted:
                for vertex in mesh.vertices:
                    x,y,z = vertex.co
                    if z > fit["brim"]:
                        width = 1/max(1,hypot(x/fit["width"],y/fit["depth"]))
                        vertex.co = (x*width,y*width,fit["brim"]+min(z-fit["brim"],fit["rise"]))
                mesh.update()
            mesh_cache[cache_key] = fitted
        loaded = mesh_cache[cache_key]
    if head_only:
        cache_key=path+"#head"
        if cache_key not in mesh_cache:
            portrait=loaded[0].copy()
            bm=bmesh.new()
            bm.from_mesh(portrait)
            bmesh.ops.delete(bm,geom=[v for v in bm.verts if v.co.z < 1.32],context="VERTS")
            bm.to_mesh(portrait)
            bm.free()
            mesh_cache[cache_key]=[portrait]
        loaded=mesh_cache[cache_key]
    for mesh in loaded:
        ob=bpy.data.objects.new(path,mesh)
        bpy.context.collection.objects.link(ob)
        ob.matrix_world=transform
        for slot in ob.material_slots:
            name=slot.material.name.split(".")[0]
            if name in colors:
                slot.link="OBJECT"
                slot.material=mat(colors[name])
            elif name == "hairGradient":
                slot.link="OBJECT"
                slot.material=gradient_material(colors)
    return ob

def matrix(x,z,scale=1,width=1,yaw=.0,tilt=3,center=0):
    return (Matrix.Translation((x,0,z)) @ Euler((radians(tilt),0,radians(yaw)),"XYZ").to_matrix().to_4x4()
            @ Matrix.Diagonal((scale*width,scale,scale,1)) @ Matrix.Translation((0,0,-center)))

def avatar(look,x,z,scale=1,yaw=15,center=0,only=None,suit=False):
    width={"slim":.94,"regular":1,"broad":1.08}[look["body"]]
    tm=matrix(x,z,scale,width,yaw,center=center)
    if suit:
        uniform=catalog["suits"][look["top"]]
        colors={**look["colors"], "shell":uniform["shell"]}
        look={**look,"colors":colors}
        place("parts/uniform/"+uniform["overlay"],tm,colors)
    allowed=("body","eyes","brows") if suit else ("body","eyes","brows","mouth","hair","facialHair","top","bottom","shoes")
    for key in only or allowed:
        name=look.get(key, "none")
        if name not in ("bald", "none"):
            suffix="-suit" if suit and key=="body" else ""
            under_hat = key=="hair" and only is None and any(a in catalog["hairUnderHat"]["accessories"]
                                                             for a in look["accessories"])
            place("parts/"+key+"/"+name+suffix,tm,look["colors"],head_only=(only is not None and key=="body"),
                  under_hat=under_hat)
    for acc in look["accessories"] if only is None else []:
        if not suit or acc in ("round-glasses","square-glasses"):
            place("parts/accessories/"+acc,tm,look["colors"])

def setup(w,h):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh_cache.clear()
    material_cache.clear()
    s=bpy.context.scene
    s.render.engine="CYCLES"
    s.cycles.samples=6
    s.cycles.use_denoising=True
    s.cycles.max_bounces=2
    s.world=bpy.data.worlds.new("Studio")
    s.world.use_nodes=True
    s.world.node_tree.nodes["Background"].inputs[0].default_value=(.74,.82,.87,1)
    s.world.node_tree.nodes["Background"].inputs[1].default_value=.92
    s.view_settings.view_transform="Standard"
    s.render.resolution_percentage=100
    bpy.ops.object.camera_add(location=(w/2,-24,h/2),rotation=(radians(90),0,0))
    camera=bpy.context.object
    camera.data.type="ORTHO"
    camera.data.ortho_scale=max(w,h)
    s.camera=camera
    for angle,power,color in (((35,-25,-30),1.5,(1,.94,.86)),((50,14,130),.65,(.9,.96,1))):
        bpy.ops.object.light_add(type="SUN",rotation=tuple(radians(v) for v in angle))
        bpy.context.object.data.energy=power
        bpy.context.object.data.angle=radians(32)
        bpy.context.object.data.color=color

def tile(cx,cz,w,h,color,depth=1):
    mesh=bpy.data.meshes.new("Print surface")
    mesh.from_pydata([(cx-w/2,depth,cz-h/2),(cx+w/2,depth,cz-h/2),(cx+w/2,depth,cz+h/2),
                      (cx-w/2,depth,cz+h/2)],[],[(0,1,2,3)])
    ob=bpy.data.objects.new("Print surface",mesh)
    bpy.context.collection.objects.link(ob)
    mesh.materials.append(mat(color))

def label(s,x,z,size=.13,color="#283D40",align="LEFT",bold=False):
    bpy.ops.object.text_add(location=(x,-.9,z),rotation=(radians(90),0,0))
    ob=bpy.context.object
    ob.data.body=s
    ob.data.size=size
    ob.data.align_x=align
    path="/usr/share/fonts/truetype/dejavu/DejaVuSans"+("-Bold" if bold else "")+".ttf"
    if Path(path).exists():ob.data.font=bpy.data.fonts.load(path,check_existing=True)
    ob.data.materials.append(mat(color,True))

def render(w,h,pp,filename):
    scene=bpy.context.scene
    scene.render.resolution_x=round(w*pp)
    scene.render.resolution_y=round(h*pp)
    if filename.suffix==".webp":
        scene.render.image_settings.file_format="WEBP"
        scene.render.image_settings.quality=90
    else: scene.render.image_settings.file_format="PNG"
    scene.render.filepath=str(filename.resolve())
    bpy.ops.render.render(write_still=True)

def fitted_avatar(look, x, z, width, height, yaw, full=False):
    head = ("body", "hair", "eyes", "brows", "mouth", "facialHair")
    keys = head + ("top", "bottom", "shoes") if full else head
    transform = matrix(0, 0, width={"slim":.94,"regular":1,"broad":1.08}[look["body"]], yaw=yaw)
    points = [transform @ v.co for key in keys if look.get(key, "none") not in ("none", "bald")
              for mesh in meshes("parts/"+key+"/"+look[key]) for v in mesh.vertices
              if full or key != "body" or v.co.z >= 1.32]
    xmin, xmax = min(p.x for p in points), max(p.x for p in points)
    zmin, zmax = min(p.z for p in points), max(p.z for p in points)
    scale = min(width/(xmax-xmin), height/(zmax-zmin))
    avatar(look, x-scale*(xmin+xmax)/2, z-scale*(zmin+zmax)/2, scale, yaw, only=None if full else keys)

def atlas():
    sheet=catalog["thumbnails"]
    cols,rows=sheet["columns"],sheet["rows"]
    setup(cols,rows)
    tile(cols/2,rows/2,cols,rows,"#D9DDD7",4)
    for i,part in enumerate(sheet["order"]):
        key,name=part.split("/")
        x,z=i%cols+.5,rows-i//cols-.5
        preset=next((look for look in catalog["presets"].values()
                     if look.get(key)==name or key=="accessories" and name in look[key]),None)
        look=dict(preset or catalog["presets"]["generic"])
        look["colors"]=dict(look["colors"])
        if key=="body":
            look.update(body=name,accessories=[])
            avatar(look,x,z,.46,12,1)
        elif key in ("hair", "facialHair"):
            look.update(hair=name if key=="hair" else "bald", facialHair=name if key=="facialHair" else "none",accessories=[])
            if name in catalog["twoToneHair"]:
                dye = next(d for d in catalog["hairColorPresets"] if d.get("stops"))
                look["colors"].update(hair=dye["hair"], hairAccent=dye["hairAccent"])
            yaw = -33 if name in ("shaved-lines","two-tone-pony") else 27
            fitted_avatar(look,x,z,.92,.92,yaw if key=="hair" else 7)
        elif key in ("eyes","brows","mouth"):
            # Show the marks alone at macro scale so users can distinguish the options.
            geometry=meshes("parts/"+part)[0]
            points=[v.co for v in geometry.vertices]
            center=(min(p.z for p in points)+max(p.z for p in points))/2
            extent=max(p.x for p in points)-min(p.x for p in points)
            tile(x,z,.98,.98,"#DFBDA7")
            place("parts/"+part,matrix(x,z,.76/extent,1,0,0,center),look["colors"])
        else:
            ob=meshes("parts/"+part)[0]
            points=[v.co for v in ob.vertices]
            low,high=min(p.z for p in points),max(p.z for p in points)
            center=(low+high)/2
            extent=max(max(p.x for p in points)-min(p.x for p in points),high-low)
            if key=="accessories" and name=="backpack":yaw=150
            elif key=="shoes":yaw=30
            else:yaw=14
            place("parts/"+part,matrix(x,z,.82/extent,1,yaw,8,center),look["colors"])
    render(cols,rows,112,args.public/"parts/thumbnails.webp")

def parity(suit=False):
    w,h=10.48,13.72
    setup(w,h)
    tile(w/2,h/2,w,h,"#D0D7D0",2)
    label("Clean-room wardrobe" if suit else "Office wardrobe",.15,h-.43,.51,bold=True)
    label("20 original roles  /  left   original     right   modular",.18,h-.72,.20)
    roles=list(catalog["presets"].items())
    for i,(role,look) in enumerate(roles):
        x=.15+2.57*(i%4)
        top=h-.95-2.53*(i//4)
        base=top-2.16
        tile(x+1.235,top-1.21,2.47,2.43,"#E5E6DE",1.5)
        before=matrix(x+.67,base,1,1,18,3)
        place("original/"+role+("-suit" if suit else ""),before,{})
        avatar(look,x+1.81,base,1,18,suit=suit)
        label(role.replace("-"," "),x+1.235,top-2.34,.22,align="CENTER",bold=True)
    render(w,h,122,args.screenshots/("bd-suit-parity.png" if suit else "bd-preset-parity.png"))

def random_sheet():
    w,h=9.92,7.95
    setup(w,h)
    tile(w/2,h/2,w,h,"#CBD6D2",2)
    label("Character study",.24,h-.48,.52,bold=True)
    label("12 combinations from the shared wardrobe",.25,h-.80,.22)
    rng=random.Random(1205)
    looks=list(catalog["presets"].values())
    for i in range(12):
        x=.18+(i%4)*2.41
        top=h-1.05-(i//4)*2.24
        tile(x+1.14,top-1.075,2.28,2.14,("#DFE1D8","#D6DDD8","#E7E1D7","#DEDEDC")[i%4])
        look={key:rng.choice(values) for key,values in catalog["parts"].items() if key!="accessories"}
        look["accessories"]=[rng.choice(catalog["parts"]["accessories"])]
        look["colors"]={key:rng.choice(looks)["colors"][key] for key in COLORS}
        look["colors"]["hairAccent"]=look["colors"]["topAccent"]
        avatar(look,x+1.14,top-2.06,.96,(-22,20,7,29)[i%4])
        for n,key in enumerate(("top","bottom","topAccent")):
            tile(x+.18,top-.20-n*.12,.072,.072,look["colors"][key],.5)
    render(w,h,145,args.screenshots/"bd-random-lineup.png")

def hair_lineup():
    columns = 3
    rows = (len(HAIR)+columns-1)//columns
    cell_w, cell_h = 3.65, 1.58
    w, h = columns*cell_w+.34, rows*cell_h+1.94
    setup(w,h)
    tile(w/2,h/2,w,h,"#CBD4CF",3)
    label("Office hair collection",.18,h-.44,.49,bold=True)
    label("Each style shown in three skin tones, front and three-quarter views",.20,h-.73,.22)
    label("Office scale   /   50 px",.20,.72,.22,bold=True)
    tile(w/2,.35,w-.40,.57,"#E5E5DD",2)
    pp = 148
    skin_tones = ("#F7DEC9","#B58060","#593A2C")
    for i, style in enumerate(HAIR):
        left, top = .17+cell_w*(i%columns), h-.87-cell_h*(i//columns)
        tile(left+cell_w/2,top-cell_h/2,cell_w-.07,cell_h-.07,"#E5E5DD",2)
        look = {**catalog["presets"]["generic"],"hair":style,
                "facialHair":"beard" if style=="man-bun" else "none","accessories":[]}
        colors = dict(look["colors"])
        if style in catalog["twoToneHair"]:
            dye = next(d for d in catalog["hairColorPresets"] if d.get("stops"))
            colors.update(hair=dye["hair"],hairAccent=dye["hairAccent"])
        for j,(skin,yaw) in enumerate(zip(skin_tones,(0,28,-56))):
            fitted_avatar({**look,"colors":{**colors,"skin":skin}},left+cell_w*(j+.5)/3,top-.67,1.08,1.09,yaw)
        caption = style.replace("-"," ").title() + (" + Beard" if style=="man-bun" else "")
        label(caption,left+cell_w/2,top-1.46,.24,align="CENTER",bold=True)
        strip_x = .20 + (w-.40)*(i+.5)/len(HAIR)
        fitted_avatar({**look,"colors":colors},strip_x,.41,.58,50/pp,22,full=True)
        label(style.replace("-"," "),strip_x,.13,.115,align="CENTER")
    render(w,h,pp,args.screenshots/"bj-hair-lineup.png")

def bold_random():
    w,h=9.92,8.7
    setup(w,h)
    tile(w/2,h/2,w,h,"#CBD4CF",3)
    label("Office wardrobe",.24,h-.46,.51,bold=True)
    label("Twelve seeded combinations of hair, facial hair, dyes and accessories",.25,h-.77,.22)
    rng = random.Random(2912)
    styles = rng.sample(HAIR,12)
    accessories = list(ACCESSORIES)
    rng.shuffle(accessories)
    presets = list(catalog["presets"].values())
    for i,style in enumerate(styles):
        left,top=.18+(i%4)*2.40,h-.94-(i//4)*2.53
        tile(left+1.17,top-1.24,2.31,2.45,("#E5E5DD","#DDE3DD")[i%2],2)
        look = {key:rng.choice(values) for key,values in catalog["parts"].items() if key!="accessories"}
        look["hair"] = style
        look["accessories"] = [accessories[i]] if i<len(accessories) else []
        colors = {key:rng.choice(presets)["colors"][key] for key in COLORS}
        dye = rng.choice(catalog["hairColorPresets"])
        colors.update(hair=dye["hair"],hairAccent=dye["hairAccent"],skin=rng.choice(("#F7DEC9","#D29F7C","#966748","#593A2C")))
        look["colors"] = colors
        avatar(look,left+1.17,top-2.14,.86,(-20,25,7,32)[i%4])
        label(style.replace("-"," ").title(),left+1.17,top-2.39,.22,align="CENTER",bold=True)
    render(w,h,145,args.screenshots/"bj-random.png")

for mode in args.modes:
    {"atlas":atlas,"parity":parity,"random":random_sheet,"suit":lambda:parity(True),
     "bj-hair":hair_lineup,"bj-random":bold_random}[mode]()
