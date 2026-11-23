# SIGLA-1718：在 3x 模拟器截图上按面板左上（或左下）角的边缘拟合圆角，输出 pt。
# 连续曲线按圆弧拟合有 0–1.6 的偏差，只用来判档（见 FINDINGS §8.1）。
# 用法：python3 radius.py <png> <中线 x> <起扫 y> <左边扫描行 y> <亮度阈值> [gt|lt] [bottom]
import sys, math
from PIL import Image
S=3
def run(f, test, xmid, y0, ymid, bottom=False):
  im=Image.open(f).convert('RGB'); W,H=im.size
  L=lambda x,y: sum(im.getpixel((x,y)))/3
  ys = range(int(y0*S), H) if not bottom else range(int(y0*S), 0, -1)
  yT=next(y for y in ys if test(L(int(xmid*S),y)))
  xs=next(x for x in range(0,W) if test(L(x,int(ymid*S))))
  prof=[]
  for dy in range(0,int(80*S)):
    y=yT+dy if not bottom else yT-dy
    x=next((x for x in range(max(0,xs-3), xs+int(80*S)) if test(L(x,y))), None)
    prof.append(x)
  best=None
  for r10 in range(20,900):
    r=r10/10*S; err=0
    for dy,p in enumerate(prof):
      if p is None: continue
      d=dy+0.5
      off= r-math.sqrt(max(0,r*r-(r-d)**2)) if d<r else 0
      err+=(p-xs-off)**2
    if best is None or err<best[0]: best=(err,r10/10)
  return dict(edge_y=round(yT/S,1), left_x=round(xs/S,1), r=best[1])


if __name__ == "__main__":
  a = sys.argv[1:]
  th = float(a[4]); gt = (a[5] if len(a) > 5 else "gt") == "gt"
  test = (lambda l: l > th) if gt else (lambda l: l < th)
  print(run(a[0], test, float(a[1]), float(a[2]), float(a[3]), bottom="bottom" in a[6:]))
