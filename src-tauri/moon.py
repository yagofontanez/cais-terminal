"""Packs NASA's Moon maps into the texture the app uses. Needs Pillow and numpy.

python3 moon.py color.jpg elevation.jpg
Both come from https://science.nasa.gov/svs/cgi-moon-kit/ (public domain).

src/moon.jpg  red: brightness, green and blue: slope to the east and north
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
