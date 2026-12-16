"""Split the spine, tails and ribbon after tailoring. Each layer inherits
the same weights at the same height, so embroidery follows the garment."""
from sculpt import *

def refine(skin):
    joint('Chest',(0,35,0),body)
    joint('Neck',(0,46,0),'Chest')
    for name in (head,'ArmL','ArmR','Sash'):
        joints[name]=(joints[name][0],'Neck' if name==head else 'Chest')
    for side in 'LR':
        sign=-1 if side=='L' else 1
        x,y,z={'witch':(7.3,24,-2.7),'keeper':(6.6,24,-4.7),
               'pilot':(6.4,26,1.6),'cowboy':(6.7,26,2.8),
               'captain':(6.3,24,-4.2),'gentleman':(6.1,23,-4.3),
               'groundskeeper':(7.6,24,-1),'knight':(7.2,23,-2)}[skin]
        joint('Hem'+side,(sign*x,y,z),'Tail'+side)
    for i,(x,z,y) in enumerate(verts):
        w=weights[i]
        def transfer(a,b,t):
            value=w.get(a,0)*min(1,max(0,t))
            if value:
                w[a]-=value
                w[b]=w.get(b,0)+value
                if not w[a]: del w[a]
        transfer(body,'Chest',(y-33)/8)
        for side in 'LR':
            hem='Hem'+side
            height=joints[hem][0][1]
            transfer('Tail'+side,hem,(height+3-y)/6)
        # Enlarge the face below the hat, leaving brim width and antlers alone.
        if head in w and skin!='keeper':
            factor=1+(.135 if skin=='gentleman' else .092)*min(1,max(0,(57-y)/2))
            verts[i]=(x*factor,z*factor,52+(y-52)*factor)
        if skin=='gentleman' and ('HandL' in w or 'HandR' in w):
            pivot=9 if x>0 else -9
            verts[i]=(pivot+1.14*(x-pivot),z*1.14,26+(y-26)*1.1)
    # Blender requires parents to be created before children.
    ordered={}
    while len(ordered)<len(joints):
        for name,(loc,parent) in joints.items():
            if not parent or parent in ordered: ordered[name]=(loc,parent)
    joints.clear()
    joints.update(ordered)

