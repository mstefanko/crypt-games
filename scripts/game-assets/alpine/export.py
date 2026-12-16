from pathlib import Path
from math import radians
from tempfile import TemporaryDirectory
import sys
import bpy
from mathutils import Matrix
from sculpt import *
from paint import atlas, skin
from shade import bake
import stream
if skin == "gentleman":
    import gentleman
else:
    import roster


from articulation import refine
refine(skin)

output_root = Path(sys.argv[2]) if len(sys.argv)>2 else Path(__file__).resolve().parents[3]
root = output_root / 'apps/cryptball'
src = root / 'art-src/diorama'
out = root / 'public/assets/diorama'
src.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Standard'
scene.render.fps = 24

mesh=bpy.data.meshes.new(skin.title()+' | Alpine')
mesh.from_pydata(verts,[],faces)
mesh.update()
bake(mesh)
layer=mesh.uv_layers.new(name='Paint')
for f,st in zip(mesh.polygons,coords):
    for i,pt in zip(f.loop_indices,st): layer.data[i].uv=pt
obj=bpy.data.objects.new(skin.title(),mesh)
scene.collection.objects.link(obj)
mat=bpy.data.materials.new('Alpine | ink, wool and gold')
if not mat.node_tree: mat.use_nodes=True
mat.use_backface_culling=False
with TemporaryDirectory() as tmp:
    path=Path(tmp)/'Gilt.png'
    atlas.save(path)
    image=bpy.data.images.load(str(path))
    image.pack()
    image.filepath='//Gilt.png'
nodes=mat.node_tree.nodes
tex=nodes.new('ShaderNodeTexImage')
tex.location=(-460,260)
tex.image=image
shader=nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value=.85
mat.node_tree.links.new(tex.outputs[0],shader.inputs['Base Color'])
obj.data.materials.append(mat)
armature=bpy.data.armatures.new('Alpine skeleton')
rig=bpy.data.objects.new('Tailor',armature)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active=rig
rig.select_set(True)
bpy.ops.object.mode_set(mode='EDIT')
for name,(loc,parent) in joints.items():
    bone=armature.edit_bones.new(name)
    bone.head=space(loc)
    bone.tail=bone.head+Vector((0,0,3))
    if parent: bone.parent=armature.edit_bones[parent]
bpy.ops.object.mode_set(mode='OBJECT')
for name in joints:
    group=obj.vertex_groups.new(name=name)
    for i,weight in enumerate(weights):
        if name in weight: group.add([i],weight[name],'REPLACE')
obj.parent=rig
obj.modifiers.new('Tailoring','ARMATURE').object=rig
# 48-frame court stance. Let the free hand drift away from the hem while
# the other curls toward the waist. The game overrides this with its live
# limb targets on ball contacts and retargets the feet to the ground.
scene.frame_start,scene.frame_end=1,49
keys_by_bone={
    'Chest':[(1,0,0),(0,2,-2),(-3,3,-2),(-1,1,0),(1,0,0)],
    'Neck':[(0,0,0),(2,2,0),(-2,3,1),(-1,0,0),(0,0,0)],
    'Fold':[(0,0,0),(1,0,1),(3,2,-1),(1,1,-2),(0,0,0)],
    'Tip':[(0,0,0),(0,0,0),(1,0,-1),(1,-1,-2),(0,0,0)],
    'HemL':[(2,1,1),(4,-4,-6),(9,0,-4),(5,4,2),(2,1,1)],
    'HemR':[(7,3,4),(3,2,2),(1,-3,-1),(5,-1,2),(7,3,4)],
    'Torso':[(1,10,0),(0,11,-1),(-1,12,-1),(0,11,0),(1,10,0)],
    'Head':[(-6,-4,1),(-4,-5,2),(-5,-7,1),(-6,-6,1),(-6,-4,1)],
    'ArmL':[(6,0,-15),(8,0,-16),(9,0,-17),(7,0,-16),(6,0,-15)],
    'ForeL':[(-24,-12,2),(-25,-12,2),(-26,-10,1),(-25,-9,1),(-24,-12,2)],
    'HandL':[(-5,0,9),(-3,0,8),(-2,3,9),(-4,0,11),(-5,0,9)],
    'ArmR':[(8,0,17),(9,0,18),(8,0,19),(7,0,19),(8,0,17)],
    'ForeR':[(-55,15,-43),(-56,16,-45),(-58,18,-47),(-56,16,-44),(-55,15,-43)],
    'HandR':[(-9,12,-11),(-10,10,-12),(-12,10,-14),(-10,11,-12),(-9,12,-11)],
    'ThighL':[(-13,0,-14)]*5, 'ShinL':[(7,0,0)]*5, 'FootL':[(6,-10,14)]*5,
    'ThighR':[(5,0,10)]*5, 'ShinR':[(5,0,0)]*5, 'FootR':[(-10,14,-10)]*5,
    'TailL':[(4,0,-2),(8,-4,-5),(3,0,-2),(2,2,-1),(4,0,-2)],
    'TailR':[(6,0,2),(2,4,1),(5,1,3),(10,-3,5),(6,0,2)],
    'Sash':[(0,0,0),(2,3,4),(1,2,2),(-2,-1,-2),(0,0,0)],
    'Pennant':[(0,0,0),(1,1,0),(0,1,-2),(-1,0,-1),(0,0,0)]
}
if skin=='gentleman':
    # An asymmetric wrist flick, slight chin lift and a delayed hem response.
    keys_by_bone.update({
        'ArmR':[(8,0,17),(4,0,20),(-9,3,21),(3,0,18),(8,0,17)],
        'ForeR':[(-55,15,-43),(-75,10,-53),(-119,5,-59),(-68,13,-49),(-55,15,-43)],
        'HandR':[(-9,12,-11),(2,8,-12),(18,16,8),(3,8,2),(-9,12,-11)],
        'Head':[(-6,-4,1),(-4,-5,2),(-12,-12,-4),(-8,-8,-1),(-6,-4,1)]
    })
else:
    keys_by_bone.update(roster.stance)
if 'Locks' in joints:
    keys_by_bone['Locks']=[(-1,0,0),(6,7,3),(3,3,6),(-4,-6,2),(-1,0,0)]
for name,keys in keys_by_bone.items():
    pose=rig.pose.bones[name]
    for i,angles in enumerate(keys):
        pose.rotation_quaternion=Matrix.Rotation(radians(angles[2]),4,'Z').to_quaternion() @ Matrix.Rotation(radians(angles[0]),4,'X').to_quaternion() @ Matrix.Rotation(radians(angles[1]),4,'Y').to_quaternion()
        pose.keyframe_insert(data_path='rotation_quaternion',frame=1+12*i)
rig.animation_data.action.name='At ease'
scene.frame_set(1)
obj.select_set(True)
mesh.calc_loop_triangles()
print(skin,len(verts),'vertices,',len(mesh.loop_triangles),'triangles,',len(joints),'joints')
bpy.ops.export_scene.gltf(filepath=str(out/f'{skin}.glb'),export_format='GLB',
    use_selection=True,export_yup=True,export_force_sampling=False,export_animation_mode='ACTIONS',
    export_vertex_color="ACTIVE",export_def_bones=False,export_leaf_bone=False)
# Keep a framed preview in the editable source.
bpy.ops.object.camera_add(location=(32,-103,76))
camera=bpy.context.object
camera.rotation_euler=(Vector((1,0,32))-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.type='ORTHO'
camera.data.ortho_scale=77
scene.camera=camera
scene.render.resolution_x=scene.render.resolution_y=1024
bpy.ops.object.light_add(type='SUN',location=(-35,-40,70))
key=bpy.context.object
key.data.energy=2.5
key.rotation_euler=(Vector((0,0,30))-key.location).to_track_quat('-Z','Y').to_euler()
scene.world=bpy.data.worlds.new('Periwinkle')
scene.world.color=(.52,.54,.86)
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active=obj
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA'
        area.spaces.active.shading.type='SOLID'
        area.spaces.active.shading.color_type='TEXTURE'
        area.spaces.active.shading.light='FLAT'
        area.spaces.active.overlay.show_overlays=False
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(src/f'{skin}.blend'),compress=True)
