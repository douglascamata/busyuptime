#!/usr/bin/env python3
"""Measure the app on BUSY Bar in an isolated copy; restore Uptime afterward."""
import argparse
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser()
parser.add_argument('--host', default='10.0.4.20')
parser.add_argument('--cold', action='store_true', help='Start the probe without saved data')
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent
base = f'http://{args.host}/api'
app = 'io.github.douglascamata.uptime'
probe = app + '.profile'

def request(path, data=None, method=None):
    with urlopen(Request(base + path, data=data, method=method, headers={'Content-Type':'application/octet-stream'}), timeout=30) as response:
        return json.load(response)

def stop():
    try:
        request('/apps/quit', b'')
    except HTTPError as error:
        if error.code != 409:
            raise

def storage(identifier):
    return '/storage/read?path=/ext/apps_data/jsrunner/' + identifier + '.localstorage.json'

def replace(source, before, after):
    assert source.count(before) == 1, f'Instrumentation anchor changed: {before}'
    return source.replace(before, after)

temp_base = Path.home() / 'code/tmp'
temp_base.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='uptime-profile-', dir=temp_base) as folder:
    folder = Path(folder)
    shutil.copytree(root / 'src', folder / 'src')
    shutil.copy(root / 'package.json', folder / 'package.json')
    (folder / 'node_modules').symlink_to(root / 'node_modules')
    manifest = folder / 'src/appmeta/manifest.json'
    meta = json.loads(manifest.read_text())
    meta.update(id=probe, name='Uptime profile')
    manifest.write_text(json.dumps(meta))
    main = folder / 'src/main.ts'
    code = main.read_text()
    code = replace(code, 'function main(): void {', '''function main(): void {
  const startedAt = Date.now();
  let inputAt = 0;
  const measurements = {firstFrameMs: 0, inputMs: [] as number[], renderMs: [] as number[], displayMs: [] as number[]};''')
    code = replace(code, '          const now = Date.now();', '          const renderAt = Date.now();\n          const now = Date.now();')
    code = replace(code, '          if (changedJson.length) {', '          const builtAt = Date.now();\n          if (changedJson.length) {')
    code = replace(code, '          previous = next;', '''          previous = next;
          if (!measurements.firstFrameMs) measurements.firstFrameMs = Date.now() - startedAt;
          if (inputAt && changedJson.length) {
            if (measurements.inputMs.length < 20) {
              measurements.inputMs.push(Date.now() - inputAt);
              measurements.renderMs.push(builtAt - renderAt);
              measurements.displayMs.push(Date.now() - builtAt);
            }
            inputAt = 0;
          }
          localStorage.setItem("profile", JSON.stringify(measurements));''')
    code = replace(code, '    if (event.key === "encoder") {', '''    if (event.key === "encoder" || event.action === "short") inputAt = Date.now();
    if (event.key === "encoder") {''')
    main.write_text(code)
    subprocess.run([str(root / 'node_modules/.bin/busy-cli'), 'build'], cwd=folder, check=True)
    boot = request('/status/system')['boot_time']
    stop()
    saved = request(storage(app))
    # The probe owns a different storage file. Production cache is never changed.
    seed = {'format_version':1, 'data':{} if args.cold else {k:v for k,v in saved['data'].items() if k.endswith('-status-v1')}}
    try:
        staged = request('/apps/stage', (folder / f'dist/{probe}.tgz').read_bytes())
        request('/apps/install?install_key=' + str(staged['install_key']), b'')
        request('/storage/write?path=/ext/apps_data/jsrunner/' + probe + '.localstorage.json', json.dumps(seed).encode())
        request('/apps/launch?app_id=' + probe, b'')
        time.sleep(1)
        for key in ['start', 'down', 'down', 'up', 'down', 'up']:
            request('/input?key=' + key, b'')
            time.sleep(1)
        result = json.loads(request(storage(probe))['data']['profile'])
        result.update(cold=args.cold, boot_time=boot, rebooted=request('/status/system')['boot_time'] != boot)
        path = root / '.agents/screenshots' / ('profile-cold.json' if args.cold else 'profile-warm.json')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result), flush=True)
        assert not result['rebooted'], 'Device restarted'
        assert len(result['inputMs']) == 6, 'An input did not produce a frame'
    finally:
        request('/input?key=start', b'')
        request('/input?key=back', b'')
        time.sleep(2)
        assert request('/status/system')['boot_time'] == boot, 'Device restarted on exit'
        stop()
        request('/apps/launch?app_id=' + app, b'')
        request('/apps?app_id=' + probe, method='DELETE')
