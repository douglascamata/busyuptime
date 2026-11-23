#!/usr/bin/env python3
"""Build status glyphs only. All logo PNGs stay unchanged. Requires Pillow."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
folder = root / 'src/images'
folder.mkdir(exist_ok=True)
shapes = {
    'check': ['.......','......X','.....XX','X...XX.','XX.XX..','.XXX...','..X....'],
    'alert': ['..XXX..','..XXX..','..XXX..','..XXX..','.......','..XXX..','..XXX..'],
    'unknown': ['.XXXXX.','XX...XX','....XX.','...XX..','...XX..','.......','...XX..'],
    'error': ['.......','XX...XX','.XX.XX.','..XXX..','.XX.XX.','XX...XX','.......'],
}
variants = [
    ('check','20B86A',1), ('check','FFFFFF',2),
    ('alert','FFB000',1), ('alert','FF4040',1), ('alert','FFFFFF',2),
    ('unknown','D6DEE4',1), ('unknown','FFB000',1), ('unknown','FFFFFF',2), ('unknown','FFFFFF',3),
    ('error','FF4040',1), ('error','98A4AD',1), ('error','FFFFFF',2), ('error','FFFFFF',3),
]
for color in ['20B86A', 'FFB000', 'FF4040', 'D6DEE4']:
    Image.new('RGBA', (3, 3), '#' + color).save(folder / f'dot-{color}.png')
for shape, color, scale in variants:
    icon = Image.new('RGBA', (7, 7))
    rgb = tuple(int(color[i:i+2], 16) for i in (0,2,4))
    for y, row in enumerate(shapes[shape]):
        for x, pixel in enumerate(row):
            if pixel == 'X': icon.putpixel((x,y), (*rgb,255))
    icon.resize((7*scale,7*scale), Image.Resampling.NEAREST).save(folder / f'{shape}-{color}-{scale}.png')
print('Compiled status images.')
