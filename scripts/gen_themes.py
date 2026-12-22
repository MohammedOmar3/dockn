import sys, os
# Writes frontend/src/styles/themes.css. Asset URLs point at /themes/ (frontend/public/themes).
C = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'frontend', 'src', 'styles')
DUSK = ("radial-gradient(90% 55% at 50% 78%, oklch(84% 0.14 70) 0%, oklch(70% 0.18 45) 18%, oklch(52% 0.17 28) 38%, oklch(34% 0.1 20) 58%, transparent 80%), "
        "radial-gradient(70% 50% at 15% 15%, oklch(36% 0.07 235) 0%, transparent 70%), "
        "linear-gradient(180deg, oklch(17% 0.03 245) 0%, oklch(24% 0.05 245) 50%, oklch(32% 0.08 25) 100%)")
# name: (label, where, kind, background, pos, light accent (L,C,h), dark accent (L,C,h))
T = {
 "lyngen":     ("Lyngen", "Norway", "place", 'url("/themes/wp-lyngen.jpg")', "55% 40%", (.53,.13,160), (.82,.13,160)),
 "baikal":     ("Baikal", "Russia", "place", 'url("/themes/wp-baikal.jpg")', "50% 55%", (.52,.10,230), (.82,.09,225)),
 "brofjorden": ("Brofjorden", "Sweden", "place", 'url("/themes/wp-brofjorden.jpg")', "50% 50%", (.70,.15,62), (.78,.13,64)),
 "trossachs":  ("Trossachs", "Scotland", "place", 'url("/themes/wp-trossachs.jpg")', "50% 45%", (.55,.14,40), (.78,.11,42)),
 "gurudongmar":("Gurudongmar", "Sikkim", "place", 'url("/themes/wp-gurudongmar.jpg")', "50% 40%", (.50,.16,255), (.74,.13,250)),
 "herbert":    ("Herbert Lake", "Canada", "place", 'url("/themes/wp-herbert.jpg")', "50% 55%", (.52,.10,165), (.80,.10,165)),
 "dusk":       ("Dusk", "Navy into ember", "sky", "var(--sky-dusk)", "50% 50%", (.68,.16,45), (.76,.14,50)),
 "dawn":       ("Dawn", "Steel blue into peach", "sky", 'url("/themes/sky-dawn.jpg")', "50% 50%", (.56,.14,25), (.78,.11,30)),
 "golden":     ("Golden hour", "Amber into clay", "sky", 'url("/themes/sky-golden.jpg")', "50% 50%", (.72,.15,70), (.80,.14,75)),
 "bluehour":   ("Blue hour", "Cobalt, a warm line", "sky", 'url("/themes/sky-bluehour.jpg")', "50% 50%", (.50,.14,255), (.76,.11,250)),
 "ember":      ("Ember", "Coal and a glow", "sky", 'url("/themes/sky-ember.jpg")', "30% 70%", (.56,.18,32), (.72,.15,38)),
 "fog":        ("Fog", "Sage and mist", "sky", 'url("/themes/sky-fog.jpg")', "50% 50%", (.50,.07,150), (.80,.07,150)),
}
def acc(L, Cc, h, dark):
    ink = f"oklch(20% 0.04 {h})" if L >= .64 else f"oklch(98.5% 0.01 {h})"
    focus = f"oklch({round((L+.02 if dark else L-.05)*100)}% {round(Cc+.02,3)} {h})"
    text = f"oklch({82 if dark else 47}% {round(min(Cc,.13),3)} {h})"
    return f"--color-accent: oklch({round(L*100)}% {Cc} {h}); --color-accent-ink: {ink}; --color-focus: {focus}; --color-accent-text: {text};"
out = ["/* Generated themes: a theme is a place (photograph) or a sky (gradient), plus the accent taken from it.",
       "   Mode, theme and cover are independent: [data-mode] on html, [data-theme] on html, [data-cover] on html. */"]
d = "lyngen"
# The 720px copy, for swatches and the blurred backdrop, where full size only costs time.
sm = lambda bg: bg.replace(".jpg", "-sm.jpg")
out.append(f':root {{ --sky-dusk: {DUSK}; }}')
out.append(f':root {{ --wallpaper: {T[d][3]}; --wallpaper-soft: {sm(T[d][3])}; --wallpaper-pos: {T[d][4]}; --cover: var(--wallpaper); --cover-pos: var(--wallpaper-pos); {acc(*T[d][5], False)} }}')
out.append(f'[data-mode="dark"] {{ {acc(*T[d][6], True)} }}')
out.append(f'@media (prefers-color-scheme: dark) {{ :root:not([data-mode]) {{ {acc(*T[d][6], True)} }} }}')
for k, (lab, where, kind, bg, pos, la, da) in T.items():
    if k != d:
        out.append(f'[data-theme="{k}"] {{ --wallpaper: {bg}; --wallpaper-soft: {sm(bg)}; --wallpaper-pos: {pos}; {acc(*la, False)} }}')
        out.append(f'[data-mode="dark"][data-theme="{k}"] {{ {acc(*da, True)} }}')
        out.append(f'@media (prefers-color-scheme: dark) {{ :root:not([data-mode])[data-theme="{k}"] {{ {acc(*da, True)} }} }}')
for k, (lab, where, kind, bg, pos, la, da) in T.items():
    out.append(f'[data-cover="{k}"] {{ --cover: {bg}; --cover-pos: {pos}; }}')
for k, (lab, where, kind, bg, pos, la, da) in T.items():
    out.append(f'.wp-{k} {{ --wp: {sm(bg)}; --wp-pos: {pos}; }}')
open(C + "/themes.css", "w", encoding="utf-8").write("\n".join(out) + "\n")
print(len(out), "rules")
