#!/usr/bin/env python3
"""Generate Purgatory's icon set: flames licking a chocolate-chip cookie.

Renders a 512px master with implicit-flame math, then scales crisp copies
with ImageMagick. Output lands in ../icons/.

    python3 make_icons.py
"""
import math
import os
import shutil
import struct
import subprocess
import sys
import zlib

S = 512
px = [[(0, 0, 0, 0)] * S for _ in range(S)]

FLAME = (255, 120, 30)
FLAME_L = (255, 170, 50)
FLAME_H = (255, 220, 110)

# Flame tongues: base_x, height, width, lean, freq, phase
tongues = [
    (168, 300, 62, -1.6, 9.0, 0.0),
    (256, 380, 84, 0.8, 7.0, 1.5),
    (338, 290, 58, 1.8, 10.0, 3.0),
]


def flame(x, y, base_x, base_y, height, width, lean, freq, phase):
    t = (base_y - y) / height
    if t < 0 or t > 1.15:
        return False
    spine = (base_x + lean * (t ** 1.6) * height * 0.18
             + math.sin(t * freq + phase) * width * 0.30 * t)
    halfw = width * math.sin(min(t / 1.08, 1.0) * math.pi) ** 0.65
    if math.hypot(x - spine, y - base_y) < width * 0.9 and t < 0.12:
        return True
    return abs(x - spine) <= halfw


CX, CY, CR = 256, 330, 140
CHIPS = [(192, 280, 22), (312, 258, 19), (258, 368, 24), (352, 362, 17), (166, 364, 15)]


def main():
    # Flames (drawn first; cookie overlaps their base)
    for y in range(S):
        for x in range(S):
            for (bx, h, w, l, f, p) in tongues:
                if flame(x, y, bx, 300, h, w, l, f, p):
                    t = max(0.0, min(1.0, (300 - y) / h))
                    col = FLAME_H if t < 0.28 else (FLAME_L if t < 0.6 else FLAME)
                    px[y][x] = (*col, 255)
                    break

    # Cookie body over the flames
    for y in range(S):
        for x in range(S):
            d = math.hypot(x - CX, y - CY)
            if d <= CR:
                edge = (CR - d) / CR
                a = min(1.0, edge * 10)
                base = (152, 104, 54) if edge > 0.10 else (112, 74, 36)
                px[y][x] = (*base, int(255 * a))

    # Bottom-right shading
    for y in range(S):
        for x in range(S):
            if (math.hypot(x - (CX + 30), y - (CY + 22)) <= CR * 0.9
                    and math.hypot(x - CX, y - CY) <= CR):
                r0, g0, b0, a0 = px[y][x]
                if a0 > 0:
                    px[y][x] = (int(r0 * 0.86), int(g0 * 0.86), int(b0 * 0.86), a0)

    # Chocolate chips
    for chx, chy, r in CHIPS:
        for y in range(max(0, chy - r - 2), min(S, chy + r + 3)):
            for x in range(max(0, chx - r - 2), min(S, chx + r + 3)):
                if math.hypot(x - CX, y - CY) <= CR and math.hypot(x - chx, y - chy) <= r:
                    px[y][x] = (52, 30, 16, 255)

    # Encode PNG
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    raw = b""
    for y in range(S):
        raw += b"\x00" + b"".join(struct.pack("4B", *p) for p in px[y])
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", S, S, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")

    here = os.path.dirname(os.path.abspath(__file__))
    icons = os.path.join(here, "..", "icons")
    os.makedirs(icons, exist_ok=True)
    master = os.path.join(icons, "master-512.png")
    with open(master, "wb") as fh:
        fh.write(png)

    # ImageMagick v7 is `magick`, v6 is `convert`; accept either.
    tool = shutil.which("magick") or shutil.which("convert")
    if not tool:
        sys.exit("ImageMagick not found: need `magick` or `convert` on PATH")
    for size in (16, 32, 128):
        out = os.path.join(icons, f"purgatory-{size}.png")
        subprocess.run([tool, master, "-resize", f"{size}x{size}", out], check=True)
    print("icons regenerated in", icons)


if __name__ == "__main__":
    main()
