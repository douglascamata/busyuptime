#!/usr/bin/env python3
"""Build the large and rear logos. The front 8×8 PNG is edited directly."""
from pathlib import Path
from PIL import Image, ImageDraw


def build_uptime():
    root = Path(__file__).resolve().parent.parent
    variants = [
        ('src/images/uptime.png', 16, '#20B86A', [
            [(1,5),(1,4),(2,3),(4,3),(5,4),(6,3),(8,3),(9,4),(9,6),(8,7),(5,10),(2,7),(1,5)],
            [(1,12),(6,12),(8,10),(10,13),(12,5),(13,14),(14,11),(15,11)],
        ]),
        ('src/appmeta/icon_back_11x11.png', 11, '#FFFFFF', [
            [(0,3),(0,2),(1,1),(2,1),(3,2),(4,1),(5,1),(6,2),(6,3),(3,6),(0,3)],
            [(0,8),(4,8),(5,6),(6,9),(8,3),(9,10),(10,7)],
        ]),
    ]
    for path, size, color, strokes in variants:
        icon = Image.new('RGBA', (size, size))
        draw = ImageDraw.Draw(icon)
        for stroke in strokes:
            draw.line(stroke, fill=color, width=1)
        if size == 16:
            # Faded signal ends; retain the heart outline and pulse geometry.
            for xy, shade in [
                ((1,12), '#093A21'), ((2,12), '#0D502E'),
                ((3,12), '#11673B'), ((4,12), '#157C47'),
                ((5,12), '#189254'), ((14,11), '#189254'),
                ((15,11), '#0E5531'), ((10,13), '#16824B'),
                ((13,14), '#16824B'),
            ]:
                draw.point(xy, fill=shade)
        icon.save(root / path)


if __name__ == '__main__':
    build_uptime()
