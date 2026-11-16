"""Real HTTP and disk checks for the development-only icon workshop."""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'design-ui'))
from serve import Workshop


class IconFilesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        folder = self.root / 'design-ui'
        folder.mkdir(parents=True)
        (self.root / 'src/images').mkdir(parents=True)
        Image.new('RGBA', (16, 16), (1, 2, 3, 255)).save(self.root / 'src/images/github.png')
        (self.root / 'src/providers.ts').write_text('export const providers = [{id: "github", name: "GitHub"}];')
        self.server = Workshop(('127.0.0.1', 0), self.root)
        self.thread = threading.Thread(target=self.server.serve_forever)
        self.thread.start()
        self.url = 'http://127.0.0.1:' + str(self.server.server_port)

    def tearDown(self):
        self.server.shutdown(); self.thread.join(); self.server.server_close(); self.temp.cleanup()

    def request(self, path, data=None, origin=None):
        headers = {'Content-Type': 'application/json'}
        if origin: headers['Origin'] = origin
        req = Request(self.url + path, data=None if data is None else json.dumps(data).encode(), headers=headers)
        try:
            with urlopen(req) as response: return response.status, json.load(response)
        except HTTPError as response: return response.code, json.load(response)

    def drawing(self, width=16):
        pixels = [None] * (width * 16)
        pixels[0] = '#12345680'; pixels[-1] = '#abcdef'
        return {'width': width, 'height': 16, 'pixels': pixels}

    def test_current_reads_the_app_file_and_saves_without_reduction(self):
        self.assertEqual(self.request('/api/catalog')[1][0]['variants']['current'][0], '#010203')
        data = self.drawing()
        self.assertEqual(self.request('/api/current/github', data)[0], 200)
        with Image.open(self.root / 'src/images/github.png') as im:
            self.assertEqual(im.size, (16, 16))
            self.assertEqual(im.getpixel((0, 0)), (18, 52, 86, 128))
            self.assertEqual(im.getpixel((15, 15)), (171, 205, 239, 255))
        Image.new('RGBA', (16, 16), (4, 5, 6, 255)).save(self.root / 'src/images/github.png')
        self.assertEqual(self.request('/api/catalog')[1][0]['variants']['current'][0], '#040506')
        self.assertFalse((self.root / 'design-ui/current').exists())

    def test_named_drawings_save_and_load_at_both_sizes_outside_app(self):
        for width, name in [(16, 'my%20icon'), (72, 'screen-idea')]:
            data = self.drawing(width)
            status, saved = self.request('/api/custom/' + name, data, self.url)
            self.assertEqual(status, 200)
            self.assertTrue(saved['saved'].startswith('design-ui/output/custom/'))
            self.assertEqual(self.request('/api/custom/' + name)[1], {**data, 'pixels': ['#12345680', *([None]*(width*16-2)), '#abcdef']})
        self.assertEqual(self.request('/api/custom')[1], ['my icon', 'screen-idea'])
        self.assertEqual(list((self.root / 'src/images').iterdir()), [self.root / 'src/images/github.png'])
        # Saving an opened name updates that same file rather than making a download suffix.
        self.request('/api/custom/my%20icon', self.drawing(72))
        self.assertEqual(self.request('/api/custom/my%20icon')[1]['width'], 72)
        self.assertEqual(len(list((self.root / 'design-ui/output/custom').glob('*.png'))), 2)

    def test_discovers_new_providers_and_optional_suggestions_without_rebuild(self):
        registry = self.root / 'src/providers.ts'
        registry.write_text('export const providers = [{id: "github", name: "GitHub"}, {id: "example", name: "Example"}];')
        Image.new('RGBA', (16, 16), (4, 5, 6, 255)).save(self.root / 'src/images/example.png')
        data = self.request('/api/catalog')[1]
        self.assertEqual([p['id'] for p in data], ['github', 'example'])
        self.assertEqual(data[1]['suggestions'], [])
        self.assertIsNone(data[1]['reference'])
        folder = self.root / 'design-ui/output/suggestions/example'
        folder.mkdir(parents=True)
        Image.new('RGBA', (16, 16), (7, 8, 9, 255)).save(folder / 'thin-lines.png')
        (folder / 'thin-lines.json').write_text(json.dumps({'name': 'Thin lines', 'description': 'One pixel strokes'}))
        data = self.request('/api/catalog')[1][1]
        self.assertEqual(data['suggestions'][0]['name'], 'Thin lines')
        self.assertEqual(data['variants']['thin-lines'][0], '#070809')
        # The same discovered provider is accepted by the save path.
        self.assertEqual(self.request('/api/current/example', self.drawing())[0], 200)
        (folder / 'thin-lines.png').unlink()
        self.assertEqual(self.request('/api/catalog')[1][1]['suggestions'], [])

    def test_provider_reference_metadata_is_optional_and_loaded_from_its_file(self):
        folder = self.root / 'design-ui/providers'
        folder.mkdir()
        (folder / 'github.json').write_text(json.dumps({'logo_url': 'https://example.com/logo.png', 'source_url': 'https://example.com/', 'reference_label': 'Original mark'}))
        reference = self.request('/api/catalog')[1][0]['reference']
        self.assertEqual(reference, {'image': 'https://example.com/logo.png', 'page': 'https://example.com/', 'label': 'Original mark'})

    def test_suggestion_save_is_discovered_and_never_changes_the_current_logo(self):
        current = (self.root / 'src/images/github.png').read_bytes()
        status, saved = self.request('/api/suggestions/github/my%20outline', self.drawing())
        self.assertEqual(status, 200)
        self.assertEqual(saved['saved'], 'design-ui/output/suggestions/github/my outline.png')
        data = self.request('/api/catalog')[1][0]
        self.assertEqual(data['suggestions'][0]['name'], 'my outline')
        self.assertEqual(data['variants']['my outline'][0], '#12345680')
        self.assertEqual((self.root / 'src/images/github.png').read_bytes(), current)
        self.assertEqual(self.request('/api/suggestions/github/current', self.drawing())[0], 400)
        self.assertEqual(self.request('/api/suggestions/github/..%2Foutside', self.drawing())[0], 400)
        self.assertEqual(self.request('/api/suggestions/github/wide', self.drawing(72))[0], 400)
        self.assertEqual(self.request('/api/suggestions/unknown/test', self.drawing())[0], 400)
        self.assertEqual((self.root / 'src/images/github.png').read_bytes(), current)

    def test_invalid_writes_preserve_files_and_cannot_escape_folders(self):
        before = (self.root / 'src/images/github.png').read_bytes()
        self.assertEqual(self.request('/api/current/github', self.drawing(72))[0], 400)
        self.assertEqual(self.request('/api/current/unknown', self.drawing())[0], 400)
        self.assertEqual(self.request('/api/custom/..%2Fescape', self.drawing())[0], 400)
        data = self.drawing(); data['pixels'][8] = '#nope'
        self.assertEqual(self.request('/api/current/github', data)[0], 400)
        self.assertEqual(self.request('/api/current/github', self.drawing(), 'https://example.com')[0], 403)
        self.assertEqual((self.root / 'src/images/github.png').read_bytes(), before)
        self.assertEqual(self.request('/api/custom')[1], [])


if __name__ == '__main__':
    unittest.main()
