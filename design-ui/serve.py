#!/usr/bin/env python3
"""Local icon workshop: current provider PNGs and development-only drawings."""
import argparse
import json
import re
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from PIL import Image
import build

NAME = re.compile(r'[\w][\w .-]{0,63}', re.UNICODE)
COLOR = re.compile(r'#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?')


def filename(name):
    if not NAME.fullmatch(name) or '..' in name or name.endswith(('.', ' ')):
        raise ValueError('Use a name of 1–64 letters, numbers, spaces, dots, hyphens or underscores. No paths.')
    return name + '.png'


def read_image(path):
    with Image.open(path) as im:
        if im.size not in ((16, 16), (72, 16)):
            raise ValueError('Drawings must be 16×16 or 72×16 PNGs.')
        return {'width': im.width, 'height': im.height, 'pixels': build.encode(im.convert('RGBA'))}


def write_image(path, data, provider=False):
    width, height, pixels = data.get('width'), data.get('height'), data.get('pixels')
    if type(width) is not int or type(height) is not int or (width, height) not in (((16, 16),) if provider else ((16, 16), (72, 16))):
        raise ValueError('Provider logos must be 16×16. Custom drawings can also be 72×16.')
    if not isinstance(pixels, list) or len(pixels) != width * height or not all(c is None or isinstance(c, str) and COLOR.fullmatch(c) for c in pixels):
        raise ValueError('Invalid pixel data.')
    im = Image.new('RGBA', (width, height))
    im.putdata([(0, 0, 0, 0) if c is None else tuple(bytes.fromhex(c[1:] + ('ff' if len(c) == 7 else ''))) for c in pixels])
    # Replace only a complete image, so a simultaneous build cannot read half a PNG.
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix='.tmp', delete=False) as f:
        temp = Path(f.name)
    try:
        im.save(temp, format='PNG')
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


class Workshop(ThreadingHTTPServer):
    def __init__(self, address, root=build.ROOT):
        self.root = Path(root)
        self.folder = self.root / 'design-ui'
        self.custom = self.folder / 'output/custom'
        self.custom.mkdir(parents=True, exist_ok=True)
        super().__init__(address, Handler)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(args[2].folder), **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def respond(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        try:
            if path == '/api/catalog':
                self.respond(build.catalog(self.server.root))
            elif path == '/api/custom':
                self.respond(sorted(p.stem for p in self.server.custom.glob('*.png') if not p.is_symlink()))
            elif path.startswith('/api/custom/'):
                file = self.server.custom / filename(path[len('/api/custom/'):])
                if file.is_symlink():
                    raise ValueError('Use a PNG stored in the custom folder, not a link.')
                self.respond(read_image(file))
            elif path.startswith('/api/'):
                self.respond({'error': 'Not found'}, 404)
            else:
                if path == '/': self.path = '/editor.html'
                super().do_GET()
        except FileNotFoundError:
            self.respond({'error': 'File not found'}, 404)
        except (ValueError, OSError) as error:
            self.respond({'error': str(error)}, 400)

    def do_POST(self):
        # Only the workshop origin may write. Do not enable CORS on this file writer.
        origin = self.headers.get('Origin')
        expected = 'http://%s:%s' % self.server.server_address
        if origin and origin != expected or self.headers.get_content_type() != 'application/json':
            self.respond({'error': 'Open the editor from ' + expected}, 403)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 32768:
                raise ValueError('Invalid drawing size.')
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict): raise ValueError('Invalid drawing data.')
            path = unquote(urlsplit(self.path).path)
            if path.startswith(('/api/current/', '/api/suggestions/')):
                kind, _, rest = path[len('/api/'):].partition('/')
                id, _, name = rest.partition('/')
                if id not in {p['id'] for p in build.discover_providers(self.server.root)}: raise ValueError('Unknown provider.')
                if kind == 'current':
                    if name: raise ValueError('Invalid provider path.')
                    target = self.server.root / 'src/images' / (id + '.png')
                else:
                    if name == 'current': raise ValueError('Choose a suggestion name other than current.')
                    file = filename(name)
                    folder = self.server.folder / 'output/suggestions' / id
                    folder.mkdir(parents=True, exist_ok=True)
                    target = folder / file
                write_image(target, data, provider=True)
            elif path.startswith('/api/custom/'):
                target = self.server.custom / filename(path[len('/api/custom/'):])
                write_image(target, data)
            else:
                self.respond({'error': 'Not found'}, 404)
                return
            self.respond({'saved': str(target.relative_to(self.server.root))})
        except (ValueError, OSError) as error:
            self.respond({'error': str(error)}, 400)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    args = parser.parse_args()
    build.main()
    server = Workshop(('127.0.0.1', args.port))
    print(f'Icon workshop: http://127.0.0.1:{server.server_port}', flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()
