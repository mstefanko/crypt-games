import sys
skin = sys.argv[1]
from PIL import Image, ImageDraw
# Paint in local coordinates on each UV island. Center seams face away from
# the camera. Overscan the islands so mipmapping never picks up adjacent ink.
atlas = Image.new('RGB', (1024, 1024))
tiles = {}
def tile(name, base):
    global brush, page
    page = Image.new('RGB', (1024, 1024), '#'+base)
    tiles[name] = page
    brush = ImageDraw.Draw(page)

def xy(points):
    return [(round(48+x*9.27), round(48+y*9.27)) for x,y in zip(points[::2],points[1::2])]

def p(color, *points):
    brush.polygon(xy(points), '#'+color)

def line(color, width, *points):
    brush.line(xy(points), '#'+color, width=round(width*9.27), joint='curve')

ink, shade, navy, blue, violet = '151227', '211c39', '302942', '504768', '8d7791'
auburn, bronze, gold, sun = '683539','b87331','ffbb45','fff0a2'
ivory, white, sand, mauve = 'f5d8b7','fff2d9','cc9c89','875c65'
tile('wool',navy)
p(shade,-6,0,24,-6,34,36,46,50,25,43,41,106,-6,106)
p(ink,-6,102,14,40,18,78,29,82,37,106)
p(blue,26,-6,59,-6,42,12,50,31,36,24)
p('423755',45,44,68,29,63,-6,89,-6,74,31,79,55,68,45,56,96)
p(shade,53,106,73,70,67,91,104,46,106,106)
p('665570',34,1,48,3,42,6,44,12)
p(ink,5,0,9,34,16,48,7,39)
p('67536b',47,76,68,52,55,70)
line(ink,1,80,6,73,31,76,37)
tile('silk',ivory)
p(white,22,-6,53,-6,47,25,52,41,40,95,28,101,24,44)
p(sand,53,-6,81,-6,79,46,64,98,49,106,55,60,49,67,63,42)
p('ad7d77',75,11,105,-6,105,96,64,106,84,67,72,73)
p('b37c75',-6,99,23,36,15,96,48,80,22,104,-6,106)
line('975f58',.8,43,6,40,44,41,54,36,91)
p('c9937d',28,43,44,48,32,48,47,55,26,50)
p('fff8e6',32,48,43,50,39,53)
tile('boot','312035')
p(ink,-5,25,14,4,32,69,61,78,106,23,106,95,-5,97)
p('624052',31,-6,49,-6,48,43,34,61,39,37)
p('86545c',32,14,57,22,43,24)
p('513247',60,12,73,7,60,63,52,54)
line('bf8051',2,20,87,52,89,89,84)
p(bronze,38,74,49,56,60,74,48,65)
p(gold,44,68,49,56,53,62,49,61)
tile('metal',gold)
for x,c in [(0,auburn),(15,bronze),(33,sun),(43,'fffad6'),(54,'de7e2a'),(73,bronze),(83,sun)]:
    p(c,x-5,-6,x+6,-6,x+15,106,x,106)
p('fff3ac',0,35,75,25,76,28,30,35)

p('cb6e32',0,96,100,82,106,106,-5,106)
tile('face','f5b082')
tile('hair','ffe3bf')
p('fffaeb',14,-4,36,29,47,8,77,21,63,45,68,41,41,79,50,54,23,82)
p('bf877c',-6,-6,18,4,24,43,12,37,42,104,-6,106)
p('d29e8d',63,94,90,12,85,53,105,23,106,106,29,106,62,82)
p('ab7776',26,9,37,30,48,20,35,34)
p('8c5861',14,56,23,61,43,87,27,74)
tile('hat','211b33')
p('352941',14,-6,56,-6,47,31,46,81,23,85)
p('55415b',31,-6,43,-6,37,70,32,44)
p('44334d',63,-6,73,-6,61,71)
p(ink,68,100,80,0,105,-6,105,105,-6,105,-6,57,25,77,34,71,57,86)
line('86617a',1.5,-6,2,36,2,66,2,106,2)
tile('sash','3bcdc4')
p('106589',-6,56,21,79,52,43,45,81,106,20,106,106,-6,106)
p('173654',55,106,86,53,82,74,106,59,106,106)
p('b2ffda',-5,0,49,2,27,34,9,39,33,9)
p('75f2da',29,39,73,-6,57,25,71,18,43,48,47,33)
tile('tail','282341')
p('453857',12,-6,46,20,30,57,38,47,17,101,12,72,26,32)
p('584563',13,67,33,26,28,51)
p(ink,37,93,65,8,59,41,86,-4,76,68,69,48,59,97)
p('453350',66,102,93,45,87,83,105,69,106,106)
p('726082',85,67,94,30,98,70)
line(ink,3,8,0,14,31,9,71,10,102)
p(bronze,-5,-5,4,-5,4,54,9,78,31,68,25,90,56,76,53,95,102,87,106,106,-6,106)
p(gold,0,-5,3,-5,3,57,7,81,29,70,22,93,54,79,49,96,102,89,104,101,-6,104)
p(navy,7,92,24,76,15,95,12,85)
p(ink,30,96,48,85,39,96,37,91)
line(sun,1.5,1,43,2,74,6,83,25,73)
p(sun,4,93,12,86,6,98)
line(bronze,1,97,-5,95,30,97,105)
# A plume embroidered along each outer hem repeats the hat ornament.
line(gold,1.65,6,83,13,74,13,66,9,60,9,52)
p(gold,13,69,16,58,23,52,21,61)
p(sun,14,67,19,56,23,52)
p(gold,10,60,6,54,6,42,10,50)
p(gold,9,57,11,47,16,41,15,50)
p(sun,9,45,8,36,10,30,12,38)
line('877084',1.5,43,87,46,69,54,54)
line(ink,1.3,2,102,41,101,98,100)
p(gold,82,91,87,77,89,85,94,73,95,94)
p(sun,88,86,93,77,92,87)
tile('cuff',navy)
p(ink,2,0,28,0,26,76,59,88,-6,94)
p(blue,41,0,58,0,46,67)
p(gold,0,73,34,75,50,28,65,74,103,71,106,88,-6,88)
p(navy,45,67,50,47,55,67,50,79)
p(sun,46,40,50,15,54,40,50,49)
line(sun,3,16,78,47,79,72,80)
tile('vest','df963d')
p('ffce75',23,-6,51,-6,47,69,55,99,25,99)
p('8e4631',57,-6,76,10,60,53,72,49,57,83)
line('692f2d',1,50,0,50,104)
for y in (25,50,75):
    p(ink,52,y,55,y-6,58,y,55,y+7)
    p(sun,53,y,55,y-4,56,y,55,y+3)
tile('collar',ink)
p(navy,0,0,97,0,81,23,21,61)
p(blue,1,6,97,3,43,21)
line('0d0b21',4,13,-5,13,106)
line('625274',2.4,15,10,15,37,37,50)
line(gold,10,3,-5,3,106)
line(sun,2,2,5,2,46)
tile('ink',ink)
tile('skin','e7946c')
p('fbc08e',18,15,66,-5,54,61,49,78,37,66)
p('b46350',-6,60,56,85,106,55,106,106,-6,106)
tile('lining','482342')
p('763451',30,1,84,-6,51,66,26,94)
tile('glove','25192f')
p('554056',20,43,54,8,69,31,36,71)
p(ink,44,81,80,23,86,99)

# Skin, shadow, reflected light, iris. The small facial planes have a wider
# value range than the lower body so the eyes survive the court camera.
complexions = {
    "gentleman": ("f7c9a6","ac6968","ffebcf","19c9c6"),
    "knight": ("cd764c","773b40","ffa96b","64eaff"),
    "pilot": ("d98457","793841","ffc183","64eaaf"),
    "witch": ("f6a274","a84254","ffddab","fcbc32"),
    "captain": ("bd653c","703547","ffb66e","8fffe5"),
    "groundskeeper": ("d78a58","7d3c45","ffc181","85daff"),
    "cowboy": ("b96d42","6b3441","f6aa6d","e78b23"),
    "keeper": ("282134","0f1023","322538","ffe856"),
}
base, shadow, glow, iris = complexions[skin]
if skin != "gentleman":
    tile("skin",base)
    p(shadow,-6,-6,22,12,35,73,56,105,-6,105)
    p(glow,27,0,51,6,38,12,52,29,32,19)
    p(shadow,105,11,69,39,89,36,62,83,106,62)
    line(shadow,1,48,48,59,46,48,55)

def expression(mood):
    hidden = skin == 'keeper'
    fine = skin in ('witch','pilot')
    tile('face',shadow)
    if not hidden:
        p(base,20,0,72,0,70,56,53,78,55,90,43,101,28,84)
        p(glow,28,25,62,22,51,50,62,55,56,62,49,58,48,73,40,71,34,60)
        p(glow,43,80,53,80,50,92,45,89)
        p(shadow,50,41,53,65,50,69,47,65,50,66)
        p('662f3b',47,66,51,67,54,64,52,69)
        if skin in ('captain','cowboy','groundskeeper'):
            p(shadow,32,64,41,70,46,74,58,73,66,62,65,105,30,105)
            for x in range(39,62,3): line('5b3141',.7,x,84,x-1,88)
    for s in (-1,1):
        def eye(col,*pts):
            p(col,*[v if i%2 else 50+s*v for i,v in enumerate(pts)])
        raise_brow = 5 if s < 0 and skin in ('gentleman','pilot','witch') else 0
        brow = 45+(3 if mood==2 else 0)-raise_brow
        if not hidden:
            eye(shadow,1,44,12,34,18,37,11,55,5,58)
            eye('783c47',1,49,12,39,18,40,11,50,5,53)
            eye(ink,1,brow,12,34-raise_brow,18,36-raise_brow,12,38-raise_brow,3,brow+2)
            eye('823d47',10,57,17,49,14,55)
            if fine: eye('d65850',9,56,18,53,16,60)
        if mood == 1:
            eye(ink,2,51,8,53,16,47,11,55,6,55)
            continue
        eye(ink,1.6,50,11,42,19 if fine else 16,40,12,53,6,55)
        eye(white if not hidden else iris,2.9,51,13,45,10,52,5.2,53)
        if not hidden:
            eye(iris,4.8,49,9.6,46,8.6,52,6,53)
            eye(ink,5.2,48,8.5,46,7.7,51,6.1,51)
            eye('ffffff',5.6,47,7,47,6.8,49,5.1,49)
        else:
            eye('fffbe0',4,51,11,48,8,51)
    if hidden: return page
    lip='983645' if fine else '592438'
    if mood==2:
        p(lip,42,74,49,71,56,73,55,81,45,81)
        p(white,43,74,50,72,55,74,53,76,45,76)
    elif skin in ('knight','cowboy','groundskeeper'):
        p(lip,43,78,47,74,54,74,57,77,49,76)
    else:
        p(lip,42,70,48,74,57,72,54,78,49,80,45,77)
        p(white,44,74,54,75,49,77)
    if skin=='pilot':
        for x in (36,39,42,59,62):
            line(shadow,.95,x,58+x%3,x+.5,58+x%3)
    return page

# Three adjacent expressions share a UV layout. The fractional gutter on
# each one keeps the blink independent of the court texture's mip levels.
if skin!='gentleman':
    from costume_paint import paint
    paint(skin,tiles,tile,p,line)
portraits = [expression(i) for i in range(3)]
for i, (name, page) in enumerate(tiles.items()):
    if name=='face':
        page=Image.new('RGB',(1024,3072))
        for j,face in enumerate(portraits): page.paste(face,(0,j*1024))
    atlas.paste(page.resize((256,256),Image.Resampling.LANCZOS),(i%4*256,i//4*256))

def uv(name,u,v):
    i=list(tiles).index(name)
    t=(.047+.905*v)/(3 if name=='face' else 1)
    return ((i%4+.047+.905*u)/4,1-(i//4+t)/4)

