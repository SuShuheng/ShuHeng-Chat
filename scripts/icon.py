import math, pathlib, struct, zlib
root=pathlib.Path(__file__).resolve().parents[1]
n=1024
def rounded(x,y,cx,cy,w,h,r):
    qx=abs(x-cx)-(w/2-r); qy=abs(y-cy)-(h/2-r)
    d=math.hypot(max(qx,0),max(qy,0))+min(max(qx,qy),0)-r
    return max(0,min(1,.5-d))
def blend(a,b,t): return tuple(round(x+(y-x)*t) for x,y in zip(a,b))
raw=bytearray()
for y in range(n):
    raw.append(0)
    for x in range(n):
        t=(x*.42+y*.58)/1023
        c=blend((25,72,168),(25,27,69),t)
        a=rounded(x,y,580,588,465,339,96)
        c=blend(c,(117,206,238),a*.95)
        b=rounded(x,y,441,445,440,324,100)
        c=blend(c,(232,248,255),b)
        c=blend(c,(232,248,255),rounded(x,y,333,580,78,115,28))
        for dx in (354,439,524):
            d=math.hypot(x-dx,y-449)
            c=blend(c,(34,76,168),max(0,min(1,22.5-d)))
        raw.extend(c)
def chunk(tag,data): return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data))
dest=root/'ios/Resources/AppIcon.png'
dest.write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',n,n,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b''))
