#!/usr/bin/env python3
"""Build and optionally install the isolated option-3 daily-view demo."""
import argparse
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', default='10.0.4.20')
parser.add_argument('--load', action='store_true', help='Install and leave the demo running')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
app = 'app.douglas.uptime'
demo = app + '.design-demo'
base = 'http://' + args.host + '/api'

def request(path, data=None):
    with urlopen(Request(base + path, data=data, headers={'Content-Type':'application/octet-stream'}), timeout=30) as response:
        return json.load(response)

settings = request('/apps/settings?app_id=' + app)['values']
store_path = '/storage/read?path=/ext/apps_data/jsrunner/' + app + '.localstorage.json'
stored = request(store_path)
providers = json.loads(subprocess.check_output(['node', '--input-type=module', '-e',
    'import {providers} from "./src/providers.ts"; console.log(JSON.stringify(providers.map(({id,name})=>({id,name}))));'], cwd=root))
seed = {'at': 0, 'providers': []}
for provider in providers:
    if settings.get('providers', {}).get(provider['id'], {}).get('enabled', True) is False:
        continue
    key = ('' if provider['id'] == 'github' else provider['id'] + '-') + 'history-v1'
    saved = json.loads(stored['data'][key])
    seed['at'] = max(seed['at'], saved['current']['checkedAt'])
    days = saved['days']
    if isinstance(days, str):
        days = [{'.': -1, '0': 0, '1': 1, '2': 2}.get(c, -1) for c in days]
    seed['providers'].append({**provider, 'history': {'firstDay': saved['firstDay'], 'days': days}})
if not seed['providers']:
    raise SystemExit('Enable a provider and let Uptime save history before running this demo.')

scratch = Path.home() / 'code/tmp/uptime-daily-demo-25325b'
scratch.mkdir(parents=True, exist_ok=True)
output = root / '.agents/diagnostics/daily-demo'
output.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=scratch) as temp:
    work = Path(temp)
    shutil.copytree(root / 'src', work / 'src')
    shutil.copytree(root / 'types', work / 'types')
    shutil.copy(root / 'package.json', work / 'package.json')
    shutil.copy(root / 'tsconfig.json', work / 'tsconfig.json')
    (work / 'node_modules').symlink_to(root / 'node_modules')
    manifest = work / 'src/appmeta/manifest.json'
    meta = json.loads(manifest.read_text())
    meta.update(id=demo, name='Uptime design demo', description='Option 3 layout preview; health and refresh are simulated')
    manifest.write_text(json.dumps(meta))
    (work / 'src/daily_demo.ts').write_text((root / 'script/daily_demo.ts').read_text().replace('"../src/', '"./'))
    (work / 'src/daily_demo.json').write_text(json.dumps(seed))
    (work / 'src/main.ts').write_text('import {startDemo, type DemoSeed} from "./daily_demo.ts";\nimport seed from "./daily_demo.json" with {type:"json"};\nstartDemo(seed as DemoSeed);\n')
    subprocess.run([str(root / 'node_modules/.bin/tsc')], cwd=work, check=True)
    subprocess.run([str(root / 'node_modules/.bin/busy-cli'), 'build', '--bundle'], cwd=work, check=True)
    archive = output / (demo + '.tgz')
    shutil.copy(work / ('dist/' + demo + '.tgz'), archive)
(output / 'seed.json').write_text(json.dumps(seed, indent=2) + '\n')
print('Built', archive, flush=True)
if args.load:
    try:
        request('/apps/quit', b'')
    except HTTPError as error:
        if error.code != 409:
            raise
    # Stop first so the production snapshot cannot change during verification.
    saved = request(store_path)
    try:
        staged = request('/apps/stage', archive.read_bytes())
    except TimeoutError:
        staged = request('/apps/stage', archive.read_bytes())
    request('/apps/install?install_key=' + str(staged['install_key']), b'')
    request('/apps/launch?app_id=' + demo, b'')
    time.sleep(1)
    assert request(store_path) == saved, 'Production cache changed'
    assert request('/apps/settings?app_id=' + app)['values'] == settings, 'Production settings changed'
    print('Demo running. Wheel: provider; OK: pause/play; hold OK: blue indicator; Back: exit.')
