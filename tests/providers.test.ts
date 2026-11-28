import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {IncidentStream, SummaryStream, readIncidents} from '../src/incidents.ts';
import {providers, normalize} from '../src/providers.ts';
import {applySummary, incidentCard} from '../src/status.ts';

const now = Date.parse('2026-11-04T19:00:00Z');
const fixture = (name: string) => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
function chunks(text: string, size = 127): Response {
  let offset = 0;
  return new Response(new ReadableStream({pull(controller) {
    if(offset === text.length) {controller.close(); return;}
    controller.enqueue(new TextEncoder().encode(text.slice(offset, offset + size)));
    offset = Math.min(offset + size, text.length);
  }}));
}

function scanner(accept: ConstructorParameters<typeof IncidentStream>[0]) {
  const parser = new IncidentStream(accept);
  return {push: (text: string) => parser.push(new TextEncoder().encode(text)), finish: parser.finish};
}

test('shared parser reads real provider records and discards long update bodies', async () => {
  for (const id of ['github','openai','anthropic','jira']) {
    const raw = fixture(id + '-incidents.json');
    const expected = JSON.parse(raw).incidents;
    const items: any[] = [];
    const parser = scanner(i => items.push(i));
    for (let offset = 0; offset < raw.length; offset += 113) parser.push(raw.slice(offset, offset+113));
    parser.finish();
    assert.equal(items.length, expected.length);
    assert.equal(items[0].created_at, expected[0].created_at);
    assert.equal(items[0].incident_updates, null);
  }
  const items: any[] = [];
  const parser = scanner(i => items.push(i));
  parser.push('{"incidents":[{"id":"one","incident_updates" : [');
  for(let i=0;i<10000;i++) parser.push((i ? ',' : '') + '{"body":"braces } [ and quote \\\" and slash \\\\"}');
  parser.push('],"components":[{"name":"API"}]}]}');
  parser.finish();
  assert.deepEqual(items, [{id:'one',incident_updates:null,components:[{name:'API'}]}]);
});

test('Jira reads only its live summary and maps a real three-service incident to timed cards', async () => {
  const original = globalThis.fetch;
  const raw = fixture('jira-incidents.json');
  const provider = providers.find(p => p.id === 'jira')!;
  const incident = JSON.parse(raw).incidents[0];
  const calls: string[] = [];
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    return chunks(path.endsWith('summary.json')
      ? JSON.stringify({ page: { id: 'p' }, components: [{ name: 'Viewing content', description: 'skip me' }], incidents: [{ ...incident, status: 'investigating', resolved_at: null }], scheduled_maintenances: [], status: { indicator: 'none' } })
      : raw, 256);
  };
  try {
    const result = await provider.read(provider.base, now, () => false);
    assert.deepEqual(calls, ['/api/v2/summary.json']);
    const current = applySummary(normalize(provider, result.summary!), now);
    assert.equal(current.incidents, 1);
    assert.equal(current.level, 2);
    assert.deepEqual(current.affected.map(c => c.name), ['Content', 'Search', 'Automate']);
    assert.ok(current.affected.every(c => c.startedAt === Date.parse('2026-11-02T00:10:48.681Z')));
    const replay = applySummary(normalize(provider, {status:{indicator:'none'},incidents:[incident]}), now, true);
    assert.equal(incidentCard(replay.affected[0], now).duration, '28m');
    assert.equal('history' in provider, false, 'Providers have no history fetcher');
  } finally { globalThis.fetch = original; }
});

test('stream handles every byte boundary and rejects truncated or oversized records', () => {
  const data = '{"page":{},"incidents":[{"id":"a","name":"escaped \\\" } [ \\\\"},{"id":"b"}]}';
  const items: any[] = [];
  const parser = scanner(i => items.push(i));
  for(const c of data) parser.push(c);
  parser.finish();
  assert.deepEqual(items, JSON.parse(data).incidents);
  for(const raw of ['<html>Error</html>','{"incidents":[{"id":"a"}']) {
    const bad = scanner(()=>{});bad.push(raw);assert.throws(()=>bad.finish(),/Incomplete/);
  }
  assert.throws(()=>scanner(()=>{}).push('{"incidents":[{"name":"'+'x'.repeat(17000)),/memory budget/);
});

test('the incident list keeps only unresolved incidents across 1-byte chunks and rejects invalid dates', async () => {
  const original = globalThis.fetch;
  const record = (id: string, status: string, extra = {}) => ({id,name:'Issue '+id,impact:'major',status,created_at:'2026-11-04T12:00:00Z',components:[{name:'API'}],...extra});
  globalThis.fetch = async () => chunks(JSON.stringify({incidents:[
    record('old','resolved',{resolved_at:'2026-11-04T13:00:00Z'}),
    record('pm','postmortem',{resolved_at:'2026-11-04T13:00:00Z'}),
    record('open','investigating'),
    record('watch','monitoring',{started_at:'2026-11-04T11:00:00Z'}),
  ]}), 1);
  try {
    const result = await readIncidents('https://example.test',now,()=>false);
    assert.deepEqual(result.incidents.map(i=>[i.id,i.status]),[['open','investigating'],['watch','monitoring']]);
    assert.equal(result.unchanged,undefined);
    globalThis.fetch = async()=>chunks('{"incidents":[]}');
    assert.deepEqual((await readIncidents('x',now,()=>false)).incidents,[]);
    globalThis.fetch = async()=>chunks(JSON.stringify({incidents:[record('bad','investigating',{created_at:'soon'})]}));
    await assert.rejects(readIncidents('x',now,()=>false),/Invalid incident date/);
    globalThis.fetch = async()=>chunks(JSON.stringify({incidents:[record('bad','resolved',{resolved_at:null})]}));
    await assert.rejects(readIncidents('x',now,()=>false),/Invalid incident date/);
  } finally {globalThis.fetch=original;}
});

test('OpenAI joins feed components by incident id and uses API timestamps for duration', async () => {
  const original = globalThis.fetch;
  const data = JSON.parse(fixture('openai-incidents.json'));
  // Replay a real resolved record as active to exercise the live-only join.
  data.incidents[0].status='investigating';data.incidents[0].resolved_at=null;
  data.incidents[1].status='monitoring';data.incidents[1].resolved_at=null;
  const calls: string[]=[];
  globalThis.fetch = async input => {
    const url=String(input);calls.push(url);
    return chunks(url.endsWith('status.json') ? '{"status":{"indicator":"none"}}' : url.endsWith('incidents.json') ? JSON.stringify(data) : fixture('openai-history.atom'));
  };
  try {
    const provider=providers[1];
    const result=await provider.read(provider.base,now,()=>false);
    assert.equal(result.summary!.incidents.length,2);
    assert.deepEqual(result.summary!.incidents[0].components,[{name:'File uploads'}]);
    assert.ok(result.summary!.incidents[1].components!.length > 1);
    const current=applySummary(normalize(provider,result.summary!),now);
    assert.equal(current.incidents,2);assert.equal(current.level,1);
    assert.equal(current.affected[0].name,'Uploads');
    assert.equal(current.affected[0].startedAt,Date.parse(data.incidents[0].created_at));
    assert.equal(current.affected[0].endedAt,undefined);
    assert.equal(calls.length,3);
  } finally {globalThis.fetch=original;}
});

test('Anthropic maps real components to compact cards; missing components use its own name', () => {
  const data=JSON.parse(fixture('anthropic-incidents.json'));
  const provider=providers[2];
  const raw=data.incidents.find((i:any)=>i.components.some((c:any)=>c.name.includes('Claude API')));
  assert.ok(raw);
  const summary=normalize(provider,{status:{indicator:'none'},incidents:[raw]});
  const current=applySummary(summary,now,true);
  assert.ok(current.affected.some(c=>incidentCard(c,now).name==='API'));
  const fallback=normalize(provider,{status:{indicator:'minor'},incidents:[{name:'Service issue',impact:'minor',status:'investigating',created_at:new Date(now).toISOString()}]});
  assert.equal(fallback.incidents[0].components![0].name,'Anthropic');
});

test('quoted strings and nested update arrays survive every chunk size without retaining prose', () => {
  const record = {id:'edge',name:'Time: "quoted" \\ end\\',incident_updates:[{body:'JSON ]} and \\" quotes',nested:[{test:'value'}]}],components:[{name:'API'}]};
  const data=JSON.stringify({page:{},incidents:[record,record]});
  for(let size=1;size<=data.length;size++) {
    const items:any[]=[];const parser=scanner(item=>items.push(item));
    for(let i=0;i<data.length;i+=size)parser.push(data.slice(i,i+size));
    parser.finish();assert.deepEqual(items,[{...record,incident_updates:null},{...record,incident_updates:null}]);
  }
  const huge=JSON.stringify({incidents:[{id:'x',name:'x'.repeat(9000)}]});
  assert.throws(()=>scanner(()=>assert.fail('Oversized record reached JSON.parse output')).push(huge),/memory budget/);
});

test('many active incidents cannot grow retained state beyond its memory budget', async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>chunks(JSON.stringify({incidents:Array.from({length:100},(_,i)=>({
    id:String(i),name:'Issue '+i,impact:'major',status:'investigating',created_at:'2026-11-04T12:00:00Z',components:[{name:'Actions'}],
  }))}));
  try {await assert.rejects(readIncidents('https://test',now,()=>false),/memory budget/);}finally{globalThis.fetch=original;}
});

test('large component metadata hits the record limit even on a resolved incident', async () => {
  const original = globalThis.fetch;
  const raw = JSON.stringify({incidents:[{
    id:'metadata',name:'API issue',impact:'major',status:'resolved',
    started_at:'2026-11-03T23:30:00Z',resolved_at:'2026-11-04T00:10:00Z',
    components:[{name:'API',description:'Discarded metadata '.repeat(2000)}],
  }]});
  globalThis.fetch = async () => chunks(raw, 2048);
  try {
    await assert.rejects(readIncidents('https://test', now, () => false), /memory budget/);
  } finally { globalThis.fetch = original; }
});

test('page metadata after the incidents array cannot become another incident', () => {
  const raw = JSON.stringify({incidents:[{id:'one',components:[]}],page:{id:'page-id',name:'Status'}});
  for (const size of [1,7,113,2048]) {
    const records: unknown[] = [];
    const parser = scanner(item => records.push(item));
    for (let offset=0;offset<raw.length;offset+=size) parser.push(raw.slice(offset,offset+size));
    parser.finish();
    assert.deepEqual(records,[{id:'one',components:[]}]);
  }
});

test('OpenAI component enrichment also respects the retained incident budget', async()=>{
  const original=globalThis.fetch;
  const incident={id:'active',name:'Issue',impact:'minor',status:'investigating',created_at:'2026-11-04T12:00:00Z'};
  const feed='<feed><entry><id>https://status.openai.com/incidents/active</id><summary><li>'+ 'x'.repeat(4100) +' (Degraded)</li></summary></entry></feed>';
  globalThis.fetch=async input=>chunks(String(input).endsWith('status.json') ? '{"status":{"indicator":"minor"}}' : String(input).endsWith('incidents.json') ? JSON.stringify({incidents:[incident]}) : feed);
  try {await assert.rejects(providers[1].read(providers[1].base,now,()=>false),/memory budget/);}finally{globalThis.fetch=original;}
});

test('OpenAI stops after complete entries for every active incident, before unrelated feed entries', async () => {
  const original = globalThis.fetch;
  const data = JSON.parse(fixture('openai-incidents.json'));
  data.incidents = data.incidents.slice(0, 2).map((item:any) => ({...item,status:'monitoring',resolved_at:null}));
  const feed = fixture('openai-history.atom');
  const first = feed.indexOf('</entry>') + 8;
  const second = feed.indexOf('</entry>', first) + 8;
  let reads = 0;
  let cancelled = false;
  globalThis.fetch = async input => {
    const url = String(input);
    if (!url.endsWith('.atom')) return chunks(url.endsWith('status.json') ? '{"status":{"indicator":"none"}}' : JSON.stringify(data));
    return {ok:true,body:{getReader:()=>({
      read:async()=>{
        const parts=[feed.slice(0,first),feed.slice(first,second)];
        assert.ok(reads < parts.length, 'Unrelated feed entries must not be downloaded');
        return {done:false,value:new TextEncoder().encode(parts[reads++])};
      },
      cancel:async()=>{cancelled=true;},
    })}} as unknown as Response;
  };
  try {
    const result = await providers[1].read(providers[1].base, now, () => false);
    assert.equal(result.summary!.incidents.length, 2);
    assert.deepEqual(result.summary!.incidents[0].components, [{name:'File uploads'}]);
    assert.ok(result.summary!.incidents[1].components!.length > 1);
    assert.equal(reads, 2);
    assert.equal(cancelled, true);
  } finally {globalThis.fetch=original;}
});

test('OpenAI rejects a truncated active entry even when its summary is complete', async () => {
  const original = globalThis.fetch;
  const data = JSON.parse(fixture('openai-incidents.json'));
  data.incidents = [{...data.incidents[0],status:'monitoring',resolved_at:null}];
  const feed = fixture('openai-history.atom');
  globalThis.fetch = async input => chunks(String(input).endsWith('status.json') ? '{"status":{"indicator":"none"}}' : String(input).endsWith('incidents.json') ? JSON.stringify(data) : feed.slice(0, feed.indexOf('</summary>') + 10));
  try {await assert.rejects(providers[1].read(providers[1].base,now,()=>false), /Incomplete feed/);}
  finally {globalThis.fetch=original;}
});

test('OpenAI rejects a cut-off incident list or Atom feed without retrying, then recovers on the next check', async () => {
  const original=globalThis.fetch;
  const incident=(id:string)=>({id,name:'Issue',status:'monitoring',impact:'minor',created_at:'2026-11-04T12:00:00Z'});
  const entry=(id:string,name:string)=>`<entry><id>https://status.openai.com/incidents/${id}</id><summary><li>${name} (Degraded)</li></summary></entry>`;
  const calls:string[]=[];
  let lists=0;let feeds=0;
  globalThis.fetch=async input=>{
    const path=new URL(String(input)).pathname;calls.push(path);
    if(path.endsWith('status.json'))return chunks('{"status":{"indicator":"minor"}}');
    if(path.endsWith('incidents.json'))return chunks(++lists===1 ? '{"incidents":[' : JSON.stringify({incidents:[incident('a'),incident('b')]}));
    if(++feeds===1)return chunks('<feed>'+entry('a','Discard me')+'<entry>');
    // Return B first: A from the failed attempt must not satisfy completion.
    return chunks('<feed>'+entry('b','Codex')+entry('a','File uploads')+'</feed>',17);
  };
  try {
    await assert.rejects(providers[1].read(providers[1].base,now,()=>false),/Incomplete incidents/);
    assert.deepEqual(calls,['/api/v2/status.json','/api/v2/incidents.json']);
    await assert.rejects(providers[1].read(providers[1].base,now,()=>false),/Incomplete feed/);
    assert.deepEqual(calls.slice(2),['/api/v2/status.json','/api/v2/incidents.json','/history.atom']);
    const result=await providers[1].read(providers[1].base,now,()=>false);
    assert.deepEqual(result.summary!.incidents.map(i=>i.components),[[{name:'File uploads'}],[{name:'Codex'}]]);
    assert.deepEqual(calls.slice(5),['/api/v2/status.json','/api/v2/incidents.json','/history.atom']);
  } finally {globalThis.fetch=original;}
});

test('SummaryStream parses status and incidents in any key order across every chunk size while skipping components', () => {
  const inc = { id: 'i1', name: 'API slow', impact: 'minor', status: 'investigating', created_at: '2026-11-04T12:00:00Z', incident_updates: [{ body: 'long prose } ] \"' }], components: [{ name: 'API' }] };
  const bodies = [
    JSON.stringify({ page: { id: 'p' }, components: [{ name: 'A', description: 'x'.repeat(200) }], incidents: [inc], scheduled_maintenances: [{ id: 'm1' }], status: { indicator: 'minor', description: 'Minor' } }),
    JSON.stringify({ status: { indicator: 'none' }, incidents: [], page: { id: 'p' } }),
  ];
  for (const raw of bodies) {
    const expected = JSON.parse(raw);
    for (const size of [1, 2, 3, 7, 19, 64, raw.length]) {
      const items: any[] = [];
      const parser = new SummaryStream(item => items.push(item));
      for (let i = 0; i < raw.length; i += size) parser.push(new TextEncoder().encode(raw.slice(i, i + size)));
      const status = parser.finish();
      assert.deepEqual(status, expected.status);
      assert.equal(items.length, expected.incidents.length);
      if (items.length) {
        assert.equal(items[0].id, 'i1');
        assert.equal(items[0].incident_updates, null);
        assert.deepEqual(items[0].components, [{ name: 'API' }]);
      }
    }
  }
  const truncated = new SummaryStream(() => {});
  truncated.push(new TextEncoder().encode('{"incidents":[],"status":{"indicator":"none"}'));
  assert.throws(() => truncated.finish(), /Incomplete summary/);
});

test('IncidentStream and SummaryStream accept null values for discarded fields', () => {
  const incRaw = '{"incidents":[{"id":"a","incident_updates":null,"components":null,"name":"Test"}]}';
  for (const components of [true, false]) {
    for (const size of [1, 7, incRaw.length]) {
      const items: any[] = [];
      const parser = new IncidentStream(item => items.push(item), components);
      for (let i = 0; i < incRaw.length; i += size) parser.push(new TextEncoder().encode(incRaw.slice(i, i + size)));
      parser.finish();
      assert.equal(items.length, 1);
      assert.equal(items[0].incident_updates, null);
    }
  }
  const sumRaw = '{"page":null,"components":null,"incidents":[{"id":"a","incident_updates":null}],"scheduled_maintenances":null,"status":{"indicator":"none"}}';
  const sumItems: any[] = [];
  const sum = new SummaryStream(item => sumItems.push(item));
  for (let i = 0; i < sumRaw.length; i += 5) sum.push(new TextEncoder().encode(sumRaw.slice(i, i + 5)));
  assert.deepEqual(sum.finish(), { indicator: 'none' });
  assert.equal(sumItems.length, 1);
});

test('OpenAI rejects a complete Atom feed missing an active entry', async () => {
  const original = globalThis.fetch;
  let atomCalls = 0;
  const incident = { id: 'missing-id', name: 'Issue', status: 'investigating', impact: 'minor', created_at: '2026-11-04T12:00:00Z' };
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('status.json')) return chunks('{"status":{"indicator":"minor"}}');
    if (path.endsWith('incidents.json')) return chunks(JSON.stringify({ incidents: [incident] }));
    atomCalls++;
    return chunks('<feed><entry><id>https://status.openai.com/incidents/other</id><summary><li>API (Operational)</li></summary></entry></feed>');
  };
  try {
    await assert.rejects(providers[1].read(providers[1].base, now, () => false), /Missing active entry/);
    assert.equal(atomCalls, 1);
  } finally { globalThis.fetch = original; }
});

function byteChunks(data: Uint8Array, size = 127, headers?: Record<string, string>): Response {
  let offset = 0;
  return new Response(new ReadableStream({pull(controller) {
    if (offset >= data.length) { controller.close(); return; }
    controller.enqueue(data.subarray(offset, Math.min(offset + size, data.length)));
    offset += size;
  }}), headers ? { headers } : undefined);
}

test('AWS streams real UTF-16BE and UTF-8 /public/currentevents across odd and aligned chunks with the Middle East filter', async () => {
  const original = globalThis.fetch;
  const curBytes = readFileSync(new URL('./fixtures/aws-currentevents.json', import.meta.url));
  const awsNow = Date.parse('2026-11-24T00:00:00Z');
  const provider = providers.find(p => p.id === 'aws')!;
  const paths: string[] = [];
  try {
    // Default (ignore_middle_east: true): skips UAE & Bahrain (odd & aligned chunk sizes).
    for (const chunkSize of [113, 2048]) {
      globalThis.fetch = async input => { paths.push(new URL(String(input)).pathname); return byteChunks(curBytes, chunkSize); };
      const filteredLive = await provider.read(provider.base, awsNow, () => false);
      assert.equal(filteredLive.summary!.status.indicator, 'none');
      assert.deepEqual(filteredLive.summary!.incidents, []);
    }
    assert.deepEqual(paths, ['/public/currentevents', '/public/currentevents'], 'Only the live endpoint is read');

    // With ignore_middle_east: false: includes the real UAE & Bahrain outages.
    globalThis.fetch = async () => byteChunks(curBytes, 113);
    const live = await provider.read(provider.base, awsNow, () => false, undefined, { ignore_middle_east: false });
    const current = applySummary(normalize(provider, live.summary!), awsNow);
    assert.equal(current.incidents, 2);
    assert.equal(current.level, 2);
    assert.deepEqual(current.affected.map(c => c.name), ['UAE', 'Bahrain']);

    // Empty UTF-16BE [] live response reports healthy across 1-byte chunks.
    globalThis.fetch = async () => byteChunks(new Uint8Array([0xfe, 0xff, 0x00, 0x5b, 0x00, 0x5d]), 1);
    const emptyLive = await provider.read(provider.base, awsNow, () => false);
    assert.equal(emptyLive.summary!.status.indicator, 'none');
    assert.deepEqual(emptyLive.summary!.incidents, []);

    // UTF-8 events across tiny 7-byte chunks: status 0 is resolved, 1 is minor, 3 is major; Middle East is skipped.
    const events = JSON.stringify([
      { date: '1795000000', region_name: 'N. Virginia', status: '1', service: 'ec2-us-east-1', service_name: 'Amazon EC2', summary: 'Increased latency', event_log: '[{"status":1}]' },
      { date: '1795000600', region_name: 'Oregon', status: '0', service: 'lambda-us-west-2', service_name: 'AWS Lambda', summary: 'Resolved' },
      { date: '1795001200', region_name: 'UAE', status: '3', service: 'multipleservices-me-central-1', service_name: 'Multiple services', summary: 'Region Availability' },
      { date: '1795001800', region_name: 'Oregon', status: '3', service: 'multipleservices-us-west-2', service_name: 'Multiple services', summary: 'Region impairment' },
    ]);
    globalThis.fetch = async () => byteChunks(new TextEncoder().encode(events), 7);
    const utf8 = await provider.read(provider.base, awsNow, () => false);
    assert.equal(utf8.summary!.status.indicator, 'major');
    assert.deepEqual(utf8.summary!.incidents.map(i => [i.impact, i.components![0].name, i.started_at]),
      [['minor', 'Amazon EC2', new Date(1795000000_000).toISOString()], ['major', 'Oregon', new Date(1795001800_000).toISOString()]]);
    assert.deepEqual(applySummary(normalize(provider, utf8.summary!), awsNow).affected.map(c => c.name), ['EC2', 'Oregon']);

    // A truncated live stream retries 3 times.
    let liveAttempts = 0;
    globalThis.fetch = async () => { liveAttempts++; return byteChunks(curBytes.subarray(0, 501), 99); };
    await assert.rejects(provider.read(provider.base, awsNow, () => false), /Incomplete AWS events/);
    assert.equal(liveAttempts, 3);
  } finally { globalThis.fetch = original; }
});

test('GCP streams real incidents.json, caps active products, and revalidates with If-Modified-Since', async () => {
  const original = globalThis.fetch;
  const raw = fixture('gcp-incidents.json');
  const gcpNow = Date.parse('2026-11-04T19:00:00Z');
  const provider = providers.find(p => p.id === 'gcp')!;
  const lm = 'Tue, 24 Nov 2026 00:04:22 GMT';
  const headersSent: (string | null)[] = [];
  let cancelled = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://status.cloud.google.com/incidents.json');
    const ims = new Headers(init?.headers).get('If-Modified-Since');
    headersSent.push(ims);
    if (ims === lm) {
      return { status: 304, ok: false, body: { cancel: async () => { cancelled++; }, getReader: () => assert.fail('304 parsed') } } as unknown as Response;
    }
    return byteChunks(new TextEncoder().encode(raw), 193, { 'Last-Modified': lm });
  };
  try {
    const first = await provider.read(provider.base, gcpNow, () => false);
    assert.deepEqual(first, { summary: { status: { indicator: 'none' }, incidents: [] }, etag: lm });

    // The returned Last-Modified revalidates the next check, including after midnight UTC.
    assert.deepEqual(await provider.read(provider.base, gcpNow + 60_000, () => false, first.etag), { unchanged: true, etag: lm });
    assert.deepEqual(await provider.read(provider.base, gcpNow + 86_400_000, () => false, first.etag), { unchanged: true, etag: lm });
    assert.equal(cancelled, 2);
    assert.deepEqual(headersSent, [null, lm, lm]);

    // Replay real multi-product incident as active: product cards stay bounded and aliased.
    const parsed = JSON.parse(raw);
    parsed[0].end = null;
    parsed[1].end = null;
    parsed[1].status_impact = 'SERVICE_OUTAGE';
    globalThis.fetch = async () => chunks(JSON.stringify(parsed), 97);
    const activeRes = await provider.read(provider.base, gcpNow, () => false);
    const current = applySummary(normalize(provider, activeRes.summary!), gcpNow);
    assert.equal(current.incidents, 2);
    assert.equal(current.level, 2);
    assert.equal(activeRes.summary!.incidents[0].components!.length, 6, 'Multi-product outages stay bounded');
    assert.ok(current.affected.some(c => c.name === 'GCS'));

    // Truncated array retries 3 times.
    let tries = 0;
    globalThis.fetch = async () => { tries++; return chunks(raw.slice(0, 500), 64); };
    await assert.rejects(provider.read(provider.base, gcpNow, () => false), /Incomplete GCP incidents/);
    assert.equal(tries, 3);
  } finally { globalThis.fetch = original; }
});

test('Azure streams its real RSS feed with truncation checks', async () => {
  const original = globalThis.fetch;
  const provider = providers.find(p => p.id === 'azure')!;
  const feedRaw = fixture('azure-feed.xml');
  const azNow = Date.parse('2026-10-15T12:00:00Z');
  const paths: string[] = [];
  globalThis.fetch = async input => {
    const path = new URL(String(input)).pathname;
    paths.push(path);
    return chunks(feedRaw, 43);
  };
  try {
    const healthyRes = await provider.read(provider.base, azNow, () => false);
    assert.equal(healthyRes.summary!.status.indicator, 'none');
    assert.deepEqual(healthyRes.summary!.incidents, []);
    assert.deepEqual(paths, ['/en-us/status/feed/'], 'Only the live feed is read');

    // Active + mitigated RSS items: active items produce aliased timed cards; mitigated items are excluded.
    const activeFeed = `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Azure Status</title>
      <item><title><![CDATA[Active - Azure Data Factory &ndash; Pipeline Failures &ndash; UK South]]></title><pubDate>Thu, 15 Oct 2026 11:00:00 GMT</pubDate><description>Major outage affecting pipelines.</description></item>
      <item><title>Mitigated - Azure OpenAI Service - Latency</title><pubDate>Thu, 15 Oct 2026 09:00:00 GMT</pubDate><description>Resolved.</description></item>
    </channel></rss>`;
    for (const size of [1, 31]) {
      globalThis.fetch = async () => chunks(activeFeed, size);
      const activeRes = await provider.read(provider.base, azNow, () => false);
      const current = applySummary(normalize(provider, activeRes.summary!), azNow);
      assert.equal(current.incidents, 1);
      assert.equal(current.level, 2);
      assert.deepEqual(current.affected.map(c => c.name), ['Data Fact']);
      assert.equal(incidentCard(current.affected[0], azNow).duration, '1h');
    }

    // A truncated RSS feed triggers immediate retries (3 attempts).
    let liveTries = 0;
    globalThis.fetch = async () => { liveTries++; return chunks('<rss><channel><item><title>Cut'); };
    await assert.rejects(provider.read(provider.base, azNow, () => false), /Incomplete Azure feed/);
    assert.equal(liveTries, 3);
  } finally { globalThis.fetch = original; }
});
