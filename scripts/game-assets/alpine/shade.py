"""Bend normals on faces and bake local occlusion into one color per vertex."""
from math import cos, sin, sqrt
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from sculpt import verts, faces, pigments

def bake(mesh):
    # A radial guide softens the jaw and eye sockets while the nose, hair
    # tips and lapel edges keep their cut planes.
    center = Vector((0,-.55,52.4))
    custom = []
    skin = set()
    for f,tex in zip(mesh.polygons,pigments):
        if tex in ('face','silk','skin','hat','boot','cuff','glove','wool'):
            f.use_smooth=True
        for idx in f.vertices:
            if tex=='face':
                skin.add(idx)
                n=mesh.vertices[idx].co-center
                n.z *= .46
                custom.append(n.normalized())
            else:
                custom.append((0,0,0))
    mesh.normals_split_custom_set(custom)
    tree=BVHTree.FromPolygons(verts,faces)
    colors=mesh.color_attributes.new(name="Occlusion", type="BYTE_COLOR",domain="POINT")
    # Cosine-weighted hemisphere. A short radius restricts the tint to folds,
    # sockets and overlapping layers instead of baking a fixed sun direction.
    rays=[]
    for i in range(16):
        r=sqrt((i+.5)/16)
        rays.append(Vector((r*cos(2.4*i),r*sin(2.4*i),sqrt(1-r*r))))
    for v in mesh.vertices:
        normal=v.normal
        rot=normal.to_track_quat('Z','Y')
        origin=v.co+normal*.07
        blocked=0
        for ray in rays:
            distance=tree.ray_cast(origin,rot@ray,3.1)[3]
            if distance is not None:
                blocked+=1-distance/3.1
        loss=min(.22 if v.index in skin else .52, blocked*.046)
        colors.data[v.index].color=(1-loss,1-loss,1-.65*loss,1)

