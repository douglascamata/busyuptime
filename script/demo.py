#!/usr/bin/env python3
"""Prepare a one-launch replay from today's real GitHub incident records.

Run while Uptime is stopped. --load writes the replay to the connected bar.
The full source records stay on the Mac; only fields used by the app go to the bar.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', default='10.0.4.20')
parser.add_argument('--load', action='store_true')
args = parser.parse_args()
now = datetime.now(timezone.utc)
day = now.date().isoformat()
base = 'https://www.githubstatus.com'
feed = ET.fromstring(urlopen(base + '/history.atom', timeout=20).read())
ns = {'a': 'http://www.w3.org/2005/Atom'}
incidents = []
for entry in feed.findall('a:entry', ns):
    if entry.findtext('a:updated', '', ns)[:10] != day:
        continue
    incident_id = entry.find('a:link', ns).attrib['href'].rsplit('/', 1)[-1]
    record = json.load(urlopen(base + '/api/v2/incidents/' + incident_id + '.json', timeout=20))['incident']
    started = record['started_at'] or record['created_at']
    ended = record['resolved_at'] or now.isoformat()
    if started[:10] <= day <= ended[:10]:
        incidents.append(record)
if not incidents:
    raise SystemExit('No incidents for today; no demo data was written.')

folder = Path(__file__).resolve().parent.parent / '.agents/screenshots'
folder.mkdir(parents=True, exist_ok=True)
source = {'captured_at': now.isoformat(), 'incidents': incidents}
source_path = folder / ('demo-source-' + day + '.json')
source_path.write_text(json.dumps(source, indent=2) + '\n')
fields = ['name', 'impact', 'status', 'started_at', 'created_at', 'resolved_at']
compact = [{**{k: item[k] for k in fields}, 'components': [{'name': c['name']} for c in item['components']]} for item in incidents]
seed = json.dumps({'provider': 'github', 'at': int(now.timestamp() * 1000), 'summary': {'status': {'indicator': 'none'}, 'incidents': compact}}, separators=(',', ':'))
if len(seed.encode()) > 8192:
    raise SystemExit('Today\'s replay exceeds the 8 KB device budget; not loaded.')
(folder / 'demo-seed.json').write_text(seed)
print(f'Saved {len(incidents)} real incidents to {source_path}; replay is {len(seed)} bytes.')
for item in incidents:
    print(item['name'], item['status'], item['started_at'], item['resolved_at'])

if args.load:
    api = 'http://' + args.host + '/api/storage/'
    query = urlencode({'path': '/ext/apps_data/jsrunner/io.github.douglascamata.uptime.localstorage.json'})
    stored = json.load(urlopen(api + 'read?' + query, timeout=10))
    original_status = stored['data'].get('github-status-v1')
    stored['data']['demo-v1'] = seed
    request = Request(api + 'write?' + query, data=json.dumps(stored).encode(), headers={'Content-Type': 'application/octet-stream'}, method='POST')
    with urlopen(request, timeout=10) as response:
        response.read()
    checked = json.load(urlopen(api + 'read?' + query, timeout=10))
    assert checked['data']['demo-v1'] == seed
    assert checked['data'].get('github-status-v1') == original_status
    print('Loaded one-launch demo. Saved GitHub status is unchanged. Start Uptime to replay it.')
