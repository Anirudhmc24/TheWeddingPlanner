"""Render the PWA PNG icons from the same geometry as apps/web/public/icons/*.svg.

Run with a Pillow-equipped Python (the media-worker venv has one):
    services/media-worker/.venv/Scripts/python scripts/gen-icons.py
Outputs apps/web/public/icons/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png.
Colours match the SVGs (brand assets, not UI tokens).
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "apps/web/public/icons"
BG, GOLD, IVORY = (15, 23, 42), (232, 163, 61), (253, 246, 236)
SS = 4  # supersample, then downscale for smooth edges


def render(size: int, *, rounded: bool, rings: tuple[int, int, int, int]) -> Image.Image:
    """rings = (left cx, right cx, cy, radius) and stroke come from the 512-unit SVG; scaled to `size`."""
    cx_l, cx_r, cy, r = rings
    stroke = 28 if rounded else 22
    big = size * SS
    k = big / 512
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=int(96 * k), fill=BG)
    else:
        d.rectangle((0, 0, big, big), fill=BG)
    for cx, col in ((cx_l, GOLD), (cx_r, IVORY)):
        d.ellipse(((cx - r) * k, (cy - r) * k, (cx + r) * k, (cy + r) * k), outline=col, width=int(stroke * k))
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    any_rings, mask_rings = (206, 306, 270, 92), (218, 294, 262, 70)
    render(192, rounded=True, rings=any_rings).save(OUT / "icon-192.png", optimize=True)
    render(512, rounded=True, rings=any_rings).save(OUT / "icon-512.png", optimize=True)
    render(512, rounded=False, rings=mask_rings).save(OUT / "icon-maskable-512.png", optimize=True)
    render(180, rounded=False, rings=mask_rings).convert("RGB").save(OUT / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
