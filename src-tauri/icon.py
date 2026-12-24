"""Draws icon.png: an eclipse with a prompt in the disc. Then: pnpm tauri icon src-tauri/icon.png"""
import os
import numpy as np
from PIL import Image, ImageDraw

N = 1024
rng = np.random.default_rng(7)
y, x = np.mgrid[0:N, 0:N].astype(np.float32)
R = 232
dx, dy = x - N / 2, y - N / 2
r = np.hypot(dx, dy) / R
a = np.arctan2(dy, dx)
rays = lambda fs: sum(np.sin(f * a + rng.uniform(0, 6.28)) * rng.uniform(.5, 1) for f in fs) / len(fs)
big, fine = rays([2, 3, 5, 7]), rays([19, 27, 38, 51])
d = np.maximum(r - 1, 0)
body = np.exp(-d / (.42 * np.clip(1 + .8 * big, .4, 2))) * (.7 + .6 * fine * np.clip(d * 3, 0, 1))
hexa = lambda h: np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], np.float32)
out = (1 / (1 + np.exp(-(r - 1) * R / 1.2)))[..., None]
img = hexa("0c0a14") + out * (np.exp(-d / 1.5)[..., None] * hexa("5a1f38") * .5 + np.clip(body, 0, None)[..., None] * hexa("ff5a1f") * 1.15 + np.exp(-d / .045)[..., None] * hexa("ffd9b8"))
bead = np.hypot(x - (N / 2 - .669 * R), y - (N / 2 - .743 * R)) / R
img += (np.exp(-(bead / .08) ** 2) * 1.3 + np.exp(-bead / .17) * .5)[..., None] * hexa("fff0dd")
img = 1 - np.exp(-img * 1.3)
art = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8)).convert("RGBA")

big_n = N * 2
chevron = Image.new("L", (big_n, big_n), 0)
pen = ImageDraw.Draw(chevron)
points = [(944, 896), (1076, 1024), (944, 1152)]
pen.line(points, fill=255, width=50, joint="curve")
for px, py in (points[0], points[2]):
    pen.ellipse((px - 25, py - 25, px + 25, py + 25), fill=255)
art.paste((255, 244, 234, 255), mask=chevron.resize((N, N), Image.LANCZOS))

mask = Image.new("L", (big_n, big_n), 0)
ImageDraw.Draw(mask).rounded_rectangle((200, 200, 1848, 1848), 372, fill=255)
art.putalpha(mask.resize((N, N), Image.LANCZOS))
art.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon.png"))
