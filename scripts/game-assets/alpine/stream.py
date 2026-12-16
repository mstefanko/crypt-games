"""Bias-cut silk with a short upper-back fold on the fitted coats."""
from sculpt import *
from paint import skin

def folded():
    # Register each hinge at its corresponding fold, with both cut ends
    # tucked against the back. The body-weighted first row pins the knot.
    lift, setback = {
        'keeper': (.55, 0), 'groundskeeper': (.35, 1.5),
        'knight': (.2, .8), 'gentleman': (0, .55),
    }.get(skin, (0, 0))
    def position(point):
        x,y,z=point
        return x,y+lift,z-setback
    for name,parent,loc in [
        ('Sash',body,(3.6,44.8,-4.6)),
        ('Fold','Sash',(6,44,-6.5)),
        ('Pennant','Fold',(8.4,42.5,-7.3)),
        ('Tip','Pennant',(8.8,39.9,-7.5)),
    ]:
        joint(name,position(loc),parent)

    lock('Sash','sash',[
        position(point[:3])+point[3:] for point in [
            (2.55,45.5,-4.3,.4,.55),(3.9,44.7,-5.4,1.65,1.24),
            (5.65,43.9,-6.2,1.3,1.1),(6.4,43.7,-6.8,.23,.2),
        ]
    ])
    for rows in [
        [
            (body,[(2.5,45.7,-4.6),(3.2,44.5,-5.2),(3.7,43.7,-4.85)]),
            (between('Sash','Fold'),[(5.65,45.85,-6.15),(6,44,-6.7),(5.95,42.6,-6.22)]),
            (between('Fold','Pennant'),[(8.75,44,-7.1),(8.4,42.5,-7.75),(7.45,41.35,-7.25)]),
            (between('Pennant','Tip'),[(10.5,41.35,-7.65),(9.35,39.65,-7.95),(7.85,39.3,-7.3)]),
            ('Tip',[(9.7,37.95,-7.3),(8.55,38.05,-7.5),(7.1,37.05,-6.75)]),
        ],
        [
            ('Sash',[(3,44.7,-5.6),(4.2,44.45,-6.3),(5.8,44.45,-6.1)]),
            (between('Sash','Fold'),[(3.7,41.75,-6.3),(5.2,41.95,-7.35),(6.9,42.3,-7)]),
            ('Fold',[(4.65,39.2,-6.65),(5.55,39.2,-7.1),(6.95,40.1,-7.1)]),
            (between('Fold','Pennant'),[(4.1,37.2,-6.05),(5,37.8,-6.28),(6.3,37.45,-6.55)]),
        ],
    ]:
        grid('sash',[[vertex(position(point),weight) for point in row] for weight,row in rows])

folded()
