"""Cut panels and sculpted details that give each outfit its silhouette."""
from sculpt import *

def fitted_jacket(skin,rings):
    # Build the yoke and chest insert into the shell. Shared vertices keep
    # their seams closed as the chest twists over the waist.
    angle_shift,front_width,color={
        'witch':(.65,.51,'wool'),'keeper':(.33,.62,'wool'),'pilot':(.10,.67,'boot'),
        'knight':(.12,.70,'wool'),'groundskeeper':(.38,.81,'wool'),
        'cowboy':(-.48,.69,'boot'),'captain':(.18,.79,'wool'),
        'gentleman':(.10,.72,'wool'),
    }[skin]
    counts=(3,4,3,2,6,2)
    rows=[]
    for i,(y,_,z,w,d) in enumerate(rings):
        shift=angle_shift*(min(i,4)/2-1)
        rear_width=1.03 if i<=2 else .88
        edges=(-1.72,shift-front_width,shift+front_width,1.72,
               pi-rear_width,pi+rear_width,2*pi-1.72)
        row=[]
        for count,start,end in zip(counts,edges,edges[1:]):
            for j in range(count):
                a=start+(end-start)*j/count
                rib_seam=.24 if i==4 else 0
                row.append(vertex(((w-rib_seam)*sin(a),y,z+(d-rib_seam)*cos(a)),body))
        rows.append(row)
    points=0
    for section,count in enumerate(counts):
        indices=[(points+j)%sum(counts) for j in range(count+1)]
        strip=[[row[j] for j in indices] for row in rows]
        if section in (1,4):
            edge=6 if section==1 or skin in ("witch","keeper") else 5
            grid('sash',strip[:edge])
            grid(color,strip[edge-1:])
        else:
            grid('boot' if section in (3,5) else color,strip)
        points+=count
    for row in (rows[0],rows[-1][::-1]):
        poly(row,color,[(.5+.43*sin(2*pi*j/len(row)),.5+.43*cos(2*pi*j/len(row))) for j in range(len(row))])

def dress(skin,s,arm,tail,reach):
    def panel(b,tex,rows):
        fabric(b,tex,[[(s*x,y,z) for x,y,z in row] for row in rows],s<0)
    def stroke(b,tex,*path):
        lock(b,tex,[(s*x,y,z,w,d) for x,y,z,w,d in path])

    if skin=='knight':
        # A polished breastplate flanked by two different pauldrons.
        # The dyed enamel is let into the center of the breastplate.
        inner=[(2.15,45,4.71),(4.05,42.7,6.42),(3.65,38.25,5.6),(2,33.85,4.25)]
        outer=[(6,45.5,3.9),(6.6,43,5.5),(5.6,39,5.2),(5,34.6,3.3)]
        edge=[(9.7,43,2.4),(10.4,41,2.6),(8.4,37,2.1),(6.1,34,1.1)]
        center=[(0,45.4,5.03),(0,42.4,6.62),(0,37.8,5.78),(0,33.25,4.39)]
        panel(body,'sash',[[a,((x/2),(a[1]+y)/2,(a[2]+z)/2+.17),(x,y,z)]
                           for a,(x,y,z) in zip(center,inner)])
        panel(body,'lining',list(zip(inner,outer,edge)))
        stroke(body,'metal',*((x,y,z+.1,.25,.23) for x,y,z in inner))
        for k in range(2):
            y=29-4*k
            panel(tail,'lining',[
                [(3,y,4.7),(8,y+2,2),(8,y,-4)],
                [(5,y-5,4.7),(10+k,y-3,1),(8,y-5,-5)],
                [(6,y-7,3.7),(9,y-6,-1),(6,y-6,-6)]])
            stroke(tail,'metal',(5,y-5,4.9,.38,.26),(10+k,y-3,1,.37,.35),(8,y-5,-5,.2,.15))
        w=6.23 if s<0 else 4.85
        x=reach*s
        loft(arm,'lining',[(45+.85*w,x,0,w*.22,w*.25),(45+.66*w,x,0,.65*w,w*.66),
             (44.5,x,0,w,w*.96),(41.4,x,0,w*.97,w*.92),(40,x,0,w*.78,w*.8)],12,
             lambda x,y,z,i,a:(x,y+s*sin(a)*1.43,z))
        for y,t,r in [(42.1,'metal',1),(40.9,'ink',.97)]:
            loft(arm,t,[(y,x,0,w*r,w*r),(y-1,x,0,w*.94*r,w*.94*r)],12,
                lambda x,v,z,i,a:(x,v+s*sin(a)*1.43,z),False)
        if s<0:
            jewel(arm,'metal',x,45,w*.92,1.36,2.2,.7)
            for q in (-1,1):
                for j in range(3):
                    k=j*1.08
                    lock(arm,'metal',[(x+q*(.72+k),44+k*.53,6.22-k*.35,.22,.22),
                        (x+q*(1.36+k),45+k*.52,5.98-k*.44,.55,.31),
                        (x+q*(1.74+k),47+k*.61,5.58-k*.5,.03,.05)])
    elif skin=='keeper':
        # Overlapping leaves frame the armhole, leaving the rear yoke clear.
        for i in range(4):
            x=4.1+1.66*i
            z=3.1-1.54*i
            stroke(body,'tail',(x*.58,47,z*.54,.48,.65),(x,44.7,z,2.1,1.59),
                (x+1.62,42.4+.19*i,z+.1,1.56,1.16),(x+3.72,39.4+1.1*i,z-.7,.04,.05))
        # Two curved panels start below the belt and part through the back.
        rows=[
            [(1.25,29.6,-4.43),(4,29.4,-4.38),(6.32,29.35,-2.47),(6.85,29,.12)],
            [(1.42,27,-4.84),(4.65,27,-5.12),(7.35,27.35,-3.1),(7.53,27.05,.2)],
            [(1.87,23.3,-5.1),(5.44,23,-5.48),(8.98,24.06,-3.91),(8.91,24.8,-.65)],
            [(2.7,20.85,-5.42),(6.1,18.1,-6.2),(10.9,20.45,-4.85),(10.3,23.4,-1.34)],
        ]
        grid('tail',[[vertex((s*x,y,z),weight) for x,y,z in row]
                     for row,weight in zip(rows,(between(body,tail,.2),between(body,tail,.65),tail,tail))],flip=s>0)
        for i in range(3):
            x=2.65+i*2.25
            z=-5.4+.67*i
            stroke(tail,'tail',(x,27,z,.37,.31),(x+.53,24,z-.67,1.29,.72),
                (x+1.65,16.8+i*.79,z-.95,.06,.07))
        if s<0: jewel(body,'metal',-4.22,41.7,4.14,.91,1.34,.65)
    elif skin=='groundskeeper':
        # Fur follows the collarbone and the arm cap. Leave the body
        # yoke free below the collar and the upper sleeve clear at the elbow.
        x=s*(reach-1.05)
        loft(arm,'tail',[(49,x,-.55,2.55,2.8),(46.35,x,-.15,5.1,5.26),
                         (43.5,x,0,4.9,4.95),(41.8,x,.05,3.92,4.25)],10)
        for i in range(5):
            x=3.65+i*1.69
            y=47.7-.35*i
            stroke(body,'tail',(x*.66,y+1.1,1,.78,.65),(x,y,2.25,2.55,2.73),
                (x+1.1,y-1.4,3.85+.27*sin(i),2.03,1.74),
                (x+1.9,41.7+i*.32+.4*(i%2),4.3,.05,.07))
            stroke(body,'tail',(x*.58,y+.35,-1.6,.79,.75),(x,y+1,-3,2.52,2.56),
                (x+1.15,y-1.4,-4.75,2.19,1.75),(x+2.67,42.8+i*.42,-5.1,.03,.06))
            if i%2==0:
                stroke(body,'tail',(x,47,-1,1.7,1.76),(x+.9,49.5,-.5,1.29,1.3),
                    (x+2.3,50.7,.3,.05,.07))
        jewel(body,'metal',s*6.65,39.3,5.47,.87,1.08,.48)
        panel(tail,'cuff',[[(2.65,29.6,4.7),(6,29.2,3.4),(8.7,29.6,-2)],
                          [(4.3,25.25,4.9),(7.2,24.3,2),(9.4,25.6,-3.75)],
                          [(5.5,21.3,4.2),(8,22.6,1),(9.7,24,-4.65)]])
    elif skin=='cowboy':
        # Bias-cut cape over an open vest. The throwing arm sits in the
        # raised notch and the center of the back remains bare below the knot.
        if s>0:
            panel(body,'tail',[
                [(.95,47.3,3.55),(5.15,47.4,3.78),(9.95,46.8,2.8),(11.7,46.3,.6)],
                [(1.65,44.45,5.18),(6.5,44.7,5.02),(11.75,44.7,3.5),(14.75,45.2,.6)],
                [(3.65,40.1,5.46),(8.7,41,5.1),(12.8,43.1,3.6),(15.55,44.4,.3)],
                [(5.65,37.8,4.6),(9.55,39.2,4.64),(12,42.65,3.65),(14.65,43.84,.08)],
            ])
            panel(body,'tail',[
                [(2.25,47.5,-2.45),(5.85,47.35,-3.42),(9.8,46.85,-2.88),(11.7,46.3,.6)],
                [(4.1,46.1,-4.6),(7.8,45.45,-5.0),(11.8,45,-3.53),(14.75,45.2,.6)],
                [(6.1,44.45,-5.14),(9.7,42.8,-5.05),(13.3,43,-3.83),(15.55,44.4,.3)],
                [(7.2,42.8,-4.5),(10.2,41.2,-4.6),(12.5,42.3,-3.71),(14.65,43.84,.08)],
            ])
        else:
            stroke(body,'tail',(2.5,47.3,2.79,.45,.51),(4.95,44.4,3.49,1.18,.91),
                (6.65,42.82,3.57,.95,.59),(7.98,41.8,2.9,.04,.07))
        stroke(tail,'boot',(4,31,3.15,.5,.48),(5.45,27.75,3.38,1.82,1.17),
            (7.14,23.2,2.9,.05,.07))
    elif skin=='pilot':
        for i in range(3):
            x=2.65+i*1.3
            stroke(body,'tail',(x*.73,47,-1.58,.56,.82),(x,46,1.75,1.39,1.68),
                (x+.55,44.5,3.22,1.14,1.16),(x+.43,42.6+i*.5,3.72,.04,.05))
        stroke(tail,'boot',(4,30,4,1.24,1.15),(7,26,3,2.41,1.75),(7.64,22,2,2.04,1.82))
        jewel(tail,'metal',s*7,25.5,4.97,.75,.83,.52)
        if s<0: jewel(arm,'metal',-9.17,41.5,2.51,1.64,1.16,.44)
    elif skin=='witch':
        stroke(body,'collar',(2.9,47.7,3.19,.71,.35),(4.81,44.4,3.35,1.25,.66),
            (4.46,41.2,3.99,.86,.58),(3.5,38.7,4.47,.11,.13))
        # Two points with a rear vent and an open path in front of the knees.
        # The casting side has the shorter point.
        lift=1.4 if s>0 else 0
        rows=[
            [(3.25,30,3.9),(5.25,30.45,2.4),(6.65,30.4,-.5),(5.23,30,-3.38),(1,29.65,-4.45)],
            [(4.28,26.8,4.2),(6.2,27.2,2.92),(7.47,26.78,-.98),(6.3,27.05,-4.4),(1.75,27,-4.92)],
            [(4.97,23.45,3.45),(8.2,22.7,2.76),(10.15,20.8+lift,-1.59),(8.3,22.2,-5.6),(1.84,23.2,-5.7)],
            [(6.14,22.15+lift,3.15),(9.08,19.95+lift,1.36),(11.45,16.85+lift,-2.77),
             (9.25,20.8+lift,-5.33),(3.23,21.22,-6.4)],
        ]
        grid('tail',[[vertex((s*x,y,z),weight) for x,y,z in row]
                     for row,weight in zip(rows,(between(body,tail,.2),between(body,tail,.65),tail,tail))],flip=s<0)
        stroke(tail,'metal',(6.48,26.2,2.7,.22,.23),(8.4,22.8,2.73,.36,.35),
            (11.43,16.94+lift,-2.7,.04,.08))
    elif skin=='captain':
        panel(body,'collar',[
            [(2.85,47,3.25),(5.25,49,-.44),(4.4,48.55,-3.4),(0,48.5,-3.75)],
            [(5.25,43.9,3.85),(7.1,45.8,1.45),(5.2,45.8,-3.75),(0,46.15,-4.42)],
            [(4.25,39.7,4.6),(6.5,41.25,3.55),(8.05,41.25,1.05),(8.0,40.75,-1.2)]])
        stroke(body,'silk',(1.05,46.35,3.75,.27,.41),(1.14,44,4.4,1.03,.66),
            (.6,42,4.95,1.01,.41),(1.45,40.5,5,.07,.07))
        stroke(body,'metal',(6.45,44.5,3.91,.36,.27),(5.7,41,4.68,.4,.28),
            (3.85,37.25,4.34,.39,.25),(3.38,33.5,3.59,.35,.23))
        for i in range(3):
            jewel(body,'metal',s*(3.07+i*.52),34+i*2.5,4.16+i*.24,.45,.48,.36)
        x=reach*s
        loft(arm,'metal',[(47.2,x,0,2.3,2.9),(46.2,x,0,3.97,4.55),
                          (45.05,x,0,4.36,4.83),(44.53,x,0,4.05,4.4)],12)
        loft(arm,'wool',[(47.44,x,0,1.61,2.07),(46.62,x,0,3.28,3.61)],10)
        for i in range(6):
            a=pi*i/5
            dx,dz=sin(a),cos(a)
            stroke(arm,'metal',(reach+3.85*dx,45.42,4.31*dz,.41,.35),
                (reach+4.19*dx,43.7,4.67*dz,.48,.39),(reach+4.21*dx,42.57,4.58*dz,.27,.28))
        # A forward cutaway and a continuous rear vent. The atlas paints the
        # front edge and hem across the last row of both panels.
        rows=[
            [(2.0,30.1,4.3),(4.7,30.15,3.55),(6.57,30.1,.5),(6.24,30,-2.3),(4.0,30,-4.0),(.95,30,-4.44)],
            [(3.03,27.8,4.26),(5.3,27.35,3.42),(7.05,27.25,.19),(6.9,27,-2.89),(4.72,27.2,-4.45),(1.21,27.1,-4.89)],
            [(4.09,24.55,3.89),(6.1,24.15,3.12),(7.8,23.5,-.58),(7.51,23.05,-3.56),(5.39,22.9,-5.12),(1.54,23,-5.56)],
            [(5.52,22.00,3.14),(7.16,21.24,1.78),(8.56,20.22,-1.49),(7.96,19,-4.52),(5.78,17.85,-6.23),(2.45,18.82,-6.43)],
        ]
        grid('tail',[[vertex((s*x,y,z),weight) for x,y,z in row]
                     for row,weight in zip(rows,(body,between(body,tail),tail,tail))],flip=s<0)
