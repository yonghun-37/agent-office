"""Headwear patterns in the original kit coordinates (+Z up, -Y forward)."""
from math import cos, pi, sin

TAU = 2 * pi
HAIR = ("mohawk", "punk-spikes", "long-dreads", "dread-bun", "afro", "cornrows",
        "box-braids", "space-buns", "high-pigtails", "two-tone-pony", "pompadour",
        "man-bun", "hime", "wolf-cut", "shaved-lines")
FACIAL_HAIR = ("moustache", "beard", "sideburns", "goatee")
ACCESSORIES = ("pom-beanie", "bucket-hat", "bandana", "earrings", "oversize-headphones",
               "round-sunglasses")
H, A = "hair", "accessory"


def skin_radii(z):
    from people import FACE
    for (z0, w0, d0), (z1, w1, d1) in zip(FACE, (*FACE[1:], (2.17, .003, .003))):
        if z <= z1:
            q = max(0, (z-z0)/(z1-z0))
            return w0+(w1-w0)*q, d0+(d1-d0)*q
    return .003, .003


def surface(a, z, pad=0):
    # Match the superellipse used for the face, including its broad temples.
    w, d = skin_radii(z)
    def power(v):
        return (1 if v >= 0 else -1) * abs(v)**.834
    return ((w+pad)*power(sin(a)), -(d+pad)*power(cos(a)), z)


def scalp(f, forehead=1.985, nape=1.74, volume=.02, crown=.025, edge=None, flutes=0):
    loops = []
    for j in range(10):
        t = .012+.988*j/9
        row = []
        for i in range(40):
            a = TAU*i/40
            low = edge(a) if edge else nape+(forehead-nape)*max(0, cos(a))**1.65
            z = 2.17-(2.17-low)*(1-cos(pi*t/2))
            pad = (.009+volume+flutes*cos(10*a+t))*sin(pi*t/2)
            x, y, z = surface(a,z,pad)
            row.append((x,y,z+crown*cos(pi*t/2)))
        loops.append(row)
    loops.append([(x*.94,y*.94,z+.004) for x,y,z in loops[-1]])
    f.rings(loops,H,caps=False)


def gathered_bun(f, x, y, z, w, d, h, turns=8):
    # Spiral fluting breaks a round bun into coiled tresses, in one mesh shell.
    rows = []
    for j in range(10):
        v = -1.55+3.10*j/9
        row = []
        for i in range(32):
            a = TAU*i/32
            r = cos(v)*(1+.065*cos(turns*a+2.8*v))
            row.append((x+w*r*sin(a), y-d*r*cos(a), z+h*sin(v)))
        rows.append(row)
    f.rings(rows,H)


def mohawk(f):
    # A narrow crest leaves both sides of the head bare. Pointed blades overlap
    # at the roots and fan back across the crown like a single continuous fin.
    for i in range(7):
        a = -.99+.335*i
        y, z = .33*sin(a), 1.81+.36*cos(a)
        rise = .212+.040*cos(a)
        f.loft([(z-.025,0,y,.088,.095), (z+.035,0,y+.008,.079,.102),
                (z+rise*.64,0,y+.055+.024*sin(a),.041,.064),
                (z+rise,.006*sin(i),y+.106+.050*sin(a),.005,.009)], H, 10)


def punk_spikes(f):
    scalp(f,1.969,1.775)
    # Liberty spikes radiate around the head with room between their tips.
    for level, count, phase in ((.42,3,.24),(1.10,7,.02)):
        for i in range(count):
            a = TAU*i/count+phase
            x, y = .39*sin(level)*sin(a), -.34*sin(level)*cos(a)
            z = 1.805+.395*cos(level)
            reach = .205+.032*cos(3*a+.45)
            dx,dy,dz = reach*sin(level)*sin(a), -reach*sin(level)*cos(a), reach*cos(level)
            f.stroke([(x*.93,y*.93,z-.04),(x,y,z),(x+.50*dx,y+.50*dy,z+.55*dz),
                      (x+dx,y+dy,z+dz)],H,[.084,.105,.062,.005],9)


def long_dreads(f):
    scalp(f,2.004,1.76,.021,.027,flutes=.008)
    for i in range(9):
        a = .91+(TAU-1.96)*i/8
        end = 1.121+.085*cos(i*2.15)
        points = []
        for t in (0,.12,.27,.45,.64,.82,.95,1):
            b = a+.32*(1-t)+.13*sin(t*6.4+i)
            r = .37+.70*sin(min(3.9*t,pi/2))+.07*sin(t*6.1+i)
            points.append((.408*r*sin(b)-.057*t, -.374*r*cos(b)+.020*t,
                           2.146+(end-2.146)*t))
        f.stroke(points,H,[.053,.074,.083,.079,.070,.065,.050,.028],10)
    # The two longest locs sweep across the crown from a side part, pass the
    # left temple, then fall forward over the jacket rather than into the sleeve.
    for behind in (0,1):
        path = [(.192,-.153,2.106),(.115,-.218,2.128),(-.040,-.271,2.099),
                (-.183,-.290,2.034),(-.297,-.259,1.962),(-.390,-.221,1.827),
                (-.415,-.186,1.643),(-.375,-.190,1.459),(-.324,-.223,1.309),
                (-.274,-.251,1.143),(-.294,-.233,1.056)]
        points = [(x-.036*behind,y+.112*behind,z+.047*behind) for x,y,z in path]
        f.stroke(points,H,[.030,.057,.067,.067,.067,.076,.079,.074,.064,.048,.031],11)
        if not behind:
            x,y,z = points[-2]
            f.loft([(z-.020,x+.005,y,.050,.049),(z+.023,x-.005,y,.055,.053)],
                   "D2AC70",12)


def dread_bun(f):
    scalp(f,2.0,1.735,.021,.016)
    # Rope sections converge toward the back crown and fold into a high bundle.
    for i in range(9):
        a = TAU*i/9
        low = 1.785+.174*max(0,cos(a))
        pts = []
        for j in range(8):
            t = j/7
            x,y,z = surface(a+.16*t, low+(2.145-low)*sin(t*pi/2), .028)
            pts.append((x*(1-.24*t), y+.145*t, z+.046*t))
        f.stroke(pts,H,[.017,.041,.047,.045,.044,.043,.045,.041],8)
    gathered_bun(f,-.028,.155,2.205,.208,.178,.142,7)
    for i in range(4):
        a = i*TAU/4
        f.oval((.122*sin(a),.16-.117*cos(a),2.20),(.072,.073,.131),H,10,6,.55*sin(a))


def afro(f):
    # A single scalloped surface gives the broad cloud silhouette and catches
    # soft light between curls without a solid central ball showing through.
    rows = []
    for j in range(24):
        t = .008+.992*j/23
        row = []
        for i in range(72):
            a = TAU*i/72
            edge = 2.27-.65*max(0,cos(a))**1.8
            v = t*edge
            ripple = (cos(12*a+2.3*sin(7*v))*sin(9*v+1.5*sin(5*a))+
                      .55*cos(16*a-9*v))*.023*sin(v)**.55
            row.append(((.55+ripple)*sin(v)*sin(a),
                        .012-(.454+ripple)*sin(v)*cos(a),
                        1.947+(.404+ripple)*cos(v)))
        rows.append(row)
    rows.extend([[(x*.93,y*.93,z-.018) for x,y,z in rows[-1]],
                 [(x*.68,y*.68,z+.014) for x,y,z in rows[-1]]])
    f.rings(rows,H,caps=False)


def cornrows(f):
    # Each exposed scalp part runs continuously from the hairline to the nape.
    # Closely spaced interlocking relief travels down the braid itself.
    for i in range(-3,4):
        h = i*.240
        w = (1-h*h)**.5
        pts = []
        for j in range(23):
            a = -1.29+3.26*j/22
            z = 1.80+.387*w*cos(a)
            # Project the parallel tracks out onto the same kit skull profile.
            rawx,rawy = .40*(h+.034*sin(a*1.8)*w), .35*w*sin(a)
            r,d = skin_radii(z)
            scale = max(1,((abs(rawx)/r)**2.4+(abs(rawy)/d)**2.4)**(-1/2.4))
            pts.append((rawx*scale,rawy*scale,z))
        f.stroke(pts,H,[.022+.013*(j%2)+.006*sin(pi*j/22) for j in range(23)],8)
    for i in (-1,0,1):
        x = i*.091
        f.stroke([(x,.317,1.696),(x+.010,.345,1.626),(x,.335,1.518),
                  (x+.020,.308,1.462)],H,[.036,.041,.030,.011],8)


def box_braids(f):
    # Individually fitted root sections leave the avatar's own scalp visible
    # along the centre part and between the square sections on each side.
    sectors = 12
    for sector in range(sectors):
        for start,stop in ((.026,.491),(.520,.751),(.784,1.0)):
            patch = []
            for j in range(4):
                t = start+(stop-start)*j/3
                row = []
                for k in range(5):
                    u = .047+.906*k/4
                    a = TAU*(sector+u)/sectors
                    hem = 1.748+.247*max(0,cos(a))**1.8
                    z = 2.164-(2.164-hem)*(1-cos(t*pi/2))
                    relief = .011+.018*sin(pi*j/3)*sin(pi*k/4)
                    x,y,z = surface(a,z,relief*sin(t*pi/2))
                    row.append((x,y,z+.010*cos(t*pi/2)))
                patch.append(row)
            f.rings(patch,H,closed=False,caps=False)
    # Lobed, twisting sections catch alternating highlights along the long
    # straight plaits. They narrow gently at the waist below the jacket pockets.
    for i in range(12):
        a = .99+(TAU-1.98)*i/11
        end = .923+.044*cos(2.31*i)
        rows = []
        for j in range(22):
            t = j/21
            r = .72+.37*sin(min(6*t,pi/2))-.09*max(0,t-.40)
            b = a+.033*sin(pi*t)*cos(i)
            x,y = .402*r*sin(b),-.377*r*cos(b)
            z = 2.066+(end-2.066)*t
            w = .039*(1-.18*t)*min(1,(1.024-t)*9)
            row = []
            for k in range(8):
                u = TAU*k/8
                twist = w*(1+.39*cos(3*u+2.68*j))
                row.append((x+twist*sin(u),y-twist*cos(u),z))
            rows.append(row)
        f.rings(rows,H)


def space_buns(f):
    scalp(f,1.975,1.711,.027,.031,flutes=.008)
    for s in (-1,1):
        gathered_bun(f,s*.337,.055,2.133,.167,.151,.150,6)
        f.stroke([(s*.291,-.214,1.984),(s*.343,-.216,1.910),
                  (s*.353,-.203,1.824),(s*.329,-.212,1.794)],H,
                 [.039,.040,.023,.003],8)


def high_pigtails(f):
    scalp(f,1.96,1.708,.024,.026,flutes=.006)
    for s in (-1,1):
        f.oval((s*.326,.056,2.052),(.062,.079,.072),"B58F66",12,6)
        f.loft([(1.445,s*.478,.096,.009,.011),(1.507,s*.515,.095,.046,.047),
                (1.626,s*.536,.106,.086,.080),(1.800,s*.517,.117,.110,.099),
                (1.956,s*.483,.098,.114,.113),(2.064,s*.432,.084,.095,.101),
                (2.091,s*.382,.065,.057,.068),(2.068,s*.345,.057,.034,.054)],H,16)


def two_tone_pony(f):
    scalp(f,1.983,1.728,.024,.028,flutes=.006)
    # Swept forehead streak and elevated side pony both show from the front.
    f.stroke([(-.205,-.168,2.109),(-.210,-.239,2.055),(-.237,-.260,1.996),
              (-.278,-.247,1.945),(-.302,-.234,1.924)],"hairAccent",
             [.014,.041,.050,.036,.005],10)
    f.oval((.273,.208,2.106),(.087,.081,.076),"C09C69",14,7)
    f.loft([(1.384,.411,.244,.011,.014),(1.466,.445,.252,.054,.060),
            (1.603,.485,.253,.099,.103),(1.780,.497,.241,.120,.133),
            (1.943,.470,.216,.130,.141),(2.081,.415,.211,.131,.120),
            (2.157,.366,.214,.102,.098),(2.156,.306,.210,.055,.066)],
           "hairGradient",22)


def pompadour(f):
    scalp(f,2.04,1.748,.011,.016)
    # The quiff is a broad swept-back roll, widest where it projects over
    # the forehead. Longitudinal grooves reveal its comb direction.
    rows = []
    for y,z,w,h in ((-.410,2.102,.096,.038),(-.397,2.117,.209,.081),
                    (-.328,2.146,.302,.125),(-.207,2.166,.331,.130),
                    (-.042,2.168,.303,.105),(.107,2.138,.258,.073),
                    (.227,2.081,.192,.044),(.291,2.014,.099,.022)):
        row = []
        for k in range(32):
            a = TAU*k/32
            flute = .008*cos(11*a+2.4*y)
            row.append((w*sin(a)+.042*(y+.42),y,z+(h+flute)*cos(a)-.025*sin(a)))
        rows.append(row)
    f.rings(rows,H)


def man_bun(f):
    scalp(f,2.011,1.813,.012,.009,flutes=.006)
    f.oval((0,.270,2.078),(.083,.071,.070),"52434B",14,6)
    gathered_bun(f,-.016,.310,2.142,.169,.139,.115)
    for s in (-1,1):
        f.stroke([(s*.349,-.125,1.974),(s*.384,.019,1.942),
                  (s*.359,.133,1.960),(s*.272,.235,2.001),(s*.150,.275,2.065)],
                 H,[.006,.015,.019,.015,.004],8)


def hime(f):
    # Cut the back mantle and fringe from one sheet. Flat steps at each cheek
    # frame the much longer back section; the face remains fully open.
    rings = []
    for j in range(12):
        t = j/11
        row = []
        for i in range(80):
            a = (i/80-.5)*TAU
            side = abs(a)
            hem = 1.905 if side < .84 else (1.625 if side < 1.42 else 1.338)
            z = 2.194-(2.194-hem)*(1-cos(t*pi/2))
            x,y,_ = surface(a,min(2.17,max(1.790,z-.014)),.025+.010*t)
            if z > 2.16:
                x *= max(.12,(2.195-z)/.035)
                y *= max(.12,(2.195-z)/.035)
            elif z < 1.79:
                x *= 1+.046*(1.79-z)
                y += .038*(1.79-z)
            row.append((x,y,z))
        rings.append(row)
    rings.append([(x*.93,y*.93,z+.004) for x,y,z in rings[-1]])
    f.rings(rings,H,caps=False)


def wolf_cut(f):
    scalp(f,1.955,1.67,.046,.053,
          edge=lambda a:1.675+.266*max(0,cos(a))**1.3+.029*cos(7*a),flutes=.014)
    # Feathered tiers flick out to sharp points at the temples and along the nape.
    for level,count in ((0,9),(1,8)):
        for i in range(count):
            a = .91+(TAU-1.82)*i/(count-1) + .035*level
            dx,dy = sin(a),-cos(a)
            top = 1.998-.199*level
            length = .299+.027*cos(3*a)+.105*level
            rows = []
            for t,w in ((0,.075),(.22,.108),(.54,.103),(.80,.058),(1,.004)):
                r = .335+.102*sin(t*pi*.66)+.034*t*t+.033*level
                # Elliptical lock section is broad around the head, thin radially.
                rows.append([((r+.052*(1-t)*cos(k*TAU/10))*dx+w*cos(a)*sin(k*TAU/10),
                              (.86*r+.049*(1-t)*cos(k*TAU/10))*dy+w*sin(a)*sin(k*TAU/10),
                              top-length*t+.029*(1-t)*sin(k*TAU/10)) for k in range(10)])
            f.rings(rows,H)


def shaved_lines(f):
    scalp(f,1.999,1.756,.010,.008)
    # Skin-coloured clipper tracks wrap around the right temple, tracing the
    # same underlying meridians as the buzz cut so every skin tone matches.
    for shift in (0,.059):
        path = []
        for a,z in ((.73,1.957),(.93,1.932),(1.14,1.913),(1.38,1.901),
                    (1.55,1.911),(1.68,1.933),(1.88,1.924),(2.06,1.909)):
            path.append(surface(a,z-shift,.021))
        f.stroke(path,"skin",[.003,.012,.013,.013,.012,.012,.009,.002],7)


def face_point(x,z,pad=.014):
    from people import front
    return (x, front(x,z)-pad, z)


def moustache(f):
    for s in (-1,1):
        f.stroke([face_point(s*x,z,.024) for x,z in
                  ((.007,1.635),(.043,1.650),(.095,1.642),(.141,1.623),
                   (.173,1.628),(.200,1.648))],H,[.012,.030,.032,.024,.014,.002],10)


def beard(f):
    # Contoured top edge exposes the mouth. Below the kit chin the lower rim
    # converges to a small softly squared point, clear of the collar.
    rows = []
    for j in range(9):
        t = j/8
        row = []
        for i in range(37):
            a = (i/36-.5)*3.38
            side = abs(sin(a))
            top = 1.546+.163*side**2.4
            base = 1.385+.124*side**1.6
            z = top+(base-top)*t
            x,y,_ = surface(a,max(1.455,z),.015+.027*sin(t*pi))
            taper = 1-.36*t**3
            row.append((x*taper,y*taper,z))
        rows.append(row)
    rows.append([(x*.70,y*.64,z+.042) for x,y,z in rows[-1]])
    f.rings(rows,H,closed=False,caps=False)


def sideburns(f):
    for s in (-1,1):
        pts = [surface(s*a,z,.020) for a,z in
               ((1.16,1.885),(1.23,1.817),(1.25,1.751),(1.20,1.699),(1.07,1.649),(.98,1.639))]
        f.stroke(pts,H,[.029,.045,.045,.043,.029,.010],10)


def goatee(f):
    f.stroke([face_point(0,z,pad) for z,pad in ((1.559,.012),(1.535,.015),
              (1.504,.023),(1.461,.022),(1.416,.047))],H,[.017,.046,.063,.042,.008],12)
    for s in (-1,1):
        f.stroke([face_point(s*x,z,.012) for x,z in
                 ((.067,1.596),(.078,1.558),(.068,1.527),(.030,1.502))],H,
                 [.007,.017,.022,.016],8)


def pom_beanie(f):
    f.loft([(1.905,0,.002,.427,.381),(1.932,0,.002,.453,.402),
            (2.022,0,.005,.438,.386),(2.087,0,.012,.411,.364),
            (2.158,0,.025,.348,.305),(2.218,0,.037,.244,.208),
            (2.242,0,.041,.129,.107),(2.247,0,.042,.038,.038)],A,36)
    for i in range(26):
        a = TAU*i/26
        f.stroke([(.445*sin(a),.002-.393*cos(a),1.933),
                  (.445*sin(a),.002-.393*cos(a),1.961),
                  (.437*sin(a),.004-.385*cos(a),2.012)],A,[.010,.012,.009],7)
    f.oval((.006,.044,2.282),(.089,.089,.080),"F5DFC3",18,9)
    for i in range(7):
        a = TAU*i/7
        f.oval((.060*sin(a),.044-.060*cos(a),2.285+.013*sin(3*a)),
               (.039,.039,.043),"F5DFC3",9,5)


def bucket_hat(f):
    f.loft([(1.865,0,0,.504,.455),(1.878,0,0,.515,.459),
            (1.921,0,0,.477,.423),(2.001,0,.002,.405,.362),
            (2.013,0,.002,.401,.357),(2.148,0,.012,.341,.296),
            (2.174,0,.012,.321,.279),(2.180,0,.012,.300,.257)],A,40)
    f.loft([(2.008,0,.001,.405,.361),(2.028,0,.002,.397,.353),
            (2.047,0,.004,.388,.345)],"705951",40)


def bandana(f):
    # Folded head wrap rising to a triangular forehead point, with a visible
    # side knot and two pointed tails swept back behind the ear.
    rows = []
    for t in (0,.08,.78,1):
        row = []
        for i in range(40):
            a = TAU*i/40
            bottom = 1.878+.072*(1-max(0,cos(a))**6)
            z = bottom+t*(2.043-bottom)+.014*sin(a)
            row.append(surface(a,z,.044+.006*sin(t*pi)))
        rows.append(row)
    f.rings(rows,A,caps=False)
    f.oval((.398,.066,1.987),(.065,.064,.055),A,12,6,.34)
    for y,z,w in ((.197,2.129,.049),(.262,1.881,.057)):
        f.stroke([(.403,.084,1.99),(.447,.126,(1.99+z)/2),
                  (.487,y,z)],A,[.019,w,.004],7)


def earrings(f):
    # Flattened hoops turn slightly outward, so their open centres are visible
    # from both portrait and office cameras. Three studs climb the left ear.
    for s in (-1,1):
        pts = [(s*(.405+.048*cos(TAU*i/18)), -.052+.019*cos(TAU*i/18),
                1.579+.071*sin(TAU*i/18)) for i in range(19)]
        f.stroke(pts,A,.014,8)
        f.oval((s*.403,-.054,1.650),(.022,.019,.022),A,12,6)
    for x,z in ((.415,1.682),(.424,1.711),(.422,1.739)):
        f.oval((x,-.053,z),(.011,.012,.011),"EDD4A6",9,5)


def oversize_headphones(f):
    arch = [(.442*cos(pi*j/24),.030,1.766+.466*sin(pi*j/24)) for j in range(25)]
    f.stroke(arch,A,.044,12)
    for s in (-1,1):
        f.oval((s*.423,.018,1.756),(.082,.146,.156),"38363F",18,9)
        f.oval((s*.473,.018,1.757),(.072,.128,.136),A,18,9)
        f.oval((s*.532,.018,1.757),(.021,.070,.077),"524B56",14,7)
        f.stroke([(s*.548,.017,1.798),(s*.550,-.010,1.775),
                  (s*.550,.012,1.755),(s*.550,-.011,1.724)],A,.008,7)


def round_sunglasses(f):
    for s in (-1,1):
        # Lens discs and rims both follow the cheek curvature. Offsetting a flat
        # lens at the centre would bury its outer edge in the original face.
        def lens(a,r):
            x,z = s*.147+r*cos(a),1.752+r*sin(a)
            return face_point(x,z,.057)
        rim = [lens(TAU*j/28,.105) for j in range(29)]
        f.stroke(rim,A,.011,8)
        f.rings([[lens(TAU*j/28,r) for j in range(28)] for r in (.004,.055,.100)],
                "343445",caps=False)
        f.stroke([face_point(s*x,z,pad) for x,z,pad in
                  ((.248,1.776,.057),(.284,1.799,.041),(.354,1.799,.025),
                   (.387,1.775,.018))],A,.011,8)
    f.stroke([face_point(x,z,.054) for x,z in ((-.048,1.771),(0,1.788),(.048,1.771))],A,.013,8)


def bold_parts(piece_factory):
    from forms import Fabric

    class Sculpt(Fabric):
        def __init__(self):
            self.piece = piece_factory()

        def rings(self, loops, color, weights=None, closed=True, caps=True):
            slot = color if color in (H,A,"hairAccent","hairGradient","skin") else None
            self.piece.append(loops,color,weights,closed,caps,"Head",slot,True)

    pieces = {}
    for category, ids in (("hair",HAIR),("facialHair",FACIAL_HAIR),("accessories",ACCESSORIES)):
        for name in ids:
            sculpt = Sculpt()
            globals()[name.replace("-","_")](sculpt)
            pieces[category+"/"+name] = sculpt.piece
    return pieces
