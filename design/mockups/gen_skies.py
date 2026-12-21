import numpy as np, sys
from PIL import Image
OUT = sys.argv[1]; W, H = 2560, 1440
def oklch(L, C, h):
    a, b = C*np.cos(np.radians(h)), C*np.sin(np.radians(h)); return np.array([L, a, b])
def lab_to_srgb(lab):
    L, a, b = lab[...,0], lab[...,1], lab[...,2]
    l_ = L + 0.3963377774*a + 0.2158037573*b; m_ = L - 0.1055613458*a - 0.0638541728*b; s_ = L - 0.0894841775*a - 1.2914855480*b
    l, m, s = l_**3, m_**3, s_**3
    r = 4.0767416621*l - 3.3077115913*m + 0.2309699292*s
    g = -1.2684380046*l + 2.6097574011*m - 0.3413193965*s
    bb = -0.0041960863*l - 0.7034186147*m + 1.7076147010*s
    rgb = np.clip(np.stack([r, g, bb], -1), 0, 1)
    return np.where(rgb <= 0.0031308, 12.92*rgb, 1.055*np.power(rgb, 1/2.4) - 0.055)
y, x = np.mgrid[0:H, 0:W].astype(np.float32); x /= W; y /= H
def render(name, stops, blobs, grain=0.010, seed=1):
    # vertical base through stops [(pos, color)]
    lab = np.zeros((H, W, 3), np.float32)
    ps = [p for p, _ in stops]; cs = [c for _, c in stops]
    for k in range(3): lab[..., k] = np.interp(y, ps, [c[k] for c in cs])
    for (cx, cy, rx, ry, col, st) in blobs:
        w = st*np.exp(-(((x-cx)/rx)**2 + ((y-cy)/ry)**2))[..., None]
        lab = lab*(1-w) + col*w
    rng = np.random.default_rng(seed)
    lab[..., 0] += rng.normal(0, grain, (H, W)).astype(np.float32)
    rgb = lab_to_srgb(lab) * 255 + rng.uniform(-0.5, 0.5, (H, W, 3))
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(f"{OUT}/sky-{name}.jpg", quality=90, optimize=True, progressive=True, subsampling=0)
    print(name)
render("dusk",
  [(0, oklch(.17,.03,250)), (.55, oklch(.25,.055,248)), (1, oklch(.33,.08,28))],
  [(.5,1.02,.55,.34, oklch(.86,.13,72),.95), (.5,1.0,.6,.36, oklch(.66,.18,42),.65), (.2,.95,.5,.3, oklch(.48,.16,25),.6), (.85,.1,.45,.4, oklch(.32,.07,238),.5)], seed=1)
render("dawn",
  [(0, oklch(.74,.05,240)), (.6, oklch(.86,.05,60)), (1, oklch(.9,.06,70))],
  [(.15,.95,.55,.4, oklch(.8,.1,25),.75), (.8,.85,.45,.35, oklch(.92,.08,85),.7), (.7,.15,.5,.35, oklch(.7,.06,245),.55), (.35,.6,.4,.25, oklch(.88,.06,45),.5)], grain=.008, seed=2)
render("golden",
  [(0, oklch(.62,.12,55)), (.5, oklch(.72,.14,62)), (1, oklch(.42,.1,35))],
  [(.78,.22,.35,.35, oklch(.95,.1,95),.95), (.7,.35,.6,.5, oklch(.84,.15,75),.7), (.15,.9,.6,.35, oklch(.38,.1,30),.7), (.3,.55,.45,.3, oklch(.66,.15,45),.4)], seed=3)
render("bluehour",
  [(0, oklch(.14,.035,258)), (.6, oklch(.3,.09,255)), (1, oklch(.38,.09,250))],
  [(.5,1.0,.75,.11, oklch(.72,.11,68),.9), (.5,.93,.9,.16, oklch(.55,.09,35),.55), (.5,.85,.8,.3, oklch(.44,.1,250),.6), (.2,.2,.45,.4, oklch(.22,.07,262),.6), (.85,.55,.4,.35, oklch(.34,.11,252),.45)], seed=4)
render("ember",
  [(0, oklch(.13,.01,30)), (.7, oklch(.16,.03,30)), (1, oklch(.2,.06,30))],
  [(.18,.92,.5,.45, oklch(.5,.18,30),.9), (.22,.98,.3,.25, oklch(.74,.16,55),.85), (.6,1.0,.5,.25, oklch(.38,.13,28),.6), (.85,.15,.4,.4, oklch(.2,.04,20),.4)], seed=5)
render("fog",
  [(0, oklch(.9,.015,200)), (.55, oklch(.86,.025,160)), (1, oklch(.78,.03,140))],
  [(.3,.35,.55,.35, oklch(.96,.01,90),.7), (.8,.75,.5,.35, oklch(.72,.04,150),.5), (.1,.9,.45,.3, oklch(.8,.03,175),.45)], grain=.007, seed=6)
