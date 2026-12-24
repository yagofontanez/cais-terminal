"""Packs NASA's Moon maps into the textures the app uses. Needs Pillow and numpy.

python3 moon.py color.jpg elevation.jpg
Both come from https://science.nasa.gov/svs/cgi-moon-kit/ (public domain).

src/moon.jpg       red: brightness, green and blue: slope to the east and north
src/moon-disc.webp a small lit Moon for the theme previews
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

W, H = 2048, 1024
src = Path(__file__).parent.parent / "src"
albedo = np.asarray(Image.open(sys.argv[1]).convert("L").resize((W, H), Image.LANCZOS), float) / 255
low, high = np.percentile(albedo, [0.5, 99.7])
albedo = np.clip((albedo - low) / (high - low), 0, 1)

# Smoothing hides the steps of an 8-bit elevation map
wide = Image.open(sys.argv[2]).convert("L").resize((W, H), Image.BICUBIC).convert("F")
tall = np.asarray(wide, float)
pad = np.pad(tall, ((8, 8), (8, 8)), mode="wrap")
kernel = np.exp(-np.arange(-4, 5) ** 2 / (2 * 1.3**2))
kernel /= kernel.sum()
for axis in (0, 1):
    pad = np.apply_along_axis(np.convolve, axis, pad, kernel, "same")
tall = pad[8:-8, 8:-8]
latitude = np.linspace(np.pi / 2, -np.pi / 2, H)[:, None]
east = (np.roll(tall, -1, 1) - np.roll(tall, 1, 1)) / np.maximum(np.cos(latitude), 0.25)
north = np.roll(tall, 1, 0) - np.roll(tall, -1, 0)
north[[0, -1]] = 0
scale = np.percentile(np.abs(east), 99)
slope = lambda s: np.clip(s / scale / 2, -1, 1) * 0.5 + 0.5
packed = np.dstack([albedo, slope(east), slope(north)])
Image.fromarray((packed * 255).round().astype("uint8")).save(src / "moon.jpg", quality=84, subsampling=0, optimize=True)

N = 216
y, x = np.mgrid[1 : -1 : N * 1j, -1 : 1 : N * 1j]
r = np.hypot(x, y)
z = np.sqrt(np.clip(1 - r * r, 0, 1))
u = ((np.arctan2(x, z) / (2 * np.pi) + 0.5) * W).astype(int) % W
v = np.clip((0.5 - np.arcsin(np.clip(y, -1, 1)) / np.pi) * H, 0, H - 1).astype(int)
light = np.clip(-0.5 * x + 0.55 * y + 0.67 * z, 0, 1)
gray = np.clip((0.35 + 0.65 * albedo[v, u]) * (0.25 + 0.85 * light), 0, 1)
alpha = np.clip((1 - r) * N / 2, 0, 1)
disc = np.dstack([gray, gray, gray, alpha])
Image.fromarray((disc * 255).round().astype("uint8")).resize((108, 108), Image.LANCZOS).save(src / "moon-disc.webp", quality=82)
