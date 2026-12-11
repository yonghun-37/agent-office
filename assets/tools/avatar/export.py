"""Blender 4.5: cut the original kit patterns before mesh baking, preserving joint weights."""
import argparse
import json
import os
import sys
from collections import defaultdict
from math import cos, pi, sin
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("raw", type=Path)
parser.add_argument("--kit", type=Path, default=os.environ.get("CHARACTER_KIT"))
args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
sys.path[:0] = [str(HERE), str(args.kit / "scripts")]
import forms
import people as first
import people_v2 as second
import wardrobe_an as prod
from bold import bold_parts
from patterns import ACCENT, WARDROBE, make_catalog
from rig_v2 import body_z, skeleton

catalog = make_catalog(first, second)
catalog["suits"] = {top: {"overlay": top, "shell": "#"+prod.CLEAN_FABRICS.get(role,(first.HOOD,))[0]}
                    for role, _, top, *_ in WARDROBE}
parts = {}
class Piece(forms.Fabric):
    def __init__(self):
        super().__init__()
        self.slots = []
    def append(self, loops, color, weights, closed, caps, bone, slot, head):
        before = len(self.faces)
        self.bone = bone
        factor = .94 if head else 1
        coords = [[(x*factor,y*factor,body_z(z)) for x,y,z in row] for row in loops]
        super().rings(coords,"FFFFFF" if slot else color,weights,closed,caps)
        self.slots.extend([slot] * (len(self.faces)-before))


# Tailoring adjusts seam shape and production colours before forwarding to Fabric.rings.
# Capture that final sewing operation with the same weights and coordinate transform.
def capture(f, loops, color, weights=None, closed=True, caps=True):
    phase, look, key = f.phase, catalog["presets"][f.key], f.key
    outer, pants, dye, skin, accent, shoe = f.palette
    zmin=min(p[2] for row in loops for p in row)
    zmax=max(p[2] for row in loops for p in row)
    head=phase in ("head","hair","head-details","custom-hair","custom-hat","custom-mouth","suit-piping")
    group, slot = "top", None
    if f.suit:
        if phase == "head" and color in (first.INK,"FFF5DE",dye,"534949","68675E"):
            return  # User eyes, brows and glasses go into the sealed hood at assembly.
        if color == "405C60" or phase in ("suit-cut","suit-piping"):
            group = "uniform"
        else:
            group = "suit"
        if color == skin: slot = "skin"
        elif color == accent: slot = "topAccent"
        elif color in (first.HOOD,prod.CLEAN_FABRICS.get(f.key,("",))[0]): slot = "shell"
    elif phase == "head":
        if color in (first.INK,"FFF5DE"):
            group="eyes"
        elif color == dye:
            group,slot="brows","hair"
        elif color in ("534949","68675E"):
            group,slot=("acc/round-glasses" if color == "534949" else "acc/square-glasses"),"accessory"
        elif 1.57 < zmin and zmax < 1.625:
            group="mouth"
        else:
            group,slot="body","skin"
    elif phase == "hair":
        if key=="infra" and color not in (dye,"43404A"):
            group="acc/headset"
            slot="accessory" if color=="596671" else None
        else:
            group,slot="hair","hair"
    elif phase=="head-details":
        a = {"process":"safety-glasses","packaging":"clean-cap","maintenance":"cap"}
        if key=="data-scientist" and color!=dye:
            a[key]="headphones"
        if key in a:
            group="acc/"+a[key]
            slot="accessory" if color==ACCENT[a[key]] else None
        else:
            group,slot="hair","hair" if color in (dye,"B2ACA3") else None
    elif phase=="garment":
        if weights and any(isinstance(w,str) and w.startswith("Shin.") for w in weights):
            group,slot="bottom","bottom"
        elif f.bone.startswith("Foot.") and not weights:
            group,slot="shoes","shoes" if color==shoe else None
        elif f.bone in ("Hips","Thigh.L","Thigh.R") and not weights:
            group,slot="bottom","bottom" if color==pants else None
        elif color==skin:
            # Rolled sleeves include their own exposed forearm extension.
            group,slot=("top" if f.bone.startswith("Forearm.") else "body"),"skin"
        elif f.bone=="Spine" and color in (accent,"8D9693","F3EEE1","BEB18D","929995"):
            group="acc/lanyard"
            slot={"8D9693":"accessory",accent:"topAccent"}.get(color)
        else:
            slot="top" if color==outer else ("topAccent" if color==accent else None)
    elif phase=="details":
        if key=="intern":
            group,slot="acc/backpack","accessory" if color==ACCENT["backpack"] else None
        elif key=="qa" and f.bone=="Thigh.L":
            group,slot="acc/tablet-holster","accessory" if color==ACCENT["tablet-holster"] else None
        elif key=="maintenance" and zmax < .994:
            group,slot="acc/tool-belt","accessory" if color==ACCENT["tool-belt"] else None
        else:
            slot="top" if color==outer else ("topAccent" if color==accent else None)
    else:
        group,slot={"custom-hair":("hair","hair"),"custom-hat":("acc/beanie","accessory"),
                    "custom-mouth":("mouth",None)}[phase]
    f.pieces[group].append(loops,color,weights,closed,caps,f.bone,slot,head)
    # Tailoring.rings counts new faces for its own legacy mesh. It is unused here.

class PatternSink(forms.Fabric):
    # Tailoring.rings calls super after applying the kit's fit and colour corrections.
    rings = capture

class ModularTailoring(second.Tailoring, PatternSink):
    """Run the original pattern operations into separate, named pieces."""

def cut(key, suit=False):
    if key in first.PEOPLE:
        face, block, badge, palette = key,key,None,first.PEOPLE[key]
    else:
        face, block, badge, palette = second.EXTRAS[key]
    f=ModularTailoring(key,suit,palette)
    f.pieces=defaultdict(Piece)
    f.phase="garment"
    first.clothes(f,block,suit,3,palette,badge,underlayer_end=1.045 if key in ("manager","customer-quality") else .812)
    if not suit:
        f.phase="details"
        if key in prod.ROLES:
            f.region="details"
            prod.office(f,key)
        elif key in second.EXTRAS:
            second.clothing_details(f,key)
    if suit and key in prod.ROLES:
        f.phase="suit-cut"
        f.region="details"
        prod.coverall(f)
    f.phase="head"
    f.region="face"
    def wig(f, face, rev, suit):
        f.phase="hair"
        if key in second.HAIR: second.coiffure(f,key)
        else: first.hairpiece(f,face,rev,suit)
        f.phase="head"
    first.head(f,face,suit,3,palette,wig)
    if key in prod.ROLES and not suit:
        f.phase="head-details"
        prod.hair_details(f,key)
    if suit and key in prod.ROLES:
        f.phase="suit-piping"
        prod.cleanroom(f)
    return f

def variant(source, transform):
    import copy
    result=copy.copy(source)
    result.points=[transform(x,y,z) for x,y,z in source.points]
    return result

for role,hair,top,bottom,shoe,acc in WARDROBE:
    parts["uniform/"+top]=cut(role,True).pieces["uniform"]
    f=cut(role)
    p=f.pieces
    look=catalog["presets"][role]
    # A woven side-seam tab makes the chosen accent visible even without an ID lanyard.
    tab=[[prod.surface(x,z,.025) for x in (.204,.215,.225,.235)]
         for z in (.950,.953,.962,.965)]
    p["top"].append(tab,f.palette[4],None,False,False,"Spine","topAccent",False)
    for category in ("eyes","brows","hair","top","bottom","shoes","mouth"):
        parts.setdefault(f"{category}/{look[category]}",p[category])
    for group, piece in p.items():
        if group.startswith("acc/"):
            parts.setdefault("accessories/"+group.split("/")[1],piece)
    if role=="generic":
        body=p["body"]
    if role=="generic":
        # Centered braids follow the back of the head and hang beside the shoulders.
        f.phase="custom-hair"
        for s in (-1,1):
            for j in range(8):
                f.oval((s*(.301+.023*sin(j*pi/2)),.210+.010*cos(j*pi/2),1.80-.061*j),
                       (.103-.006*j,.101-.006*j,.091-.003*j),f.palette[2],14,7,s*.25*(-1)**j)
        parts["hair/braids"]=p["hair"]
        # The base short cut is a separate mesh with the same original scalp, without plaits.
        parts["hair/short"]=cut(role).pieces["hair"]
        f.phase="custom-hat"
        f.loft([(1.935,0,0,.423,.372),(1.968,0,0,.434,.380),(2.044,0,.004,.414,.360),
                (2.145,0,.022,.333,.294),(2.222,0,.047,.201,.173),(2.246,0,.059,.041,.042)],"BD715C",32)
        f.loft([(1.937,0,0,.428,.376),(1.950,0,0,.440,.385),(2.005,0,.002,.435,.380),
                (2.020,0,.003,.424,.372)],"BD715C",36)
        for j in range(32):
            a=j*2*pi/32
            f.stroke([(.438*sin(a),-.385*cos(a),1.950),(.437*sin(a),-.382*cos(a),2.003)],
                     "BD715C",.0045)
        parts["accessories/beanie"]=p["acc/beanie"]

suit=cut("generic",True).pieces["suit"]
for width, factor in (("slim",.976),("regular",1),("broad",1.026)):
    # Only the lower jaw changes locally. All three bodies share head, wrist and foot anchors.
    def fit(x,y,z):
        t=max(0,1-abs(z-1.49)/.19)
        return x*(1+(factor-1)*t),y,z
    parts["body/"+width]=variant(body,fit)
    parts["body/"+width+"-suit"]=variant(suit,fit)
mouth=parts["mouth/smile"]
for name, lift in (("calm",.23),("grin",1.36)):
    mid=body_z(1.594)
    parts["mouth/"+name]=variant(mouth,lambda x,y,z:(x*(.85 if name=="calm" else 1.08), y-.001, mid+(z-mid)*lift))
# Taper both hems toward their own ankle, preserving the waistband and bind position.
def taper(x,y,z):
    t=max(0,min(1,(.53-z)/.37))
    center=.151 if x>0 else -.151
    return center+(x-center)*(1-.10*t),y*(1-.09*t),z
parts["bottom/tapered"]=variant(parts["bottom/straight"],taper)
# A welt, upper and elastic gore distinguish the ankle boot from the loafer.
boot=parts["shoes/boots"]
for s,side in [(-1,"R"),(1,"L")]:
    boot.bone="Foot."+side
    boot.append([[(s*.153+rx*sin(2*pi*i/18),-.003-ry*cos(2*pi*i/18),z) for i in range(18)]
               for z,rx,ry in ((.118,.110,.136),(.148,.115,.125),(.177,.111,.117),(.204,.106,.112))],
               "5A5147",None,True,True,boot.bone,"shoes",False)

def export(name, piece):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig=skeleton()
    obj=piece.bake(name.split("/")[-1],rig)
    obj.data.materials[0].name="trim"
    indexes={}
    for slot in dict.fromkeys(piece.slots):
        if slot is None:continue
        mat=bpy.data.materials.new(slot)
        mat.diffuse_color=(1,1,1,1)
        mat.use_nodes=True
        shader=mat.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value=(1,1,1,1)
        shader.inputs["Roughness"].default_value=.81
        indexes[slot]=len(obj.data.materials)
        obj.data.materials.append(mat)
    obj.data.polygons.foreach_set("material_index",[indexes.get(s,0) for s in piece.slots])
    path=args.raw/(name+".glb")
    path.parent.mkdir(parents=True,exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(path),export_format="GLB",export_animations=False,
        export_yup=True,export_materials="EXPORT",export_def_bones=False,export_vertex_color="MATERIAL",
        export_all_vertex_colors=False,export_cameras=False,export_lights=False)

from seasons import seasonal_parts
parts.update(bold_parts(Piece))
seasonal_parts(parts, catalog, Piece, prod.surface)
for name in sorted(parts):
    assert parts[name].faces,name
    export(name,parts[name])
(args.raw/"avatar-catalog.json").write_text(json.dumps(catalog,indent=2)+"\n")
