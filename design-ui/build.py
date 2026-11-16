#!/usr/bin/env python3
"""Discover app providers and file-based artwork; build the portable editor."""
import base64
import json
import subprocess
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).resolve().parent


def discover_providers(root=ROOT):
    # Read the actual app registry. Adapter modules are imported but never invoked.
    code = 'import {providers} from "./src/providers.ts"; console.log(JSON.stringify(providers.map(({id,name})=>({id,name}))));'
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', code], cwd=root, text=True))


def encode(im):
    return [('#%02x%02x%02x' % px[:3] if px[3] == 255 else '#%02x%02x%02x%02x' % px) if px[3] else None for px in im.getdata()]


def icon(path):
    with Image.open(path) as im:
        if im.size != (16, 16):
            raise ValueError(f'{path.name} must be 16×16 pixels.')
        return encode(im.convert('RGBA'))


def catalog(root=ROOT):
    root = Path(root)
    folder = root / 'design-ui'
    items = []
    for provider in discover_providers(root):
        id = provider['id']
        variants = {'current': icon(root / 'src/images' / (id + '.png'))}
        suggestions = []
        for path in sorted((folder / 'output/suggestions' / id).glob('*.png')):
            if path.stem == 'current':
                raise ValueError('current.png is reserved for the app file. Rename this suggestion.')
            label_file = path.with_suffix('.json')
            label = json.loads(label_file.read_text()) if label_file.exists() else {}
            variants[path.stem] = icon(path)
            suggestions.append({'id': path.stem, 'name': label.get('name', path.stem), 'description': label.get('description', '')})
        suggestions.sort(key=lambda item: item['name'].casefold())
        reference = None
        meta_file = folder / 'providers' / (id + '.json')
        if meta_file.exists():
            meta = json.loads(meta_file.read_text())
            image = meta['logo_url']
            if meta.get('reference_file'):
                cached = folder / meta['reference_file']
                image = 'data:image/png;base64,' + base64.b64encode(cached.read_bytes()).decode()
            reference = {'image': image, 'label': meta.get('reference_label', provider['name']), 'page': meta.get('source_url', meta['logo_url'])}
        items.append({**provider, 'variants': variants, 'suggestions': suggestions, 'reference': reference})
    return items


def main():
    data = catalog()
    serialized = json.dumps(data).replace('<', '\\u003c')
    (OUT / 'icons.json').write_text(serialized + '\n')
    background = base64.b64encode((OUT / 'backdrop.png').read_bytes()).decode()
    html = (OUT / 'editor.template.html').read_text().replace('/* ICON_DATA */', serialized).replace('/* EDITOR_SCRIPT */', (OUT / 'editor.js').read_text()).replace('BACKDROP_DATA', background)
    (OUT / 'editor.html').write_text(html)
    print(f'Loaded {len(data)} providers and {sum(len(p["suggestions"]) for p in data)} suggestions. Built {OUT / "editor.html"}')

if __name__ == '__main__':
    main()
