#!/usr/bin/env python3
"""Capture actual BUSY Bar pixels. Requires Pillow on the development machine."""
import argparse
import base64
from pathlib import Path
from urllib.request import urlopen
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument('name', help='Screenshot name, e.g. summary or history')
parser.add_argument('--host', default='10.0.4.20')
args = parser.parse_args()
folder = Path(__file__).resolve().parent.parent / '.agents/screenshots'
folder.mkdir(parents=True, exist_ok=True)
for display, width, height, label, scale in [(0,72,16,'front',14),(1,160,80,'rear',5)]:
    payload = urlopen(f'http://{args.host}/api/screen?display={display}', timeout=10).read()
    raw = base64.b64decode(payload)
    if display == 0:
        image = Image.frombytes('RGB',(width,height),raw,'raw','BGR')
    else:
        pixels = bytes(gray * 17 for byte in raw for gray in [byte & 15, byte >> 4])
        image = Image.frombytes('L',(width,height),pixels).convert('RGB')
    image.save(folder / f'{args.name}-{label}-native.png')
    image.resize((width*scale,height*scale),Image.Resampling.NEAREST).save(folder / f'{args.name}-{label}.png')
    print(folder / f'{args.name}-{label}.png')
