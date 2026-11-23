import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {IncidentStream, SummaryStream, readIncidents} from '../src/incidents.ts';
import {providers, normalize} from '../src/providers.ts';
import {applySummary, dailyDots, utcDay, incidentCard} from '../src/status.ts';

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

test('Jira streams its full history and maps a real three-service incident to timed cards', async () => {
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
    const current = applySummary(normalize(provider, result.summary!), null, now).current;
    assert.equal(current.incidents, 1);
    assert.equal(current.level, 2);
    assert.deepEqual(current.affected.map(c => c.name), ['Content', 'Search', 'Automate']);
    assert.ok(current.affected.every(c => c.startedAt === Date.parse('2026-11-02T00:10:48.681Z')));
    const replay = applySummary(normalize(provider, {status:{indicator:'none'},incidents:[incident]}), null, now, true).current;
    assert.equal(incidentCard(replay.affected[0], now).duration, '28m');
    const history = await provider.history!(provider.base, now, () => false);
    const issues = history.days.flatMap((level, i) => level > 0 ? [[new Date((history.firstDay+i)*86400000).toISOString().slice(0,10),level]] : []);
    assert.deepEqual(issues, [['2026-10-01',2],['2026-10-21',1],['2026-11-02',2]]);
    assert.equal(history.days.length,39);
    assert.ok(history.days.every(level=>level>=0), 'The feed covers the entire visible history');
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

test('history spans UTC year boundaries, preserves severity, and leaves unavailable days blank', async () => {
  const original = globalThis.fetch;
  const time = Date.parse('2026-01-02T12:00:00Z');
  globalThis.fetch = async () => chunks(JSON.stringify({incidents:[
    {id:'one',name:'API',impact:'major',status:'resolved',created_at:'2025-12-31T23:00:00Z',resolved_at:'2026-01-01T01:00:00Z'},
  ]}), 1);
  try {
    const result = await readIncidents('https://example.test',time,()=>false);
    assert.deepEqual(dailyDots(result.history,time).slice(-3),[2,2,0]);
    assert.equal(result.history.days[0],-1);
    assert.deepEqual(result.incidents,[]);
    globalThis.fetch = async()=>chunks('{"incidents":[]}');
    assert.ok((await readIncidents('x',time,()=>false)).history.days.every(v=>v===-1));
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
    const current=applySummary(normalize(provider,result.summary!),null,now).current;
    assert.equal(current.incidents,2);assert.equal(current.level,1);
    assert.equal(current.affected[0].name,'Uploads');
    assert.equal(current.affected[0].startedAt,Date.parse(data.incidents[0].created_at));
    assert.equal(current.affected[0].endedAt,undefined);
    assert.equal(calls.length,3);
    assert.ok(result.history!.days[utcDay(Date.parse('2026-11-03'))-result.history!.firstDay] > 0);
  } finally {globalThis.fetch=original;}
});

test('Anthropic maps real components to compact cards; missing components use its own name', () => {
  const data=JSON.parse(fixture('anthropic-incidents.json'));
  const provider=providers[2];
  const raw=data.incidents.find((i:any)=>i.components.some((c:any)=>c.name.includes('Claude API')));
  assert.ok(raw);
  const summary=normalize(provider,{status:{indicator:'none'},incidents:[raw]});
  const current=applySummary(summary,null,now,true).current;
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

test('history skips large component metadata while live checks keep the record limit', async () => {
  const original = globalThis.fetch;
  const raw = JSON.stringify({incidents:[{
    id:'metadata',name:'API issue',impact:'major',status:'resolved',
    started_at:'2026-11-03T23:30:00Z',resolved_at:'2026-11-04T00:10:00Z',
    components:[{name:'API',description:'Discarded metadata '.repeat(2000)}],
  }]});
  globalThis.fetch = async () => chunks(raw, 2048);
  try {
    const result = await readIncidents('https://test', now, () => false, false);
    assert.deepEqual(result.history.days.slice(-2), [2,2]);
    assert.deepEqual(result.incidents, []);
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

test('OpenAI stops after complete entries for every active incident, before unrelated history', async () => {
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
        assert.ok(reads < parts.length, 'Unrelated history must not be downloaded');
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

test('OpenAI retries each failed download independently and discards partial component names', async () => {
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
    const result=await providers[1].read(providers[1].base,now,()=>false);
    assert.deepEqual(result.summary!.incidents.map(i=>i.components),[[{name:'File uploads'}],[{name:'Codex'}]]);
    assert.deepEqual(calls,['/api/v2/status.json','/api/v2/incidents.json','/api/v2/incidents.json','/history.atom','/history.atom']);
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

test('OpenAI does not immediately retry a complete Atom feed missing an active entry', async () => {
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
    assert.equal(atomCalls, 1, 'A complete </feed> without the entry must not trigger immediate retries');
  } finally { globalThis.fetch = original; }
});
