from math import cos, pi, sin
from mathutils import Vector
from paint import uv

# Model in court units (Y up, +Z forward). The limbs share rings across
# bends, with independent folds and accessories on the same atlas.
verts, faces, coords, weights, joints = [], [], [], [], {}
pigments=[]

def space(v):
    x,y,z=v
    return x,-z,y

def joint(name,loc,parent=None):
    joints[name]=(loc,parent)
    return name

def vertex(v,b):
    verts.append(space(v))
    weights.append({b:1} if isinstance(b,str) else b.copy())
    return len(verts)-1

def poly(indices,tex,st):
    faces.append(indices)
    pigments.append(tex)
    coords.append([uv(tex,*point) for point in st])

def grid(tex,rows,loop=False,flip=False,cap=False):
    n=len(rows[0])
    m=n if loop else n-1
    for i in range(len(rows)-1):
        for j in range(m):
            k=(j+1)%n
            vs=[rows[i][j],rows[i+1][j],rows[i+1][k],rows[i][k]]
            a,b=i/(len(rows)-1),(i+1)/(len(rows)-1)
            st=[(j/m,a),(j/m,b),((j+1)/m,b),((j+1)/m,a)]
            if flip: vs.reverse(); st.reverse()
            poly(vs,tex,st)
    if cap:
        for row in (rows[0],rows[-1][::-1]):
            poly(row,tex,[(.5+.43*sin(2*pi*j/n),.5+.43*cos(2*pi*j/n)) for j in range(n)])

def loft(b,tex,rings,n=10,warp=None,cap=True):
    rows=[]
    for i,(y,x,z,w,d,*other) in enumerate(rings):
        row=[]
        for j in range(n):
            a=2*pi*(j/n-.5)
            v=(x+w*sin(a),y,z+d*cos(a))
            if warp: v=warp(*v,i,a)
            row.append(vertex(v,other[0] if other else b))
        rows.append(row)
    grid(tex,rows,True,cap=cap)

def fabric(b,tex,sections,flip=False):
    grid(tex,[[vertex(point,b) for point in row] for row in sections],flip=flip)

def jewel(b,tex,x,y,z,w,h,d):
    loft(b,tex,[(y+h,x,z,.05,.05),(y,x,z,w,d),(y-h,x,z,.05,.05)],6)

def lock(b,tex,path,axis=(0,0,1)):
    # Swept diamond section, tapered to a brush point.
    rows=[]
    for i,(x,y,z,w,d) in enumerate(path):
        tangent=Vector(path[min(i+1,len(path)-1)][:3])-Vector(path[max(0,i-1)][:3])
        side=Vector(axis).cross(tangent).normalized()
        ridge=tangent.cross(side).normalized()
        center=Vector((x,y,z))
        rows.append([vertex(center+v,b) for v in (-ridge*d,-side*w,ridge*d,side*w)])
    grid(tex,rows,True,cap=True)

def between(a,b,t=.5):
    return {a:1-t,b:t}

body=joint('Torso',(0,27,0))
head=joint('Head',(0,48,0),body)
