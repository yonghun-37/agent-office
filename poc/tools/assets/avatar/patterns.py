"""Part names for the local, original 20-role tailoring kit."""

from bold import ACCESSORIES, FACIAL_HAIR, HAIR

# Role, office haircut, jacket, trousers, shoes, additional accessories.
WARDROBE = [
    ("leader", "bob", "blazer", "slacks", "loafers", []),
    ("steward", "side-part", "overshirt", "straight", "loafers", ["square-glasses"]),
    ("query", "pixie", "shirt", "wide", "sneakers", []),
    ("research", "combed", "cardigan", "straight", "loafers", ["round-glasses"]),
    ("structure", "ponytail", "knit", "wide", "loafers", []),
    ("spc", "swept", "v-neck", "straight", "loafers", ["round-glasses"]),
    ("equipment", "buzz", "vest", "straight", "loafers", ["square-glasses"]),
    ("qa", "low-ties", "work-shirt", "straight", "loafers", ["tablet-holster"]),
    ("junior", "fringe", "zip-hoodie", "straight", "loafers", []),
    ("senior", "grey-bun", "button-cardigan", "straight", "loafers", ["round-glasses"]),
    ("infra", "undercut", "mockneck", "straight", "loafers", ["headset"]),
    ("generic", "short", "jacket", "straight", "loafers", []),
    ("process", "cropped", "rolled-shirt", "wide", "sneakers", ["safety-glasses"]),
    ("packaging", "blunt-bob", "esd-smock", "straight", "loafers", ["clean-cap"]),
    ("data-scientist", "curly", "hoodie", "straight", "loafers", ["headphones"]),
    ("manager", "bun", "scarf-blazer", "straight", "loafers", []),
    ("intern", "pigtails", "crewneck", "straight", "loafers", ["backpack"]),
    ("reliability", "long-straight", "lab-coat", "straight", "loafers", ["round-glasses"]),
    ("maintenance", "crew-cut", "coveralls", "straight", "boots", ["tool-belt", "cap"]),
    ("customer-quality", "silver-part", "suit-jacket", "straight", "loafers", ["square-glasses"]),
]
EYE = dict(zip(("leader","steward","query","research","structure"), ("bright","narrow","wide","soft","round")))
BROW = dict(zip(EYE, ("arched","low","raised","gentle","straight")))
# Colour of the original accessory surface before adding user tints.
ACCENT = {"square-glasses":"68675E", "round-glasses":"534949", "safety-glasses":"527C81",
          "tablet-holster":"485865", "headset":"596671", "headphones":"CEAA78", "clean-cap":"D6E9E0",
          "backpack":"A95D47", "tool-belt":"645247", "cap":"A58E68", "beanie":"BD715C"}
WIDTH = {"process":"broad", "data-scientist":"broad","intern":"slim","reliability":"slim","maintenance":"broad"}

HAIR_COLORS = [
    dict(id="neon-green", label="형광 초록", hair="#83EF32", hairAccent="#138B68"),
    dict(id="pink", label="핑크", hair="#F55F9A", hairAccent="#902965"),
    dict(id="blue", label="파랑", hair="#397EE8", hairAccent="#63D4EE"),
    dict(id="bleached-blond", label="탈색 금발", hair="#F3DBA5", hairAccent="#C39665"),
    dict(id="silver", label="은발", hair="#C5CBD8", hairAccent="#7B85A0"),
    dict(id="rainbow", label="무지개 그라데이션", hair="#FF4D9D", hairAccent="#45D9F5",
         stops=["#FF9040", "#FFE15A", "#65DF7F"]),
]

def make_catalog(first, second):
    parts = {"body":["slim","regular","broad"],"eyes":list(EYE.values()),"brows":list(BROW.values()),
             "mouth":["smile","calm","grin"],"hair":[],"facialHair":["none", *FACIAL_HAIR],
             "top":[],"bottom":["slacks","straight","wide","tapered"],
             "shoes":["loafers","sneakers","boots"],"accessories":[*ACCENT, "lanyard", *ACCESSORIES]}
    presets = {}
    for role, hair, top, bottom, shoes, accessories in WARDROBE:
        if role in first.PEOPLE:
            face, palette = role, first.PEOPLE[role]
        else:
            face, _, _, palette = second.EXTRAS[role]
        outer,pants,hair_color,skin,accent,shoe = palette
        accessory = ACCENT[accessories[0]] if accessories else accent
        selected = list(accessories)
        if role not in ("data-scientist","customer-quality"):
            selected.append("lanyard")
        presets[role] = dict(body=WIDTH.get(role,"regular"), eyes=EYE[face], brows=BROW[face], mouth="smile",
            hair=hair,facialHair="none",top=top,bottom=bottom,shoes=shoes,accessories=selected,
            colors={k:'#'+v for k,v in dict(skin=skin,hair=hair_color,hairAccent=accent,top=outer,topAccent=accent,
                    bottom=pants,shoes=shoe,accessory=accessory).items()})
        parts["hair"].append(hair)
        parts["top"].append(top)
    parts["hair"].extend(["braids","bald",*HAIR])
    order = [f"{category}/{name}" for category, options in parts.items() for name in options]
    # Inner crown shared by the two closed hats, measured on the packed head rig.
    hat = dict(accessories=["pom-beanie", "bucket-hat"], brim=1.77, width=.355, depth=.305, rise=.035)
    return dict(parts=parts,presets=presets,twoToneHair=["two-tone-pony"],hairColorPresets=HAIR_COLORS,hairUnderHat=hat,
                thumbnails=dict(columns=9,rows=(len(order)+8)//9,order=order))
