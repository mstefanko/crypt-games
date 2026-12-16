"""Costume-specific swatches and embroidery. Reuse islands, not palettes."""
from PIL import ImageOps

def paint(skin, tiles, tile, p, line):
    def dyes(name,low,mid,high,stops=(15,75,190)):
        tiles[name]=ImageOps.colorize(tiles[name].convert('L'),'#'+low,'#'+high,'#'+mid,blackpoint=stops[0], midpoint=stops[1], whitepoint=stops[2])

    # Darkest recess, local colour, lit fold.
    wool,hair={
        'knight': ('252442 65557b a39abc','161428 402138 844132'),
        'keeper': ('0e1624 225144 588369','111523 151930 17253a'),
        'groundskeeper': ('1e1527 623730 a15b3c','50405a ac848a fff2ca'),
        'cowboy': ('290e25 9e2940 ed5444','131426 462238 86483b'),
        'pilot': ('2c1726 804136 c86e3d','521733 c42b16 ff7838'),
        'witch': ('21142d 632976 a64c97','521538 991731 f4472e'),
        'captain': ('12112e 253577 5063a0','0c1026 261836 674059'),
    }[skin]
    dyes('wool',*wool.split(),(16,67,130))
    dyes('hair',*hair.split(),(105,188,244))
    dyes('hat',*wool.split(),(21,74,126))
    if skin in ('pilot','cowboy','groundskeeper'):
        dyes('boot','19112a','593042','c67335',(16,60,143))
    if skin=='keeper':
        dyes('cuff','0e1523','265344','90b98a')
    # Bright steel with blue reflected planes and a sharp, broken specular line.
    tile('lining','8893b8')
    p('443955',-5,-6,21,-6,32,64,39,43,50,102,-6,106)
    p('ddd7df',23,-6,53,-6,43,24,61,28,52,82,44,99)
    p('fff6de',34,-6,50,-6,43,23,57,24,41,45)
    p('a5b7e5',55,68,78,8,74,63,106,15,105,55,71,90)
    p('494467',49,106,106,64,106,106)
    line('f9edd9',2.1,12,29,51,23,83,11)
    line('18192f',3,-6,90,35,97,74,92,106,78)
    if skin=='knight': return
    if skin in ('witch','pilot'):
        tile('lining','841b37' if skin=='witch' else 'a22c1d')
        p('501835',-6,-6,28,1,64,79,44,62,57,106,-6,106)
        p('eb4526',42,0,73,-5,67,20,88,16,81,72,71,46,70,76)
        line('42102c',2,1,-5,26,36,30,55,46,80)
    gold,light,dark='ed9c32','fff0a3','391932'
    if skin=='cowboy':
        tile('tail','96203a')
        p('cb3841',-5,-6,47,2,17,18,78,36,58,40,33,28,60,68,-5,31)
        p('56122f',14,0,70,16,48,18,77,54,60,45)
        p('771532',82,-5,105,-5,105,85,28,83,52,78,9,52,43,54,70,72)
        for i in range(0,100,10):
            line(gold,2.2,i,89,i+5,72,i+10,89)
            p('ce5a38',i+3,87,i+5,79,i+7,87)
        line(light,2,-6,90,106,90)
        p(dark,-6,93,106,93,106,106,-6,106)
    elif skin in ('groundskeeper','pilot','keeper'):
        low,mid,hi,tip={
            'groundskeeper': ('693138','ce6c1e','ffac28','ffe074'),
            'pilot': ('814843','c58b61','ffd59e','fff7d8'),
            'keeper': ('11192b','1c443c','367059','6c9172'),
        }[skin]
        tile('tail',mid)
        p(low,-5,0,6,25,32,49,22,53,54,97,18,73,4,79,-5,23)
        p(hi,13,-5,88,3,78,24,100,17,74,47,76,37,55,66,55,51)
        p(tip,35,1,72,2,57,14,69,15,48,31,52,22)
        p(low,100,6,81,44,93,37,73,66,101,46)
        if skin=='keeper':
            for i in range(4,95,15):
                line(low,1.7,i,74,i+4,65,i+7,82)
                p(low,i,98,i-3,74,i+3,89)
    elif skin=='captain':
        tile('tail','202252')
        p('394687',-5,22,31,-6,13,33,23,22,13,60)
        p('161838',24,101,52,8,50,61,88,4,76,63,100,41,105,106)
        line(gold,5,1,-6,2,107)
        line(gold,6,-6,94,106,94)
        line(light,1.5,1,37,2,93,45,94)
        line(gold,3,5,91,12,82,14,62,10,58,7,62,9,66,12,65)
        line(gold,3,13,80,25,76,29,81,24,85,21,82)
        p(gold,10,52,16,39,17,24,20,42,13,57)
        p(gold,14,64,20,51,27,47,23,59)
        for i in range(40,100,20):
            p(gold,i,90,i+5,77,i+10,90)
    else:
        tile('tail','421e52')
        p('783372',15,-5,53,-6,30,70,35,46,17,89)
        p('26132e',57,5,52,74,82,0,70,73,96,35,84,94,31,105)
        p('ba5899',11,0,30,26,22,67)
        line('bd6c86',2.5,1,-5,1,106)
        for i in range(0,100,25):
            p(gold,i,105,i+12,67,i+24,103)
            p('562456',i+5,105,i+12,80,i+20,103)
            p(light,i+10,78,i+12,67,i+14,78)

