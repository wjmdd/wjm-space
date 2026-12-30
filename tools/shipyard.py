"""Blender construction tools for the WJM dry dock. Coordinates in metres.
X = station (0 bow, 10000 stern), Y = starboard, Z = up.
Each bay is its own editable mesh. No external models or image libraries.
"""
import argparse
import collections
import gzip
import json
import math
from math import cos, sin, radians as rad, pi, hypot, sqrt
from pathlib import Path
import random
import struct
import sys

import bpy
import numpy as np
from mathutils import Vector as V, geometry
from mathutils.bvhtree import BVHTree

root = Path(__file__).resolve().parents[1]
art = root / 'artifacts' / 'Tianheng-III'
dest = root / 'engine' / 'wjm'
art.mkdir(parents=True,exist_ok=True)
parser = argparse.ArgumentParser()
parser.add_argument('--save', action='store_true')
parser.add_argument('--export', action='store_true')
parser.add_argument('--fbx', action='store_true')
parser.add_argument('--view', nargs='+', default=[])
parser.add_argument('--width', type=int, default=1300)
parser.add_argument('--samples', type=int, default=5)
parser.add_argument('--rays', type=int, default=24)
parser.add_argument('--draft', action='store_true')
parser.add_argument('--clay', action='store_true')
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
rng = random.Random(19373)
rand, choose = rng.uniform, rng.choice
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1
scene.name = '天衡级 · TH-07   /   Fleet carrier'
scene.render.fps = 30
bpy.context.preferences.filepaths.save_version = 0
mats, palette, ships, ports = {}, {}, [], []
exits = []
def metal(name, rgb, rough=.44, alloy=.42, glow=0.):
    color = [int(rgb[i:i+2],16)/255 for i in (0,2,4)]
    linear = tuple(((v+.055)/1.055)**2.4 if v>.04045 else v/12.92 for v in color)
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*linear,1)
    m.metallic, m.roughness = alloy, rough
    if not m.node_tree:
        m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*linear,1)
    p.inputs['Metallic'].default_value = alloy
    p.inputs['Roughness'].default_value = rough
    if glow:
        p.inputs['Emission Color'].default_value = (*linear,1)
        p.inputs['Emission Strength'].default_value = glow
        p.inputs['Base Color'].default_value = (*(x*.1 for x in linear),1)
    mats[name] = m
    palette[name] = dict(base=rgb, roughness=rough, metal=alloy, emission=glow)
    return name

# The hull uses a narrow, ash-grey range of heat tiles over dark machinery.
pearl = metal('01 / Cerametal • snow', 'c5c6c3',.39,.41)
ash = metal('02 / Cerametal • warm ash', 'a7a8a6',.424,.47)
nickel = metal('03 / Ceramic alloy • nickel','959c9e',.42,.49)
zinc = metal('04 / Ceramic alloy • zinc','80888c',.405,.56)
bore = metal('05 / Steel • exposed chamfer','adb6b8',.29,.76)
slab = metal('06 / Armour • manganese','666f74',.46,.55)
storm = metal('07 / Forged steel','4f5961',.455,.64)
gun = metal('08 / Molybdenum','384249',.451,.55)
iron = metal('09 / Composite • graphite','272f37',.5,.57)
black = metal('10 / Composite • carbon','181e24',.54,.51)
hole = metal('11 / Blast baffle','0a1016',.68,.14)
tread = metal('12 / Anti-skid deck','383e42',.73,.28)
russet = metal('13 / Anodised fittings','744e38',.399,.69)
brass = metal('14 / Cadmium','b58b4c',.421,.61)
oxide = metal('15 / Blast limit','8e3929',.46,.35)
sign = metal('16 / Warning ochre','d6a14c',.44,.33)
sea = metal('17 / Sensor glass','152739',.213,.59)
cold = metal('18 / Cold LED','b7e2ff',.34,.3,3.1)
warm = metal('19 / Sodium','ffbd72',.41,.27,2.5)
hazard = metal('20 / Port light','ff3719',.35,.21,6)
cyan = metal('21 / Arc light','65c5fe',.27,.25,4.2)
jet = metal('22 / Drive core','d6f4ff',.4,.22,9.6)
arcblue = metal('23 / Induction vane','267294',.35,.41,1.4)
coat = [ash]*3+[nickel]*4+[zinc]*2+[pearl]
bone = [storm,storm,slab,gun,iron,zinc]
X,Y,Z = V((1,0,0)),V((0,1,0)),V((0,0,1))
both = (-1,1)

class Mesh:
    def __init__(self,name):
        self.name = name
        self.pts,self.fs,self.ids,self.lods = [],[],[],[]
        self.slots = {}
    def face(self,f,m,tier):
        self.fs.append(f)
        self.ids.append(self.slots.setdefault(m,len(self.slots)))
        self.lods.append(tier)
    def loft(self,loops,material,start=None,end=None,cap=True,lod=0):
        n = len(loops[0])
        base = len(self.pts)
        self.pts.extend(tuple(p) for row in loops for p in row)
        # Cull whole disconnected parts, never individual triangles of a
        # closed plate. Hardpoints remain watertight at distance.
        dim = max(max(c)-min(c) for c in zip(*self.pts[base:]))
        tier = max(lod,2 if dim<64 else 1 if dim<185 else 0)
        rev = geometry.normal(loops[0]).dot(V(loops[1][0])-V(loops[0][0]))<0.
        def face(f,m):
            if m:
                self.face(f[::-1] if rev else f,m,tier)
        colors = material if isinstance(material,list) else [material]
        if cap:
            face(tuple(range(base+n-1,base-1,-1)),start or colors[0])
        for i in range(len(loops)-1):
            mat = colors[min(i,len(colors)-1)]
            for j in range(n):
                a,b = base+j,base+(j+1)%n
                face((a,b,b+n,a+n),mat[j] if isinstance(mat,tuple) else mat)
            base += n
        if cap:
            face(tuple(range(base,base+n)),end or colors[-1])
    def finish(self,collection):
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata(self.pts,[],self.fs)
        for name in self.slots:
            mesh.materials.append(mats[name])
        mesh.polygons.foreach_set('material_index',np.asarray(self.ids,dtype='i4'))
        detail = mesh.attributes.new('distance_lod','INT','FACE')
        detail.data.foreach_set('value',np.asarray(self.lods,dtype='i4'))
        mesh.update()
        if mesh.validate(verbose=False):
            raise ValueError('Mesh validation failed for '+self.name)
        ob = bpy.data.objects.new(self.name,mesh)
        collection.objects.link(ob)
        ships.append(ob)
        self.pts.clear()
        self.fs.clear()
        self.ids.clear()
        self.lods.clear()

groups = collections.OrderedDict()
def part(group,label):
    global current
    current = groups.setdefault(group,{}).setdefault(label,Mesh(label))

def loft(*a,**kwargs):
    current.loft(*a,**kwargs)

def loop(s):
    if not isinstance(s,str):
        return list(s)
    numbers = list(map(float,s.split()))
    if len(numbers)%2:
        raise ValueError(s)
    return list(zip(numbers[::2],numbers[1::2]))

def orient(poly):
    pts = loop(poly)
    area = sum(a*d-b*c for (a,b),(c,d) in zip(pts,pts[1:]+pts[:1]))
    return pts if area>0 else pts[::-1]

def inset(poly,t):
    # Mitred parallel offsets. Limited at acute corners of notched plates.
    vs = []
    for i,(x,y) in enumerate(poly):
        l,b = poly[i-1]
        r,a = poly[(i+1)%len(poly)]
        d,e = hypot(x-l,y-b),hypot(r-x,a-y)
        if min(d,e)<.0001:
            raise ValueError('Duplicate point '+str(poly))
        px,py = (b-y)/d,(x-l)/d
        qx,qy = (y-a)/e,(r-x)/e
        k = min(t/max(.21,1.+px*qx+py*qy),d*.38,e*.38)
        vs.append((x+(px+qx)*k,y+(py+qy)*k))
    return vs

def rect(l,b,r,t,c=0):
    k = min((t-b)*.19,(r-l)*.19,c if c<=7 else 4+c*.19)
    if k<=.001:
        return [(l,b),(r,b),(r,t),(l,t)]
    return [(l+k,b),(r-k,b),(r,b+k),(r,t-k),(r-k,t),(l+k,t),(l,t-k),(l,b+k)]

class Plane:
    def __init__(self,p,u,v,n=None):
        self.p,self.u,self.v = V(p),V(u),V(v)
        self.n = V(n) if n is not None else self.u.cross(self.v).normalized()
    def __call__(self,x,y,d=0):
        return self.p+self.u*x+self.v*y+self.n*d
    def move(self,d):
        return Plane(self.p+self.n*d,self.u,self.v,self.n)
    def sheet(self,poly,d,h,m,b=0,edge=None,wall=None,lod=0):
        """Outer face at d. Separate chamfer and side-wall finishes."""
        vs = orient(poly)
        def row(points,z):
            return [self(a,c,z) for a,c in points]
        if h<=0:
            coords = row(vs,d)
            seq = tuple(range(len(current.pts),len(current.pts)+len(vs)))
            current.pts.extend(tuple(p) for p in coords)
            current.face(seq if self.u.cross(self.v).dot(self.n)>0 else seq[::-1],m,lod)
            return
        b = min(h*.42,b,1.2+b*.08)
        rings = [row(vs,d-h)]
        if b:
            rings.append(row(vs,d-b))
            rings.append(row(inset(vs,b),d))
        else:
            rings.append(row(vs,d))
        loft(rings,[wall or m,edge or m],end=m,lod=lod)
    def box(self,l,b,r,t,d,h,m,c=0,e=0,lod=0):
        self.sheet(rect(l,b,r,t,c),d,h,m,e,lod=lod)
    def tile(self,l,b,r,t,d,m,c=0):
        self.sheet(rect(l,b,r,t,c),d,0,m,lod=2)
    def disc(self,x,y,r,d,h,m,n=12,b=0):
        pts = [(x+r*cos(i*2*pi/n),y+r*sin(i*2*pi/n)) for i in range(n)]
        self.sheet(pts,d,h,m,b)
    def stripe(self,pts,d,width,h,m,lod=1):
        line = loop(pts)
        for (x,y),(a,b) in zip(line,line[1:]):
            k = width*.5/hypot(a-x,b-y)
            u,v = (b-y)*k,(x-a)*k
            self.sheet([(x-u,y-v),(x+u,y+v),(a+u,b+v),(a-u,b-v)],d,h,m,lod=lod)
    def panel(self,path,d,m=ash,h=63,b=8,lip=0):
        vs = orient(path)
        self.sheet(vs,d-5,h+6,gun,1,wall=iron)
        self.sheet(inset(vs,1.85),d,7.8,m,1.58,bore,slab)
        if lip:
            pts = inset(vs,7)
            self.sheet(pts,d+1.9,3.1,gun,.7)
            self.sheet(inset(pts,1.7),d+3.4,2.6,m,1.2,bore)
        # Recessed inspection seams follow the individual chamfers. Each
        # long edge keeps its own local orientation, even on raked armour.
        reliefs(self,vs,d+(3.4 if lip else 0),12+(6 if lip else 0),m)

def flank(s):
    return Plane((0,0,0),X,Z,Y*s)
def plan(s=1):
    return Plane((0,0,0),X,Y*s,Z)
def endcap(x,s=-1):
    return Plane((x,0,0),Y,Z,X*s)
top = plan()
bottom = Plane((0,0,0),X,Y,-Z)

def rod(a,b,r,m,n=6,r2=None):
    a,b = V(a),V(b)
    axis = (b-a).normalized()
    u = axis.cross(Z if abs(axis.z)<.94 else Y).normalized()
    v = axis.cross(u)
    circ = [u*cos(2*pi*j/n)+v*sin(2*pi*j/n) for j in range(n)]
    loft([[a+p*r for p in circ],[b+p*(r if r2 is None else r2) for p in circ]],m)

def beam(a,b,w,h,m):
    a,b = V(a),V(b)
    t = (b-a).normalized()
    u = t.cross(Z if abs(t.z)<.95 else Y).normalized()*w*.5
    v = t.cross(u).normalized()*h*.5
    loft([[p-u-v,p+u-v,p+u+v,p-u+v] for p in (a,b)],m)

def girder(rows,m):
    """Station, left and right beams, bottom, crown, lower and upper cuts."""
    frames = []
    for x,l,r,b,t,c,a in rows:
        frames.append([V((x,y,z)) for y,z in [(l+c,b),(r-c,b),(r,b+c),(r,t-a),
                                               (r-a,t),(l+a,t),(l,t-a),(l,b+c)]])
    loft(frames,m)
    return frames

def finish():
    for name,batches in sorted(groups.items()):
        collection = bpy.data.collections.new(name)
        scene.collection.children.link(collection)
        for batch in batches.values():
            if batch.fs:
                batch.finish(collection)
    print('Meshes',len(ships),'Triangles',sum(len(o.data.loop_triangles) for o in ships),flush=True)


def studio():
    rig = bpy.data.collections.new('90    Survey cameras')
    scene.collection.children.link(rig)
    def aim(ob,eye,target=(5000,0,0)):
        ob.location = V(eye)
        ob.rotation_euler = (V(target)-V(eye)).to_track_quat('-Z','Y').to_euler()
        rig.objects.link(ob)
    def sun(label,pos,power,color,width):
        data = bpy.data.lights.new(label,'SUN')
        data.energy,data.color,data.angle = power,color,rad(width)
        aim(bpy.data.objects.new(label,data),V(pos)+X*5000)
    sun('Stellar light',(-4923,-4088,6170),6.7,(1.,.933,.809),1.23)
    sun('Earth',(2890,-4240,-4710),.77,(.5,.685,1.),24)
    sun('Backlight',(3727,5885,1980),6.6,(.724,.86,1.),5)
    scene.world = bpy.data.worlds.new('Void')
    world = scene.world
    if not world.node_tree:
        world.use_nodes = True
    t = world.node_tree
    path = t.nodes.new('ShaderNodeLightPath')
    mixbg = t.nodes.new('ShaderNodeMixRGB')
    mixbg.inputs[1].default_value = (.146,.171,.214,1)
    mixbg.inputs[2].default_value = (.047,.055,.068,1) if args.clay else (.008,.013,.022,1)
    t.links.new(path.outputs['Is Camera Ray'],mixbg.inputs[0])
    t.links.new(mixbg.outputs[0],t.nodes.get('Background').inputs['Color'])
    cameras = {}
    def camera(name,eye,lens,target=(5000,0,0),roll=0):
        data = bpy.data.cameras.new(name)
        data.lens,data.clip_start,data.clip_end = lens,.46,180000
        cam = bpy.data.objects.new(name,data)
        aim(cam,eye,target)
        cam.rotation_euler.rotate_axis('Z',rad(roll))
        cameras[name] = cam
    camera('bow',(-6830,-12130,5060),59,(4110,0,60),-6)
    camera('low',(-6140,-11200,-2410),57,(3860,-8,-72),7)
    camera('stern',(15410,-12860,4060),57,(5790,0,5),6)
    camera('side',(5000,-40500,581),134)
    camera('reverse',(4790,32030,850),105)
    camera('plan',(5000,0,30110),99)
    camera('keel',(-1630,-9420,-9361),46,(4220,0,0))
    camera('rise',(-8024,8780,4214),55,(3350,97,40),-3)
    camera('face',(-6680,-1476,837),64,(1568,0,60))
    camera('drive',(16201,-1078,91),54,(9414,0,44))
    camera('dock',(2787,-4778,467),54,(5566,-1211,-92))
    camera('tower',(4032,-2221,1151),67,(6730,-368,668))
    camera('lock',(-750,-532,5),37,(655,0,12))
    scene.camera = cameras['bow']
    scene.render.engine = 'CYCLES'
    scene.render.resolution_percentage = 100
    scene.render.resolution_x,scene.render.resolution_y = args.width,round(args.width*.481)
    scene.render.image_settings.file_format = 'PNG'
    scene.cycles.samples = args.samples
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    if args.clay:
        scene.view_layers[0].material_override = mats[nickel]
    pref = bpy.context.preferences.addons['cycles'].preferences
    try:
        pref.compute_device_type = 'OPTIX'
        pref.get_devices()
        for d in pref.devices:
            d.use = d.type=='OPTIX'
        if any(d.use for d in pref.devices):
            scene.cycles.device = 'GPU'
    except (TypeError,RuntimeError):
        pass
    if args.save:
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type=='VIEW_3D':
                    sp = area.spaces.active
                    sp.clip_start,sp.clip_end = .6,180000
                    sp.region_3d.view_distance = 13200
                    sp.region_3d.view_location = (5000,0,0)
                    sp.region_3d.view_rotation = scene.camera.rotation_euler.to_quaternion()
                    sp.shading.color_type = 'MATERIAL'
                    sp.shading.show_cavity = True
                    sp.overlay.show_overlays = False
        bpy.ops.wm.save_as_mainfile(filepath=str(art/'TH-07.blend'),compress=True)
    for v in args.view:
        scene.camera = cameras[v]
        scene.render.resolution_y = round(args.width*(.32 if v in ('side','plan','reverse') else .52))
        scene.render.filepath = str(art/(v+('-clay' if args.clay else '')+'.png'))
        bpy.ops.render.render(write_still=True)

def pipe(p,path,d,r,m,collars=True):
    pts = [p(a,b,d) for a,b in loop(path)]
    for i,(a,b) in enumerate(zip(pts,pts[1:])):
        rod(a,b,r,m,6)
        if (b-a).length>r*21 and collars:
            rod(a.lerp(b,.13),a.lerp(b,.17),r*1.28,gun,6)
            rod(a.lerp(b,.86),a.lerp(b,.9),r*1.28,gun,6)
        if i:
            rod(a-p.n*r*1.15,a+p.n*r*1.15,r*1.18,storm,6)

def windows(p,l,r,z,d,rows=1,pitch=7,step=11,power=.48):
    # Actual apertures in interrupted belts. An unlit row and a lamp row
    # alternate in staff areas, warmer work lights mark the dock facing bays.
    n = max(1,round((r-l)/step))
    step = (r-l)/n
    for k in range(rows):
        y = z+(k-(rows-1)*.5)*pitch
        for i in range(n):
            if i%13 in (0,1) or rng.random()>power:
                continue
            x = l+step*(i+.5)
            size = step*rand(.19,.39)
            h = pitch*rand(.128,.211)
            m = choose([cold,cold,warm,cold,cyan] if k%3!=1 else [warm,warm,cold])
            p.tile(x-size,y-h,x+size,y+h,d,m)

def slot(p,x,y,d,w,h,m=black,k=None):
    # A rebate with a scuffed rim, shadow edge and a bearing at one end.
    k = min(w*.19,h*.23,9) if k is None else k
    p.box(x,y,x+w,y+h,d+1.7,4,slab,k,.85)
    p.box(x+1.6,y+1.6,x+w-1.6,y+h-1.6,d+2.4,3,m,k*.81)
    p.tile(x+w*.16,y+h-3,x+w*.46,y+h-1.6,d+2.7,bore)

def vent(p,x,y,w,h,d,n,m=gun,sideways=False):
    p.box(x,y,x+w,y+h,d,14,slab,6,2)
    p.box(x+3,y+3,x+w-3,y+h-3,d+1,5,hole,4)
    for j in range(n):
        if sideways:
            a = x+4+(w-8)/n*j
            p.box(a,y+5,a+(w-8)*.42/n,y+h-5,d+5,6,m)
        else:
            b = y+4+(h-8)/n*j
            p.box(x+5,b,x+w-5,b+(h-8)*.39/n,d+5,6,m)

def machinery(p,l,b,r,t,d,step=95,dark=False):
    # Inset service rack. A group of broad, offset pieces with detailed
    # couplings and a single continuous manifold, rather than surface noise.
    w,h = r-l,t-b
    p.box(l,b,r,t,d-21,48,iron,min(19,h*.21),3)
    p.box(l+4,b+5,r-4,t-5,d-18,7,hole,3)
    p.box(l+12,t-8,r-12,t-2,d-6,26,storm)
    p.box(l+8,b+1,r-8,b+6,d-4,26,gun)
    n = max(1,round(w/step))
    x = l+9
    for j in range(n):
        u = (r-9-x)/(n-j)*(1 if j==n-1 else rand(.63,1.29))
        left,right = x,x+u-3
        low = b+rand(.09,.23)*h
        high = t-rand(.11,.23)*h
        x += u
        if right-left<11 or high-low<10:
            continue
        z = d+rand(-8,9)
        m = choose([black,iron,gun,gun,storm] if dark else [gun,storm,slab,gun,iron])
        p.box(left,low,right,high,z,31,m,0 if j%2 else 6)
        i = rng.randrange(6)
        if i==0:
            # Coolant manifold with offset couplings.
            for k in range(3):
                h0 = low+(high-low)*(.24+.25*k)
                p.box(left+3,h0-2,right-3,h0+3,z+5,6,choose([iron,gun,slab,russ()]))
                p.box(left+u*.28,h0-4,left+u*.37,h0+5,z+7,5,gun)
        elif i==1 or high-low<28:
            p.box(left+3,low+3,right-3,high-3,z+4,6,choose([gun,iron,storm]))
            p.box(left+3,low+4,left+u*.26,high-5,z+11,8,choose([zinc,gun,slab]))
            p.tile(left+u*.37,high-10,left+u*.76,high-7,z+4.4,black)
        elif i==2:
            for k in range(4):
                x0 = left+(right-left)*(.03+k*.24)
                p.box(x0,low+2,x0+u*.128,high-3,z+7,9,gun if k%2 else slab)
        elif i==3:
            rr = min(u,high-low)*.38
            q = (left+right)*.5
            z0 = (low+high)*.5
            for dz,mul,col in [(5,1,gun),(9,.77,slab),(10,.55,black),(13,.33,storm)]:
                p.disc(q,z0,rr*mul,z+dz,6,col,8)
        elif i==4:
            p.box(left+3,low+2,right-3,high-3,z+2,3,hole)
            for k in range(3):
                y = low+(k+1)*(high-low)/4
                p.box(left+4,y-2,right-5,y+2,z+4,5,storm)
        else:
            p.box(left+3,low+3,right-2,high-3,z+3,6,iron,5)
            p.box(left+5,low+6,right-6,high-8,z+12,10,choose([slab,storm,gun]),5)
            p.tile(left+u*.42,low+8,left+u*.76,low+11,z+12.55,choose([hole,cold,warm]))
    if h>54:
        p.stripe([(l+6,b+h*.24),(l+w*.64,b+h*.24),(l+w*.68,b+h*.4),(r-11,b+h*.4)],d+15,4,4,storm)
        for i in range(max(1,int(w/157))):
            a = l+15+i*157
            p.box(a,b+4,a+9,t-4,d+17,44,gun)
            p.box(a-1,b+11,a+10,b+18,d+18,7,bore)

def russ():
    return choose([gun,russet,storm])

def girts(p,l,b,r,t,d,pitch):
    n = max(1,round((r-l)/pitch))
    for z in [t,b]:
        p.box(l,z-4,r,z+4,d+6,17,storm)
    for i in range(n):
        x = l+(r-l)*i/n
        x1 = x+(r-l)/n
        p.stripe([(x,b),(x1,t)] if i%2 else [(x,t),(x1,b)],d,8,9,gun)
        if i%2==0:
            p.box(x-6,b-8,x+6,t+8,d+3,13,slab)

def spar(p,a,b,d,h,s=1,m=gun):
    """Thin aerial with insulated base and a warning light."""
    a,b = V(p(*a,d)),V(p(*b,d))
    rod(a,b,h*.12,slab,5,h*.062)
    rod(a,a.lerp(b,.41),h*.32,iron,6,h*.27)
    rod(a,a.lerp(b,.23),h*.53,m,6,h*.44)
    rod(a.lerp(b,.5),a.lerp(b,.54),h*.29,bore,6)
    if s:
        rod(a.lerp(b,.96),b,h*.145,hazard,5)

def collision_tree():
    positions,triangles = [],[]
    sources = []
    for obj in ships:
        mesh = obj.data
        offset = len(positions)
        positions.extend(v.co.copy() for v in mesh.vertices)
        triangles.extend(tuple(i+offset for i in f.vertices) for f in mesh.loop_triangles)
        sources.extend([obj.name]*len(mesh.loop_triangles))
    xyz = np.array(positions)
    print('Bounds',xyz.min(0),xyz.max(0),flush=True)
    if not np.allclose([xyz[:,0].min(),xyz[:,0].max()],[0.,10000.]):
        raise ValueError('Longitudinal extent changed')
    tree = BVHTree.FromPolygons(positions,triangles,all_triangles=True)
    obstructions = collections.Counter()
    for x,y,z,w,h in exits:
        for j in range(-2,3):
            for i in range(-4,5):
                point = (x-49,y+.098*i*w,z+.168*j*h)
                _,_,idx,_ = tree.ray_cast(point,X,1275)
                if idx is not None:
                    obstructions[(y,z,sources[idx])] += 1
    print('Exit rays:',45*len(ports),'blocked:',sum(obstructions.values()),str(obstructions),flush=True)
    if args.export and obstructions:
        raise RuntimeError('Drive baffle in plume')
    return tree

# Woven sheet stock. One atlas holds relief and finish. Breaks between the
# larger plates are geometry and stay sharp in silhouette.
PITCH = 790.
def skins():
    size = 2048
    randomizer = random.Random(66278)
    rand = randomizer.uniform
    r = randomizer.randint
    coin = randomizer.random
    h = np.zeros((size,size),dtype=np.float32)
    tint = np.ones_like(h)
    # Tileable, low-frequency wear with fine variations in the deposition.
    rs = np.random.default_rng(447)
    def noise(nx,ny):
        tile = rs.standard_normal((ny,nx),dtype=np.float32)
        def stretch(src,n):
            d = np.arange(size,dtype='f4')*(n/size)
            i = np.floor(d).astype('i4')
            f = (d-i).astype('f4')[:,None]
            f *= f*(3.-2.*f)
            return src[i]*(1-f)+src[(i+1)%n]*f
        return stretch(stretch(tile.T,nx).T,ny)
    patina = sum(noise(a,a)*v for a,v in
                 [(7,.35),(14,.27),(28,.24),(56,.21),(112,.17),(224,.14),(448,.12),(896,.085)])
    cladding = np.clip(patina*.19+.96,.55,1.19)
    chalk = np.clip((patina-.42)*.7,0,.39)
    brush = noise(27,810)
    tint *= .86
    for i in range(960):
        x,y = r(0,size-15),r(0,size-18)
        tint[y:y+r(15,193),x:x+r(12,241)] *= rand(.978,1.031)
    def stamp(x,y,w,n,z,value):
        h[y:y+n,x:x+w] = z
        tint[y:y+n,x:x+w] *= value
    def cell(x,y,w,n,depth):
        # Interleaved seams with short diagonal steps at high-stress joints.
        pigment = rand(.882,1.084)
        elev = rand(.09,.23)
        stamp(x,y,w,n,-.25,.475*pigment)
        stamp(x+1,y+1,w-1,n-1,elev,2.08)
        if w<17 or n<17:
            return
        if w>107 and n>69 and depth>0 and coin()<.84:
            if coin()<.55 or n<83:
                a = r(34,w-26)
                cell(x+1,y+1,a-1,n-1,depth-1)
                cell(x+a,y+1,w-a,n-1,depth-1)
            else:
                b = r(22,n-29)
                cell(x+1,y+1,w-1,b-1,depth-1)
                cell(x+1,y+b,w-1,n-b,depth-1)
            return
        if coin()<.65:
            for i in (x+3,x+w-5):
                for j in (y+3,y+n-5):
                    stamp(i,j,2,1,-.3,.47)
                    stamp(i,j+1,2,1,elev+.07,1.27)
        if w<28 or n<22:
            return
        if coin()<.44:
            ww = r(6,w-17)
            hh = r(4,n-13)
            u,v = x+r(4,w-ww-4),y+r(4,n-hh-4)
            stamp(u,v,ww,hh,elev-.21,.56)
            stamp(u+1,v+1,ww-2,hh-2,elev+rand(-.04,.27),rand(1.04,2.12))
            if ww>18 and hh>11:
                stamp(u+5,v+4,ww//2,2,elev-.11,.41)
        if coin()<.61:
            stamp(x+6,y+n-9,11,2,elev-.02,.55)
            for i in range(3):
                stamp(x+6+i*5,y+n-5,3,1,elev,.45)
        if n>29 and w>52 and coin()<.052:
            k,j = r(20,w-19),r(12,n-13)
            stamp(x+7,y+7,k,j,elev-.15,.24)
            for i in range(2,k-4,4):
                stamp(x+8+i,y+9,2,j-4,elev+.13,2.45)
        if n>61 and w>72 and coin()<.26:
            for j in range(3):
                stamp(x+w-9-j*5,y+7,3,r(11,26),elev-.24,.345)
        if w>113 and coin()<.37:
            a = r(12,31)
            for i in range(a):
                stamp(x+i+w//2,y+n//2+i//2,2,3,elev-.11,.7)
            stamp(x+a+w//2,y+n//2+a//2,w//3,2,elev-.07,.48)
    y = 0
    while y<size:
        n = min(size-y,r(56,181))
        if size-y-n<35:
            n = size-y
        x = 0
        while x<size:
            w = min(size-x,r(67,289))
            if size-x-w<39:
                w = size-x
            cell(x,y,w,n,3)
            x += w
        y += n
    for i in range(2800):
        x,y = r(0,size-25),r(0,size-12)
        stamp(x,y,r(9,63),1,rand(-.05,.21),rand(.74,1.09))
    # Service labels, hinges and exposed strips within shadowed recesses.
    for i in range(290):
        x,y = r(0,size-41),r(0,size-28)
        if coin()<.91:
            for j in range(5):
                stamp(x,y+3*j,r(8,19),1,.21,rand(.3,.68))
        else:
            a,b = r(34,71),r(16,21)
            stamp(x,y,a,b,-.13,.49)
            for j in range(4):
                stamp(x+1,y+2+3*j,a-4,2,.1,rand(1.08,1.74))
            for j in range(4,a-5,11):
                stamp(x+j,y,3,b,.2,1.58)
    # Salt bloom and polished streaks are reflected in roughness as well as
    # value. Sparse, oriented grain keeps glancing reflections off the deck.
    tint *= cladding+.014*brush
    tint += chalk*.71
    h += .009*brush+.027*patina
    dx = (np.roll(h,1,axis=1)-np.roll(h,-1,axis=1))*.939
    dy = (np.roll(h,1,axis=0)-np.roll(h,-1,axis=0))*.939
    div = np.sqrt(1+dx*dx+dy*dy)
    rough = .859+.064*patina+.013*brush+(1.-tint)*.169-.193*chalk
    pack = np.stack([.5+.5*dx/div,.5+.5*dy/div,tint,rough],axis=-1)
    data = np.rint(np.clip(pack,0,1)*255).astype('u1')
    data[:,:,:2] = (data[:,:,:2].clip(0,253)+2) & 252
    data[:,:,2:] &= 252
    return data

def material_images(data):
    # Packed images leave the .blend editable and self-contained.
    profiles = json.loads((dest/'th07-surfaces.json').read_text(encoding='utf-8'))
    size = len(data)
    def image(name,array):
        a = bpy.data.images.new(name,width=size,height=size,alpha=False,is_data=True)
        rgba = np.ones((size,size,4),dtype=np.float32)
        rgba[:,:,:3] = array
        a.pixels.foreach_set(rgba.ravel())
        a.update()
        a.pack()
        return a
    x,y,t,r = (data[:,:,k].astype('f4')/255 for k in range(4))
    norm = image('WJM | rolled plate · tangent',np.stack((x,y,.5+.5*np.sqrt(
        np.maximum(0,1-(x*2-1)**2-(y*2-1)**2))),axis=-1))
    pigment = image('WJM | rolled plate · reflectance',np.stack((t,t,t),axis=-1))
    wear = image('WJM | rolled plate · roughness',np.stack((r,r,r),axis=-1))
    for name,mat in mats.items():
        if palette[name]['emission'] or name in (sea,hole):
            continue
        tree = mat.node_tree
        p = tree.nodes['Principled BSDF']
        metallic,roughness = profiles[name[:2]]
        mat.metallic = metallic
        mat.roughness = roughness
        p.inputs['Metallic'].default_value = metallic
        def node(kind,x,y,img=None):
            nd = tree.nodes.new('ShaderNode'+kind)
            nd.location = (x,y)
            if img:
                nd.image = img
            return nd
        base = node('TexImage',-1010,435,pigment)
        tint = node('MixRGB',-565,378)
        tint.blend_type = 'MULTIPLY'
        tint.inputs[0].default_value = 1
        tint.inputs[1].default_value = p.inputs['Base Color'].default_value
        tree.links.new(base.outputs[0],tint.inputs[2])
        tree.links.new(tint.outputs[0],p.inputs['Base Color'])
        gloss = node('TexImage',-1010,113,wear)
        roughen = node('Math',-559,110)
        roughen.operation = 'MULTIPLY'
        roughen.inputs[1].default_value = roughness*1.16
        tree.links.new(gloss.outputs[0],roughen.inputs[0])
        tree.links.new(roughen.outputs[0],p.inputs['Roughness'])
        normal = node('TexImage',-1008,-217,norm)
        bump = node('NormalMap',-565,-142)
        tree.links.new(normal.outputs[0],bump.inputs['Color'])
        tree.links.new(bump.outputs[0],p.inputs['Normal'])
    if args.fbx:
        out = art/'Interchange'
        out.mkdir(exist_ok=True)
        for layer,filename in [(norm,'normal-opengl'),(pigment,'reflectance'),(wear,'roughness')]:
            layer.save(filepath=str(out/(filename+'.png')))
        (out/'materials.json').write_text(json.dumps({
            name:dict(spec,metal=mat.metallic,roughness=mat.roughness,
                      texture=not spec['emission'] and name not in (sea,hole))
            for name,mat in mats.items() for spec in (palette[name],)
        },ensure_ascii=False,indent=2),encoding='utf-8')
        bpy.ops.export_scene.fbx(filepath=str(out/'TH-07.fbx'),object_types={'MESH'},
            bake_anim=False,add_leaf_bones=False,use_triangles=True,path_mode='STRIP',
            axis_forward='-Y',axis_up='Z',apply_unit_scale=True,apply_scale_options='FBX_SCALE_UNITS')

def unwrap():
    for obj in ships:
        m = obj.data
        coords = np.empty((len(m.vertices),3),dtype='f4')
        m.vertices.foreach_get('co',coords.ravel())
        idx = np.empty(len(m.loops),dtype='i4')
        m.loops.foreach_get('vertex_index',idx)
        normals = np.empty((len(m.polygons),3),dtype='f4')
        counts = np.empty(len(m.polygons),dtype='i4')
        m.polygons.foreach_get('normal',normals.ravel())
        m.polygons.foreach_get('loop_total',counts)
        axis = np.repeat(np.argmax(np.abs(normals),axis=1),counts)
        p = coords[idx]
        row = np.arange(len(idx))
        uv = np.column_stack((p[row,np.where(axis==0,1,0)],p[row,np.where(axis==2,1,2)]))/PITCH
        uv += np.column_stack((axis*.137,axis*.375))
        layer = m.uv_layers.new(name='Plate coordinates',do_init=False)
        layer.uv.foreach_set('vector',np.asarray(uv,dtype='f4').ravel())
        m.update()

details = random.Random(633)
def reliefs(p,vs,d,margin,color):
    for (a,b),(x,y) in zip(vs,vs[1:]+vs[:1]):
        length = hypot(x-a,y-b)
        if length<263 or details.random()<.24:
            continue
        u,v = (x-a)/length,(y-b)/length
        edge = Plane(p(a,b,d),p.u*u+p.v*v,p.v*u-p.u*v,p.n)
        l,r = length*.17,length*.81
        # Thin die-cut lips, lock sets, paired index lines and witness marks.
        edge.tile(l,margin,r,margin+1.65,.55,storm)
        edge.tile(l+2,margin+1.65,r-6,margin+2.8,.67,bore)
        if details.random()<.51:
            for x0 in [l+6,r-34]:
                edge.box(x0,margin-5,x0+21,margin+4,2.6,6,slab,1,lod=2)
                edge.tile(x0+4,margin-2,x0+12,margin+1,3.1,black)
        if length>454:
            xx = details.uniform(.35,.62)*length
            edge.tile(xx-41,margin-7,xx+43,margin-4,.56,gun)
            edge.box(xx-31,margin+8,xx+19,margin+17,2.4,5,slab,2,lod=2)
            edge.tile(xx-28,margin+11,xx+5,margin+15,3,gun)
            for k in range(3):
                i = xx+24+7*k
                edge.tile(i,margin+8,i+4,margin+19,.58,brass if k==0 else gun)
        for k in range(int((r-l)/43)):
            z = l+k*43
            edge.tile(z,margin+5,z+3,margin+8,.51,gun)

class Visibility:
    """Cosine-weighted hemispheres at two length scales, never a baked sun."""
    def __init__(self,tree,samples):
        self.tree = tree
        self.rays = []
        for i in range(samples):
            r = math.sqrt((i+.5)/samples)
            angle = i*pi*(3.-math.sqrt(5.))
            self.rays.append((r*cos(angle),r*sin(angle),math.sqrt(1.-r*r)))
    def bake(self,xyz,normals):
        values = np.full((len(xyz),2),255,dtype='u1')
        if not self.rays:
            return values
        n = len(self.rays)
        for i,(pos,normal) in enumerate(zip(xyz,normals)):
            v = V(normal)
            a = v.orthogonal().normalized()
            b = v.cross(a)
            origin = V(pos)+v*.55
            near,far = 0.,0.
            for u,w,h in self.rays:
                ray = a*u+b*w+v*h
                dist = self.tree.ray_cast(origin,ray,630)[3]
                if dist is not None:
                    near += max(0.,1.-dist/58.)**2
                    far += 1.-dist/630.
            values[i] = [round(255*max(0.,1.-near/n)),round(255*max(0.,1.-far/n))]
        return values

def encode(tree,texels):
    # One mesh per coating. Sort complete parts by range, then delta-code
    # the corner index stream so coplanar corners stay shared after export.
    bake = Visibility(tree,args.rays)
    batches = collections.defaultdict(list)
    for obj in ships:
        m = obj.data
        m.calc_loop_triangles()
        def read(seq,field,t,count=1):
            v = np.empty(len(seq)*count,dtype=t)
            seq.foreach_get(field,v)
            return v if count==1 else v.reshape((-1,count))
        xyz = read(m.vertices,'co','f4',3)[read(m.loops,'vertex_index','i4')]
        normals = read(m.polygons,'normal','f4',3)
        counts = read(m.polygons,'loop_total','i4')
        tri = read(m.loop_triangles,'loops','i4',3)
        faces = read(m.loop_triangles,'polygon_index','i4')
        ids = read(m.polygons,'material_index','i4')[faces]
        lod = read(m.attributes['distance_lod'].data,'value','i4')[faces]
        ns = np.repeat(normals,counts,axis=0)
        for mat,slot in enumerate(m.materials):
            for tier in range(3):
                ids_t = tri[(ids==mat)&(lod==tier)].ravel()
                if not len(ids_t):
                    continue
                sel,local = np.unique(ids_t,return_inverse=True)
                batches[slot.name].append((tier,xyz[sel],ns[sel],local.ravel()))
    stream = bytearray()
    meta = dict(ports=ports,batches=[],pitch=PITCH,size=len(texels),rays=args.rays)
    # In game metres, Three.js looks down -Z. The axis permutation has a
    # positive determinant so the original Blender triangle order is kept.
    pos_scale = np.asarray((20,24,6),dtype='f4')
    meta['scale'] = pos_scale.tolist()
    for name,items in sorted(batches.items()):
        verts = []
        normals = []
        elems = []
        lod = [0,0,0]
        n = 0
        for level,v,ns,ids in sorted(items,key=lambda item:item[0]):
            verts.append(v)
            normals.append(ns)
            elems.append(ids+n)
            n += len(v)
            lod[level] += len(ids)
        xyz,ns = np.concatenate(verts),np.concatenate(normals)
        if np.min(np.linalg.norm(ns,axis=1))<.98:
            raise ValueError('Invalid normals for '+name)
        data = np.empty((n,12),dtype='u1')
        pos = np.rint((xyz[:,[1,2,0]]-np.asarray([0,0,5000]))*pos_scale)
        if np.max(np.abs(pos))>32767:
            raise ValueError('Vertex out of bounds')
        data[:,:6] = np.ascontiguousarray(pos,dtype='<i2').view('u1').reshape((-1,6))
        data[:,6:9] = np.rint(ns[:,[1,2,0]]*127).astype('i1').view('u1')
        data[:,9] = np.argmax(abs(ns),axis=1)
        if palette[name]['emission'] or name in (hole,sea):
            data[:,10:] = 255
        else:
            data[:,10:] = bake.bake(xyz,ns)
        stream.extend(data.tobytes())
        indices = np.concatenate(elems)
        delta = np.diff(indices,prepend=0)
        if max(abs(delta))>32767:
            raise ValueError('Non-local face')
        stream.extend(delta.astype('<i2').tobytes())
        meta['batches'].append(dict(name=name,**palette[name],count=n,levels=np.cumsum(lod).tolist(),
            texture=not palette[name]['emission'] and name not in (hole,sea)))
        print('Packed',name,n,'corners',flush=True)
    stream.extend(texels.tobytes())
    hdr = json.dumps(meta,separators=(',',':'),ensure_ascii=False).encode()
    hdr += b' ' * (-len(hdr)%4)
    payload = struct.pack('<8sI',b'WJMTH001',len(hdr))+hdr+stream
    blob = gzip.compress(payload,compresslevel=6,mtime=0)
    tmp = dest/'tianheng.wjm.tmp'
    tmp.write_bytes(blob)
    tmp.replace(dest/'tianheng.wjm')
    print('TH-07',len(payload),'bytes,',len(blob),'compressed,',len(ports),'drives',flush=True)
    print('Triangles at each range:',np.sum([m['levels'] for m in meta['batches']],axis=0)//3)
