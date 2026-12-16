"""Silhouettes and cut of the seven field costumes, built on the court armature."""
from sculpt import *
from paint import skin
from costumes import dress, fitted_jacket
from heads import portrait

# Shoulder socket, chest, waist, pelvis, sleeve radius, thigh width, boot.
reach,chest,waist,hips,sleeve,thigh,boot={
    'knight':(10.2,10.7,6.25,7.2,3.15,3.8,2.53),
    'keeper':(8.3,8.25,5.3,6.7,2.28,3.15,2.05),
    'groundskeeper':(11.1,12.1,7.4,8.6,3.87,4.21,2.84),
    'cowboy':(9,9.3,5.7,6.9,2.66,3.37,2.36),
    'pilot':(7.45,7.72,4.92,6.8,2.32,3.24,2.04),
    'witch':(7.15,7.32,4.57,6.47,2.11,3.06,1.96),
    'captain':(9.2,9.42,5.42,6.83,2.44,3.48,2.24)
}[skin]
# Guard, drift, brawler's crouch, drawing hand, runner, spell weave, salute.
# Upper-arm and elbow turns in bind space, free hand first.
poses={
    'knight': ((-12,0,-25),(-37,-8,10),(13,2,21),(-32,12,-3)),
    'keeper': ((-24,0,-31),(-78,-26,-22),(5,0,22),(-18,0,-8)),
    'groundskeeper': ((9,-7,-36),(-70,9,17),(-18,5,34),(-64,8,-33)),
    'cowboy': ((-4,0,-19),(-17,-10,6),(15,6,24),(-50,12,-43)),
    'pilot': ((-16,6,-24),(-50,-20,20),(35,0,41),(-42,0,-13)),
    'witch': ((-21,-6,-42),(-96,-11,-38),(-3,5,27),(-29,12,-11)),
    'captain': ((7,5,-32),(-60,16,48),(-12,0,18),(-26,0,7))
}
def wave(angles,offset):
    return [tuple(a+d*f for a,d in zip(angles,offset)) for f in (0,.5,1,.35,0)]

stance={name:wave(angles,change) for name,angles,change in zip(
    ('ArmL','ForeL','ArmR','ForeR'),poses[skin],
    ((3,1,-3),(-9,-5,-2),(-4,1,3),(-7,2,3)))}
# Counterbalance the leading foot with a torso lean and shoulder angle.
stance['Torso']=wave({
    'knight':(4,10,-5),'keeper':(12,1,7),'groundskeeper':(9,12,2),
    'cowboy':(-4,16,-6),'pilot':(10,16,7),'witch':(-4,1,-9),'captain':(-3,9,5)
}[skin],(-3,2,1))
stance['Head']=wave((0,-4,0),{
    'knight':(-6,8,1),'keeper':(5,-9,-8),'groundskeeper':(3,5,5),'cowboy':(5,-11,4),
    'pilot':(-3,12,7),'witch':(-7,-9,-7),'captain':(-4,6,4)}[skin])
if skin=='captain': stance['ForeR']=wave((-60,0,2),(-72,17,-33))
if skin=='witch': stance['HandL']=wave((20,3,-14),(24,45,26))
if skin=='pilot': stance['ForeL']=wave((-44,0,6),(-57,21,6))

plate = skin=='knight'
giant = skin=='groundskeeper'
fine = skin in ('witch','pilot')
depth = 5.85 if giant else 5.35 if plate else 4.58
torso=[(47,0,0,4,2.75),(44.6,0,-.4,chest,depth*.86),
    (41,0,.18,chest*.98,depth),(38.6,0,.1,chest*.87,depth*.91),
    (36.1,0,.05,(chest*.87+waist)/2,depth*.825),
    (33,0,0,waist,depth*.72),(29,0,0,hips*.94,4),(25,0,-.4,hips,3.8)]
if skin in ('witch','keeper','pilot'):
    torso[4]=(36.1,0,.05,(chest*.87+waist)/2,3.78)
fitted_jacket(skin,torso)
loft(body,'skin' if skin!='keeper' else 'ink',[(51,0,.4,2.35,2.6),(44,0,0,3.12,3.15)],10)
loft(body,'sash' if skin=='witch' else 'boot',[(33,0,0,waist+.35,4.34),(31.4,0,0,(waist+hips)/2+.46,4.56),
     (29.35,0,0,hips+.21,4.48)],14,lambda x,y,z,i,a:(x,y+.14*x,z))
jewel(body,'metal',-3.55,30.1,4.57,2.14,2.1,.78)
jewel(body,'boot',-3.55,30.1,5.16,1.26,1.29,.44)
jewel(body,'metal',-3.55,30.1,5.46,.71,.85,.25)

for s,side in [(-1,'L'),(1,'R')]:
    x=reach*s
    arm=joint('Arm'+side,(x,43.5,0),body)
    fore=joint('Fore'+side,(x,35,0),arm)
    hand=joint('Hand'+side,(x,26,0),fore)
    tail=joint('Tail'+side,(s*5,28,-1),body)
    k=sleeve
    exposed=skin in ('knight','groundskeeper','cowboy','pilot')
    loft(arm,'skin' if exposed else 'wool',[(45.6,x,0,k*.75,k*.8),(43,x,0,k*1.19,k*1.18),
        (39.3,x,0,k,k*1.09),(36.1,x,0,k*.8,k*.81),(35,x,0,k*.86,k*.91,between(arm,fore)),
        (33,x,0,k*1.02,k*1.06,fore),(28,x,0,k*.62,k*.68,fore),(26,x,0,k*.54,k*.58,fore)],9)
    if skin in ('pilot','cowboy','groundskeeper','keeper','captain'):
        loft(arm,'boot' if skin=='pilot' else 'wool',
            [(46,x,0,k*.87,k*.96),(43,x,0,k*1.32,k*1.33),(39,x,0,k*1.14,k*1.22),
             (37.6,x,0,k*1.08,k*1.13)],9)
        if exposed or skin=='captain':
            loft(arm,'silk',[(39.5,x,0,k*1.1,k*1.17),(38.8,x,0,k*1.34,k*1.4),(37.85,x,0,k*1.19,k*1.26),
                 (36.9,x,0,k*1.23,k*1.31)],9,lambda a,y,z,i,t:(a,y+.66*s*sin(t),z))
    long=skin in ('captain','witch','knight','keeper')
    y=34.2 if long else 30
    w=3.45 if plate else k*1.13 if long else k*.92
    loft(fore,'lining' if plate else 'cuff' if long else 'boot',
         [(y,x,0,w*1.16,w*1.21),(y-1.4,x,0,w,w*1.1),(26.9,x,0,2.02,2.33)],9,
         lambda a,h,z,i,t:(a,h+(.97 if i==0 else .16)*s*sin(t),z))
    if plate or giant:
        loft(fore,'metal',[(y+.27,x,0,w*1.21,w*1.25),(y-.61,x,0,w*1.18,w*1.2)],9,
            lambda a,h,z,i,t:(a,h+.97*s*sin(t),z),False)
    if skin=='witch':
        lock(fore,'tail',[(x,33.8,-.44,2.08,2.28),(x+s*.67,31,-1.25,2.18,1.62),
             (x+s*(1.27 if s>0 else 2.14),27.1 if s>0 else 25.1,-1.75,.05,.06)])
    f=1.28 if giant or plate else .96
    loft(hand,'lining' if plate else 'glove',[(27.2,x,0,1.49*f,1.61*f),(25.2,x,0,1.67*f,2.05*f),
         (23.8,x,0,1.28*f,1.82*f)],8)
    for i in range(4):
        z=(1.32-.88*i)*f
        lock(hand,'glove',[(x,24.68,z,.74*f,.52*f),(x+.2*s,22.95+.19*i,z,.59*f,.46*f),
             (x-s*(.92 if fine else 1.35),22+.43*abs(i-1),z,.28,.3)])
    lock(hand,'glove',[(x-.28*s,26,1,.81,.73),(x-1.4*s,24.9,1.72,.82,.79),(x-1.55*s,23.6,1.51,.31,.42)])

    x=s*(3.6 if giant else 3.17)
    leg=joint('Thigh'+side,(x,27,0))
    shin=joint('Shin'+side,(x,14.65,0),leg)
    foot=joint('Foot'+side,(x,2.3,0),shin)
    w=thigh
    trouser='silk' if skin=='pilot' and s<0 else 'wool' if skin=='witch' and s<0 else 'glove'
    loft(leg,trouser,[(27.9,x,0,w*.94,3.8),(24.1,x,0,w,3.95),(19.5,x,0,w*.86,w),
        (16,x,0,w*.74,2.84),(14.7,x,.25,w*.63,2.55,between(leg,shin)),(13,x,0,2.14,2.54,shin),
        (6,x,0,1.69,2.1,shin)],10)
    if skin in ('cowboy','pilot','groundskeeper'):
        # Chaps and garter buckles break up the repeated dark leggings.
        h={'cowboy':21,'pilot':19,'groundskeeper':17.5}[skin]
        loft(leg,'boot',[(h+1.7,x,.1,w*1.05,4.25),(h-.5,x,.1,w*1.04,4.2)],10,
             lambda a,y,z,i,t:(a,y+.94*s*sin(t),z),False)
        jewel(leg,'metal',x+s*.95,h+.54,4.12,.72,.8,.41)
    k=boot
    high=14.3 if skin in ('captain','knight','witch') else 11.3
    loft(shin,'lining' if plate else 'boot',[(high,x,0,k*1.34,k*1.47),(high-2,x,0,k*1.18,k*1.32),
        (6.8,x,0,k*.91,k*1.12),(4,x,0,k*.86,k*1.02)],9,lambda a,y,z,i,t:(a,y+1.74*cos(t) if i==0 else y,z))
    loft(shin,'tail' if skin=='pilot' else 'metal' if skin!='keeper' else 'wool',[
        (high+.4,x,0,k*1.38,k*1.53),(high-.66,x,0,k*1.35,k*1.45)],9,
        lambda a,y,z,i,t:(a,y+1.74*cos(t),z),False)
    if plate:
        jewel(shin,'lining',x,14.3,2.38,2.95,3.36,1.46)
        lock(shin,'metal',[(x,14.9,3.87,.56,.28),(x,9,3.15,.26,.3),(x,5,2.6,.03,.03)])
    elif skin in ('pilot','groundskeeper','keeper'):
        for i in range(3):
            h=6.6+i*1.5
            lock(shin,'metal' if skin!='keeper' else 'boot',[(x-1.4,h,2,.22,.2),(x,h+.56,k*1.31,.3,.2),(x+1.46,h+1,2,.16,.2)])
    loft(foot,'lining' if plate else 'boot',[(5,x,0,k*.91,k),(2.9,x,.34,k,2.42),(2.1,x,1.52,k,3.68),
        (.97,x,2.1,k*1.1,4.58),(.15,x,2,k*1.06,4.45)],9,lambda a,y,z,i,t:(a+.099*s*z,y,z))
    if skin not in ('pilot','keeper'):
        lock(foot,'metal',[(x+s*.4,2.25,4.4,.58,.25),(x+s*.5,1.55,5.66,1.13,.34),
             (x+s*.6,.79,6.88,.04,.05)],(0,1,0))
    dress(skin,s,arm,tail,reach)

portrait(skin)

