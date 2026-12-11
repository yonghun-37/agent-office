"""Seasonal pattern variations sewn into the same 19-joint office rig."""
from copy import deepcopy
from math import cos, pi, sin

TOPS = {"spring-cardigan": "cardigan", "summer-polo": "shirt",
        "autumn-vest": "vest", "winter-fairisle": "knit"}


def seasonal_parts(parts, catalog, piece_factory, surface):
    for name, base in TOPS.items():
        garment = deepcopy(parts["top/"+base])
        for i, face in enumerate(garment.faces):
            # The polo's lower sleeve becomes bare forearm; retain its elbow weights.
            if name == "summer-polo":
                verts = [garment.points[v] for v in face]
                if all(abs(x) > .26 for x, _, _ in verts) and sum(p[2] for p in verts)/len(verts) < 1.04:
                    garment.slots[i] = "skin"
        # Applied knit diamonds, contrasting button placket, or short polo collar.
        centers = {"winter-fairisle": [(i*.047,1.215) for i in range(-4,5)],
                   "autumn-vest": [(0,1.13),(.047,1.16),(-.047,1.16)],
                   "summer-polo": [(0,1.24),(0,1.27)],
                   "spring-cardigan": [(0, .98+i*.066) for i in range(5)]}[name]
        w,h = (.019,.025) if name in ("autumn-vest","winter-fairisle") else (.009,.010)
        for x,z in centers:
            rows = [[surface(x+dx,z+dy,.035) for dx in (-width,width)]
                    for dy,width in ((-h,.001),(0,w),(h,.001))]
            garment.append(rows,"F7EACF",None,False,False,"Spine","topAccent",False)
        parts["top/"+name] = garment
        catalog["suits"][name] = catalog["suits"][base]
        catalog["parts"]["top"].append(name)

    from forms import Fabric
    class Headwear(Fabric):
        def __init__(self):
            self.part = piece_factory()
        def rings(self, loops, color, weights=None, closed=True, caps=True):
            self.part.append(loops,color,weights,closed,caps,"Head",
                             "accessory" if color=="accessory" else None,True)

    hat = Headwear()
    hat.loft([(1.96,0,0,.43,.38),(2.045,0,0,.43,.38),(2.19,.032,.01,.32,.29),
              (2.28,.14,.01,.17,.16),(2.23,.30,0,.09,.09),(2.14,.375,0,.025,.025)],"A84B47",28)
    hat.loft([(1.938,0,0,.414,.362),(1.954,0,0,.441,.39),(2.024,0,0,.44,.388),
              (2.04,0,0,.42,.37)],"F1E5CF",28)
    hat.oval((.38,0,2.12),(.069,.068,.072),"F2E7D2")
    hat.oval((-.18,-.35,2.01),(.022,.016,.022),"accessory")
    band = Headwear()
    band.stroke([(.409*cos(i*pi/24),.012,1.80+.396*sin(i*pi/24)) for i in range(25)],
                "accessory",.023,10)
    for s in (-1,1):
        band.stroke([(s*.25,0,2.10),(s*.29,0,2.22),(s*.36,0,2.29),(s*.37,0,2.38)],
                    "976A49",[.037,.033,.025,.014],9)
        band.stroke([(s*.30,0,2.225),(s*.245,0,2.28),(s*.24,0,2.315)],"976A49",[.026,.019,.011],9)
    for name, obj in (("santa-hat",hat),("reindeer-band",band)):
        parts["accessories/"+name] = obj.part
        catalog["parts"]["accessories"].append(name)
    catalog["hairUnderHat"]["accessories"].append("santa-hat")
    sheet = catalog["thumbnails"]
    sheet["order"].extend(["top/"+name for name in TOPS]+["accessories/santa-hat","accessories/reindeer-band"])
    sheet["rows"] = (len(sheet["order"])+sheet["columns"]-1)//sheet["columns"]
