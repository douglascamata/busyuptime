#!/usr/bin/env python3
"""Bake bounded, bouncing provider labels into native BUSY Bar animations."""
import json
import struct
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
HEADER = struct.Struct('<8sBBBBHHBBIIII')
FRAME = struct.Struct('<BHH')


def offsets(travel):
    # Four pixels per second, with a 1.5-second pause at each end.
    return [0] if not travel else [0]*6 + list(range(1, travel+1)) + [travel]*5 + list(range(travel-1, 0, -1))


def animation(frames):
    """Firmware 1.3.1 bicycle1 format: raw BGRA frames; unchanged frames reuse pixels."""
    width, height = frames[0].size
    records = []
    previous = None
    for frame in frames:
        pixels = frame.tobytes('raw', 'BGRA')
        records.append(FRAME.pack(0, 0, 0) if pixels == previous else FRAME.pack(0x10, 0, len(pixels)) + pixels)
        previous = pixels
    body = b''.join(records)
    section = struct.pack('<III', 0, len(frames)-1, HEADER.size+20) + b'default\0'
    return HEADER.pack(b'bicycle1', 0, width, height, 2, 0, width*height*4, 4, 0, len(section), len(body), 1, len(frames)) + section + body


def main():
    providers = json.loads(subprocess.check_output([
        'node', '--input-type=module', '-e',
        "import {providers} from './src/providers.ts'; console.log(JSON.stringify(providers.map(({id,name,unit})=>({id,name,unit}))));",
    ], cwd=ROOT))
    folder = ROOT / 'src/animations'
    folder.mkdir(exist_ok=True)
    flags = {}
    unit_widths = {}
    for provider in providers:
        flags[provider['id']] = 0
        # Front indicators sit above and below the full-width name viewport.
        for side, width, height, font_file, size in [(1, 24, 6, 'busy_tiny', 6), (2, 132, 9, 'busy_regular_5px', 16)]:
            font = ImageFont.truetype(str(ROOT / f'assets/sources/{font_file}.ttf'), size)
            if side == 1 and provider.get('unit'):
                # Count layout uses these fixed advances; no font tables enter the app.
                assert all(font.getlength(c) == 4 for c in '0123456789s')
                assert font.getlength('! ') == 5 and font.getlength(' ') == 3
                unit_widths[provider['id']] = round(font.getlength(provider['unit']))
            text_width = font.getbbox(provider['name'])[2]
            source = Image.new('RGBA', (max(width, text_width), height))
            ImageDraw.Draw(source).text((0, 0), provider['name'], font=font, fill='#D6DEE4')
            if side == 1:
                left, _, right, _ = source.getbbox()
                source = source.crop((left, 0, right, height))
                text_width = source.width
                if text_width <= width:
                    centered = Image.new('RGBA', (width, height))
                    centered.paste(source, ((width-text_width)//2, 0))
                    source = centered
            travel = max(0, text_width-width)
            frames = [source.crop((x, 0, x+width, height)) for x in offsets(travel)]
            (folder / f"{provider['id']}-{side}.anim").write_bytes(animation(frames))
            if travel:
                flags[provider['id']] |= side
    (folder / 'blank.anim').write_bytes(animation([Image.new('RGBA', (1, 1))]))
    (ROOT / 'src/name_motion.json').write_text(json.dumps(flags) + '\n')
    (ROOT / 'src/unit_widths.json').write_text(json.dumps(unit_widths) + '\n')


if __name__ == '__main__':
    main()
