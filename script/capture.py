#!/usr/bin/env python3
"""Capture actual BUSY Bar pixels. Requires Pillow on the development machine."""
import argparse
import base64
from pathlib import Path
from urllib.request import Request, urlopen
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument('name', help='Screenshot name, e.g. summary or history')
parser.add_argument('--host', default='10.0.4.20')
parser.add_argument('--password-file', type=Path, help='File holding the Wi-Fi HTTP API password (not needed over USB)')
parser.add_argument('--catalog', action='store_true', help='Also save native catalog screenshots under screenshots/')
args = parser.parse_args()
headers = {'X-API-Token': args.password_file.read_text().strip()} if args.password_file else {}
root = Path(__file__).resolve().parent.parent
folder = root / '.agents/screenshots'
folder.mkdir(parents=True, exist_ok=True)
catalog = root / 'screenshots'
if args.catalog:
    catalog.mkdir(exist_ok=True)
for display, width, height, label, scale in [(0,72,16,'front',14),(1,160,80,'rear',5)]:
    payload = urlopen(Request(f'http://{args.host}/api/screen?display={display}', headers=headers), timeout=10).read()
    raw = base64.b64decode(payload)
    if display == 0:
        image = Image.frombytes('RGB',(width,height),raw,'raw','BGR')
    else:
        pixels = bytes(gray * 17 for byte in raw for gray in [byte & 15, byte >> 4])
        image = Image.frombytes('L',(width,height),pixels).convert('RGB')
    image.save(folder / f'{args.name}-{label}-native.png')
    if args.catalog:
        # The catalog wants native pixels: 72x16 front, 160x80 back, 8-bit PNG.
        target = catalog / (f'{args.name}.png' if display == 0 else f'back-{args.name}.png')
        image.save(target)
        print(target)
    image.resize((width*scale,height*scale),Image.Resampling.NEAREST).save(folder / f'{args.name}-{label}.png')
    print(folder / f'{args.name}-{label}.png')
