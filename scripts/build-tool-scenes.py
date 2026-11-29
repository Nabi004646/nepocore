"""Build the tool gallery as small, local PNGs from the bundled illustrated subjects."""
import base64
import json
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'scripts' / 'tool-art'
OUT = ROOT / 'dist' / 'assets' / 'tool-scenes'
W, H = 480, 180

def rgb(value):
    return bytes.fromhex(value)

def decode(data):
    data = base64.b64decode(data)
    pos, blocks, palette, alpha = 8, [], [], b''
    while pos < len(data):
        size = int.from_bytes(data[pos:pos+4], 'big')
        kind, body = data[pos+4:pos+8], data[pos+8:pos+8+size]
        pos += 12 + size
        if kind == b'IHDR':
            width, height, depth, mode, _, _, interlace = struct.unpack('>IIBBBBB', body)
        elif kind == b'IDAT': blocks.append(body)
        elif kind == b'PLTE': palette = [body[i:i+3] for i in range(0,len(body),3)]
        elif kind == b'tRNS': alpha = body
    if interlace or (mode,depth) not in ((3,4),(3,8),(6,8)):
        raise ValueError('Unsupported illustration format')
    stride = (width * (4 if mode==6 else 1) * depth + 7)//8
    step = 4 if mode==6 else 1
    data = zlib.decompress(b''.join(blocks))
    previous, pixels, pos = bytearray(stride), [], 0
    for _ in range(height):
        method, row = data[pos], bytearray(data[pos+1:pos+1+stride])
        pos += 1 + stride
        for i in range(stride):
            a = row[i-step] if i>=step else 0
            b = previous[i]
            c = previous[i-step] if i>=step else 0
            if method==1: value=a
            elif method==2: value=b
            elif method==3: value=(a+b)//2
            elif method==4:
                p=a+b-c
                da,db,dc=abs(p-a),abs(p-b),abs(p-c)
                value=a if da<=db and da<=dc else b if db<=dc else c
            elif method==0: value=0
            else: raise ValueError('Unknown PNG filter')
            row[i]=(row[i]+value)&255
        for x in range(width):
            if mode==6: pixels.append(tuple(row[x*4:x*4+4]))
            else:
                index=row[x] if depth==8 else (row[x//2] >> (4 if x%2==0 else 0)) & 15
                pixels.append((*palette[index], alpha[index] if index<len(alpha) else 255))
        previous=row
    return width,height,pixels

def box(canvas,x,y,w,h,color):
    line=rgb(color)*w
    for dy in range(y,y+h):
        start=(dy*W+x)*3
        canvas[start:start+len(line)]=line

def stamp(canvas, picture, left, top, size):
    sw,sh,pixels=picture
    for dy in range(size):
        sy=min(sh-1,dy*sh//size)
        for dx in range(size):
            r,g,b,a=pixels[sy*sw+min(sw-1,dx*sw//size)]
            if not a: continue
            index=((top+dy)*W+left+dx)*3
            if a==255: canvas[index:index+3]=bytes((r,g,b))
            else:
                for channel,value in enumerate((r,g,b)):
                    canvas[index+channel]=(value*a+canvas[index+channel]*(255-a)+127)//255

# Tabular numerals are deliberately large enough to read in a catalog card.
DIGITS = {
 '0':'111101101101111','1':'010110010010111','2':'111001111100111','3':'111001111001111',
 '4':'101101111001001','5':'111100111001111','6':'111100111101111','7':'111001010010010',
 '8':'111101111101111','9':'111101111001111','.':'000000000000010','/':'001001010100100',
 ':':'000010000010000','+':'000010111010000','-':'000000111000000','%':'101001010100101',
 '×':'000101010101000','=':'000111000111000',' ':'000000000000000'
}

def numbers(canvas, value, center, y, scale, color):
    left=center-(4*len(value)-1)*scale//2
    for i,char in enumerate(value):
        for j,pixel in enumerate(DIGITS[char]):
            if pixel=='1': box(canvas,left+(4*i+j%3)*scale,y+(j//3)*scale,scale,scale,color)

def png(canvas):
    def chunk(kind,body):
        return struct.pack('>I',len(body))+kind+body+struct.pack('>I',zlib.crc32(kind+body)&0xffffffff)
    scanlines=b''.join(b'\0'+canvas[y*W*3:(y+1)*W*3] for y in range(H))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',W,H,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(scanlines,9))+chunk(b'IEND',b'')

TONES=[('dae9e4','b2cfc5','366454'),('e1ebf3','bdd0e2','365573'),('f6e6ce','e5c896','725127'),
       ('eee3ec','d9c2d5','6b4663'),('e8eccf','ced8a5','50602b'),('f6ded6','e5bdaf','793f31')]
def panel_detail(canvas, slug, accent, ink):
    """Draw a sample of the actual task on the secondary card."""
    if slug in ('period-calendar','bs-ad-converter','studio-weekly'):
        for week in range(2):
            for day in range(7):
                box(canvas,277+day*16,91+week*8,12,5,ink if week==0 and day<5 else accent)
    elif slug=='solar-energy':
        for row in range(2):
            for col in range(7):
                box(canvas,278+col*16,90+row*8,13,6,ink)
    elif slug=='ielts-listening':
        for i,height in enumerate((4,10,16,8,19,26,14,6,12,20,8,4)):
            box(canvas,280+i*9,99-height//2,5,height,ink)
    elif slug=='ielts-reading':
        for i,width in enumerate((100,85,108)):
            box(canvas,280,88+7*i,width,3,accent if i==1 else ink)
    elif slug=='concrete-volume':
        box(canvas,284,90,94,15,accent);box(canvas,284,103,94,3,ink)
        for x in (284,375):box(canvas,x,90,3,15,ink)
    elif slug=='swim-pace':
        for i in range(3):
            box(canvas,275,89+i*6,112,2,ink if i!=1 else accent)
    elif slug in ('npr-cash-counter','simple-interest'):
        for i in range(5):
            h=5+i*3
            box(canvas,283+i*20,107-h,14,h,accent if i<4 else ink)

def artwork(slug, record, glyphs):
    first,second,category,example,*extra=record
    bg,accent,ink=TONES[sum(map(ord,category))%len(TONES)]
    canvas=bytearray(rgb(bg)*(W*H))
    if extra:
        for i,subject in enumerate((first,second,extra[0])):
            x=54+i*123
            box(canvas,x,30 if i==1 else 43,120,109,accent)
            box(canvas,x-3,27 if i==1 else 40,120,109,'fffdf8')
            stamp(canvas,glyphs[subject],x+10,31 if i==1 else 44,94)
        return png(canvas)
    # A matte print and an overlapping swatch keep the silhouettes legible at thumbnail size.
    box(canvas,64,22,172,141,accent); box(canvas,60,18,172,141,'fffdf8')
    box(canvas,64,18,164,4,ink)
    stamp(canvas,glyphs[first],86,31,119)
    if example:
        box(canvas,256,34,160,122,accent);box(canvas,252,30,160,122,'fffdf8')
        stamp(canvas,glyphs[second],304,36,55)
        panel_detail(canvas,slug,accent,ink)
        numbers(canvas,example,332,115,3,ink)
    else:
        box(canvas,260,30,143,125,accent)
        stamp(canvas,glyphs[second],278,40,105)
    return png(canvas)

def main():
    records=json.loads((SOURCE/'scenes.json').read_text())
    glyphs={key:decode(value) for key,value in json.loads((SOURCE/'subjects.json').read_text()).items()}
    OUT.mkdir(parents=True,exist_ok=True)
    for slug,record in records.items():
        (OUT/(slug+'.png')).write_bytes(artwork(slug,record,glyphs))
    print(f'Built {len(records)} illustrated tool and worksheet pictures.')

if __name__=='__main__': main()
