#!/usr/bin/env python3
"""Exercise real buttons and prove the device does not reboot. Uses only stdlib."""
import argparse
import json
import time
from pathlib import Path
from urllib.request import Request, urlopen

parser = argparse.ArgumentParser()
parser.add_argument('--seconds', type=int, default=180)
parser.add_argument('--host', default='10.0.4.20')
args = parser.parse_args()
base = f'http://{args.host}/api'
def request(path, method='GET'):
    with urlopen(Request(base + path, method=method),timeout=15) as response:
        return response.read()
def info(): return json.loads(request('/status/system'))
first = info()
started = time.monotonic()
checks = 0
frames = set()
while time.monotonic() - started < args.seconds:
    assert info()['boot_time'] == first['boot_time'], 'Device rebooted'
    request('/input?key=start','POST')
    time.sleep(1)
    frames.add(request('/screen?display=0'))
    request('/input?key=down','POST')
    request('/input?key=up','POST')
    if checks % 4 == 0: request('/input?key=ok','POST')
    checks += 1
    print(f'{round(time.monotonic()-started)}s: navigation {checks}, boot time unchanged', flush=True)
    time.sleep(9)
assert len(frames) >= 2, 'Buttons did not change the display'
request('/log_dump','POST')
logs = request('/storage/read?path=/ext/log.txt').decode(errors='replace')
# Inspect only events after this run began; firmware logs use milliseconds since boot.
import re
boot_seconds = time.time() - first['boot_time'] - (time.monotonic()-started)
new_logs = '\n'.join(line for line in logs.splitlines() if re.match(r'^\d+ ',line) and int(line.split(' ',1)[0]) >= boot_seconds * 1000)
assert not re.search(r'JSGlue.*fatal|JS fatal event|heap overflow',new_logs,re.I), 'JS heap failure in firmware log'
assert not re.search(r'io\.github\.douglascamata\.uptime.*(Display HTTP|Expected a function)',new_logs), 'App display error in firmware log'
result = {'seconds':round(time.monotonic()-started),'button_cycles':checks,'distinct_frames':len(frames),'boot_time':first['boot_time'],'rebooted':False}
path = Path(__file__).resolve().parent.parent / '.agents/screenshots' / 'device-verification.json'
path.parent.mkdir(parents=True, exist_ok=True)
path.write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result),flush=True)
