import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const code=execFileSync('tar',['-xOf','dist/app.douglas.uptime.tgz','app.douglas.uptime/scripts/main.js'],{encoding:'utf8'});
const tickers: (()=>void)[]=[];
const settle=async()=>{for(let i=0;i<40;i++){for(const tick of tickers)tick();await new Promise(r=>setImmediate(r));}};

function app(remote:(url:string,options?:RequestInit)=>Promise<Response>, saved = new Map<string,string>(), display: string | Promise<Response> = "name", settings: Record<string,unknown> = {}) {
  let now=Date.parse('2026-11-04T20:00:00Z');
  let listener=(_event:object)=>{};
  let timerId=0;
  let detached=false;
  let activeDraws=0;
  const timers=new Map<number,{callback:()=>void;ms:number;interval?:boolean}>();
  tickers.push(()=>{for(const [id,timer] of timers)if(timer.ms===1){timers.delete(id);timer.callback();}});
  const elements=new Map<string,any>();
  const updates:string[][]=[];
  const storage=new Map(saved);
  const reads:string[]=[];
  const errors:unknown[]=[];
  class Clock extends Date {static now(){return now;}}
  runInNewContext(code,{
    Date:Clock,console:{error:(e:unknown)=>errors.push(e)},
    localStorage:{getItem:(k:string)=>{reads.push(k);return storage.get(k)??null;},setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},
    listen:(_type:string,cb:typeof listener)=>{listener=cb;return()=>{detached=true;};},
    setTimeout:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    setInterval:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms,interval:true});return timerId;},
    clearTimeout:(id:number)=>timers.delete(id),clearInterval:(id:number)=>timers.delete(id),
    fetch:async(url:string,options?:RequestInit)=>{
      if(url.includes('/apps/settings?'))return typeof display === 'string' ? reply({version:1,values:{provider_display:display,...settings}}) : display;
      if(!url.startsWith('http://localhost'))return remote(url,options);
      assert.equal(++activeDraws,1,'Display requests must never overlap');
      const body=JSON.parse(options!.body as string);assert.ok(Buffer.byteLength(options!.body as string)<4096);
      updates.push(body.elements.map((e:any)=>e.id));
      for(const e of body.elements) {if(elements.has(e.id))assert.equal(e.type,elements.get(e.id).type);elements.set(e.id,e);}
      await new Promise(r=>setImmediate(r));activeDraws--;
      return new Response('{}');
    },
  });
  return {
    elements,storage,errors,timers,updates,reads,
    text:()=>[...elements.values()].filter(e=>e.type==='text').map(e=>e.text),
    input:async(key:string,delta?:number,action='short')=>{if(key==='back')elements.clear();listener({key,action,delta});await settle();},
    fire:async(ms:number,poll=false)=>{const entry=[...timers].find(([,t])=>t.ms===ms&&(!poll||!t.interval));assert.ok(entry,`Missing ${ms} timer`);timers.delete(entry[0]);now+=ms;entry[1].callback();await settle();},
    detached:()=>detached,
  };
}
const reply=(data:unknown)=>new Response(JSON.stringify(data));
const DEBUG={debug:true};
const healthy=(url:string)=>url.endsWith('.txt')?new Response('',{headers:{'content-length':'0'}}):url.endsWith('/public/currentevents')||url.endsWith('/public/events')||url.includes('cloud.google.com')?reply([]):url.endsWith('/status/feed/')?new Response('<rss><channel></channel></rss>'):url.endsWith('/statushistoryapi/')?new Response('<input type="hidden" class="wa-historyResult-count" value="0" />'):reply(url.endsWith('summary.json')?{status:{indicator:'none'},incidents:[]}:url.endsWith('status.json')?{status:{indicator:'none'}}:{incidents:[]});

test('startup remains interactive, checks current status first, and isolates provider failures', async()=>{
  const releases:((r:Response)=>void)[]=[];
  const calls:string[]=[];
  let waiting=0;
  let initial=true;
  const runtime=app(async url=>{
    calls.push(url);
    if(url.endsWith('summary.json')||url.endsWith('status.json')) {
      if(initial) {
        assert.equal(++waiting,1,'Remote status calls must be sequential');
        const response=await new Promise<Response>(resolve=>releases.push(resolve));waiting--;return response;
      }
      return healthy(url);
    }
    return healthy(url);
  });
  await settle();
  assert.ok(runtime.text().includes('CHECKING...'));
  assert.equal(releases.length,1);
  await runtime.input('start');assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim');
  await runtime.input('back');assert.equal(runtime.elements.size,18);
  releases[0](reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.equal(releases.length,2);assert.ok(!runtime.text().includes('ALL UP'));
  assert.ok(!calls.some(u=>u==='https://www.githubstatus.com/api/v2/incidents.json'));
  releases[1](reply({status:{indicator:'none'}}));await settle();
  assert.equal(releases.length,3);assert.ok(!runtime.text().includes('ALL UP'));
  releases[2](new Response('Unavailable',{status:503}));await settle();
  releases[3](reply({status:{indicator:'none'},incidents:[]}));await settle();
  initial=false;
  assert.ok(runtime.text().includes('CHECKING...'),'A provider that never loaded keeps checking instead of showing Offline');
  assert.equal(runtime.errors.length,1);
  assert.ok(runtime.storage.has('history-v1'));
  assert.ok(runtime.storage.has('openai-history-v1'));
  assert.equal(runtime.storage.has('anthropic-history-v1'),false);
  const anthropicCalls=calls.filter(u=>u.includes('claude.com')).length;
  const githubCalls=calls.filter(u=>u.includes('githubstatus')).length;
  await runtime.fire(30000);
  assert.ok(calls.filter(u=>u.includes('claude.com')).length>anthropicCalls,'Only the failed provider should retry after 30 seconds');
  assert.equal(calls.filter(u=>u.includes('githubstatus')).length,githubCalls);
  assert.ok(runtime.text().includes('ALL UP'));
  await runtime.input('back');await runtime.fire(0);
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
});

test('summary rotates affected providers and detail wheel switches providers or incident cards', async()=>{
  const incident=(id:string,components:{name:string}[])=>({id,name:'Issue',impact:'major',status:'investigating',created_at:'2026-11-04T19:00:00Z',components});
  const runtime=app(async url=>{
    if(url.includes('githubstatus')&&url.endsWith('summary.json'))return reply({status:{indicator:'none'},incidents:[incident('g',[{name:'Actions'},{name:'Webhooks'}])]});
    if(url.endsWith('status.json'))return reply({status:{indicator:'none'}});
    if(url.includes('openai')&&url.endsWith('incidents.json'))return reply({incidents:[incident('o',[])]});
    if(url.endsWith('history.atom'))return new Response('<feed><entry><id>https://status.openai.com/incidents/o</id><summary><![CDATA[<li>File uploads (Degraded performance)</li>]]></summary></entry></feed>');
    return healthy(url);
  });
  await settle();assert.ok(runtime.text().includes('GitHub'));
  await runtime.fire(4000);assert.ok(runtime.text().includes('OpenAI'));
  await runtime.fire(4000);assert.ok(runtime.text().includes('GitHub'));
  await runtime.input('start');assert.equal(runtime.elements.get('front-text-1').text,'Actions');
  await runtime.input('ok');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-text-1').text,'Webhooks');
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  await runtime.input('back');assert.equal(runtime.elements.size,18);
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  assert.equal(runtime.elements.get('front-text-1').text,'Uploads');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim');
  assert.equal(runtime.elements.get('front-text-1').text,'ALL UP');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/futbol-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/jira-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/aws-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/azure-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/gcp-1.anim');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  assert.equal(runtime.elements.get('front-text-1').text,'Actions');
  assert.equal(runtime.storage.size,8);assert.deepEqual(runtime.errors,[]);
});

test('quit during startup cancels the pending response and never starts the next provider', async()=>{
  let release:(r:Response)=>void=()=>{};
  let calls=0;
  let cancelled=false;
  const runtime=app(async()=>{calls++;return new Promise<Response>(resolve=>{release=resolve;});});
  await settle();await runtime.input('back');await runtime.fire(0);
  release(new Response(new ReadableStream({cancel(){cancelled=true;}})));await settle();
  assert.equal(calls,1);assert.equal(cancelled,true);assert.equal(runtime.timers.size,0);
  assert.ok(runtime.detached());assert.deepEqual(runtime.errors,[]);
});

const cacheTime=Date.parse('2026-11-04T20:00:00Z');
const ALL_IDS=['github','openai','anthropic','futbol','jira','aws','azure','gcp'];
function cached(age:number, historyAge:number) {
  return new Map(['','openai-','anthropic-','futbol-','jira-','aws-','azure-','gcp-'].map(prefix=>[prefix+'history-v1',JSON.stringify({
    firstDay:Math.floor(cacheTime/86400000)-38,days:Array(39).fill(0),
    current:{level:0,incidents:0,affected:[],checkedAt:cacheTime-age},historyAt:cacheTime-historyAge,
    ...(prefix==='aws-'?{cfg:'no-me'}:{}),
  })]));
}

test('warm startup uses fresh snapshots without network; wheel reads cached history',async()=>{
  const runtime=app(async()=>{throw new Error('Unexpected request');},cached(60000,60000));
  await settle();assert.ok(runtime.text().includes('ALL UP'));
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  assert.ok(runtime.elements.get('front-xpmbitmap-0').data.includes('a'.repeat(39)));
  assert.deepEqual(runtime.errors,[]);
  assert.equal(runtime.storage.size,8);
});

test('expired snapshots show stale immediately; live refresh preserves the persisted history age',async()=>{
  const calls:string[]=[];let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls.push(url);
    if(calls.length===1)return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },cached(20*60000,30*60000));
  await settle();assert.ok(runtime.text().includes('ALL UP'));assert.ok(staleDot(runtime),'Old snapshots keep their status and show the amber dot');
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  release(reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.ok(!calls.includes('https://www.githubstatus.com/api/v2/incidents.json'));
  await runtime.input('start');assert.ok(!staleDot(runtime),'Fresh checks clear the dot');
  assert.ok(!calls.includes('https://status.claude.com/api/v2/incidents.json'));
  const saved=JSON.parse(runtime.storage.get('history-v1')!);
  assert.equal(saved.current.checkedAt,cacheTime);
  assert.equal(saved.historyAt,cacheTime-30*60000);
  assert.deepEqual(runtime.errors,[]);
});

test('history failure backs off and does not block cached navigation or overwrite good history',async()=>{
  const storage=cached(60000,2*3600000);
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);throw new Error('History unavailable');},storage);
  await settle();assert.ok(runtime.text().includes('ALL UP'));
  assert.equal(calls.length,5); // GitHub, Anthropic, Jira, AWS, Azure have independent history jobs.
  assert.deepEqual([...runtime.storage],[...storage]);
  await runtime.input('start');await runtime.input('encoder',1);await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim');
  assert.equal(calls.length,5,'Navigation must not trigger history retries');
});

test('saved display choice controls the front panel without resetting native scrolling on idle redraws',async()=>{
  const schema=JSON.parse(execFileSync('tar',['-xOf','dist/app.douglas.uptime.tgz','app.douglas.uptime/appmeta/settings.json'],{encoding:'utf8'}));
  assert.equal(schema.fields.provider_display.default,'logo');
  for(const mode of ['logo','name']) {
    const runtime=app(async()=>{throw new Error('Unexpected remote request');},cached(60000,60000),mode);
    await settle();await runtime.input('start');await runtime.input('encoder',1);
    assert.equal(runtime.elements.get('back-animation-0').path,'animations/openai-2.anim');
    if(mode==='logo') {
      assert.equal(runtime.elements.get('front-image-0').path,'images/openai.png');
      assert.equal(runtime.elements.get('front-image-1').path,'images/check-20B86A-1.png');
      assert.equal(runtime.elements.get('front-text-0').text,'');
    } else {
      const name=runtime.elements.get('front-animation-0');
      assert.equal(name.path,'animations/openai-1.anim');assert.equal(name.loop,false,'OpenAI now fits without scrolling');
      await runtime.input('encoder',1);
      assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim');
      assert.equal(runtime.elements.get('front-animation-0').loop,true,'Longer names still bounce');
    }
    const before=runtime.updates.length;
    assert.ok(![...runtime.timers.values()].some(t=>t.ms===60000),'Healthy idle view must not schedule a 60s timer');
    await runtime.fire(14*60000);
    assert.ok(runtime.updates.length>=before);
    assert.deepEqual(runtime.errors,[]);
  }
});

test('settings load before monitoring; a failed settings read uses enabled defaults',async()=>{
  let release:(response:Response)=>void=()=>{};
  const settings=new Promise<Response>(resolve=>release=resolve);
  const runtime=app(async()=>{throw new Error('Unexpected remote request');},cached(60000,60000),settings);
  await settle();assert.ok(runtime.text().includes('CHECKING...'));
  await runtime.input('start');await runtime.input('encoder',1);
  await runtime.input('ok');assert.ok(runtime.text().includes('CHECKING...'));
  release(new Response('Unavailable',{status:503}));await settle();
  assert.ok(runtime.text().includes('ALL UP'));
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-image-0').path,'images/openai.png');
  assert.equal(runtime.errors.length,1);
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
});

test('refresh settings expose only independent jobs and provider overrides default to inheritance',()=>{
  const schema=JSON.parse(execFileSync('tar',['-xOf','dist/app.douglas.uptime.tgz','app.douglas.uptime/appmeta/settings.json'],{encoding:'utf8'}));
  const global=schema.fields.refresh.fields;
  assert.equal(global.live.default,'5');assert.equal(global.history.default,'60');
  assert.equal(global.live.label,'Live');assert.equal(global.history.label,'History');
  assert.equal(schema.fields.debug.type,'boolean');assert.equal(schema.fields.debug.default,false);
  assert.equal(schema.fields.debug.label,'Debug mode');
  const providers=schema.fields.providers.fields;
  for(const id of ['openai','futbol','gcp']) assert.deepEqual(Object.keys(providers[id].fields),['enabled','live']);
  for(const id of ['github','anthropic','jira','azure']) assert.deepEqual(Object.keys(providers[id].fields),['enabled','live','history']);
  assert.deepEqual(Object.keys(providers.aws.fields),['enabled','live','history','ignore_middle_east']);
  assert.equal(providers.aws.fields.ignore_middle_east.type,'boolean');
  assert.equal(providers.aws.fields.ignore_middle_east.default,true);
  assert.equal(providers.aws.fields.ignore_middle_east.label,'Ignore Middle East');
  for(const provider of Object.values(providers) as any[]) {
    assert.equal(provider.fields.enabled.type,'boolean');assert.equal(provider.fields.enabled.default,true);
    assert.equal(provider.fields.enabled.label,'Enabled');
    assert.equal(provider.fields.live.label,'Live');
    if(provider.fields.history) assert.equal(provider.fields.history.label,'History');
    for(const [key,field] of Object.entries(provider.fields) as [string,any][]) if(key!=='enabled'&&key!=='ignore_middle_east') assert.equal(field.default,'inherit');
  }
});

test('live overrides change request times and inherited providers follow the global setting',async()=>{
  const calls:string[]=[];
  const remote=async(url:string)=>{calls.push(url);return healthy(url);};
  const settings={refresh:{live:'5',history:'60'},providers:{github:{live:'1',history:'inherit'},openai:{live:'2'},anthropic:{live:'inherit',history:'inherit'}}};
  const runtime=app(remote,cached(0,0),'logo',settings);
  await settle();assert.deepEqual(calls,[]);
  await runtime.fire(60000,true);
  assert.equal(calls.length,1);assert.ok(calls.every(url=>url.includes('githubstatus')));
  await runtime.fire(60000,true);
  assert.ok(calls.includes('https://status.openai.com/api/v2/incidents.json'));
  assert.ok(!calls.some(url=>url.includes('claude.com')));
  // A new global value takes effect on reopening; explicit overrides stay intact.
  calls.length=0;
  const reopened=app(remote,cached(60000,0),'logo',{...settings,refresh:{live:'1',history:'60'}});
  await settle();
  assert.ok(calls.some(url=>url.includes('githubstatus')));
  assert.ok(calls.some(url=>url.includes('claude.com')));
  assert.ok(!calls.some(url=>url.includes('openai.com')));
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(reopened.errors,[]);
});

test('history intervals are independent, and slow live checks remain fresh until their expiry',async()=>{
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return healthy(url);},cached(0,0),'name',{
    refresh:{live:'60',history:'60'},providers:{github:{history:'15'},anthropic:{history:'inherit'}},
  });
  await settle();
  for(let i=0;i<3;i++) {
    await runtime.fire(15*60000);
    assert.ok(runtime.text().includes('ALL UP'),'A deliberate hourly check must not become stale after 15 minutes');
  }
  assert.equal(calls.length,3);assert.ok(calls.every(url=>url==='https://www.githubstatus.com/api/v2/incidents.json'));
  await runtime.fire(15*60000);
  assert.equal(calls.filter(url=>url==='https://status.claude.com/api/v2/incidents.json').length,1);
  assert.equal(calls.filter(url=>url==='https://status.openai.com/api/v2/incidents.json').length,1,'OpenAI refreshes history only with its live job');
  assert.equal(JSON.parse(runtime.storage.get('history-v1')!).historyAt,cacheTime+60*60000);
  assert.deepEqual(runtime.errors,[]);
});

function openAIDue() {
  const saved=cached(60000,60000);
  const data=JSON.parse(saved.get('openai-history-v1')!);
  data.current.checkedAt=cacheTime-6*60000;
  saved.set('openai-history-v1',JSON.stringify(data));
  return saved;
}

function githubDue() {
  const saved=cached(60000,60000);
  const data=JSON.parse(saved.get('history-v1')!);
  data.current.checkedAt=cacheTime-6*60000;
  saved.set('history-v1',JSON.stringify(data));
  return saved;
}

test('an incomplete OpenAI live response is not retried immediately, preserves the cache, and leaves navigation available',async()=>{
  const saved=openAIDue();const calls:string[]=[];
  let incidents=0;
  const runtime=app(async url=>{
    calls.push(url);
    if(url.endsWith('status.json'))return reply({status:{indicator:'none'}});
    incidents++;
    if(incidents===1)return new Response('{"incidents":[{"id":"partial","name":"Issue","status":"investigating","impact":"major","created_at":"2026-11-04T19:00:00Z"}');
    return reply({incidents:[]});
  },saved);
  await settle();
  assert.equal(incidents,1,'A cut-off response must not start another attempt');
  assert.deepEqual(calls.map(url=>new URL(url).pathname),['/api/v2/status.json','/api/v2/incidents.json']);
  assert.deepEqual([...runtime.storage],[...saved],'Partial data must not be saved');
  assert.equal(runtime.errors.length,1);
  assert.ok(runtime.text().includes('ALL UP'),'A failed check keeps the last status');
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  await runtime.fire(30000,true);assert.equal(incidents,2);
  const current=JSON.parse(runtime.storage.get('openai-history-v1')!).current;
  assert.equal(current.checkedAt,cacheTime+30000);assert.equal(current.incidents,0,'The partial records must never be published');
  assert.equal(runtime.errors.length,1);
});

test('incomplete OpenAI live responses enter normal backoff, one failed check each',async()=>{
  const saved=openAIDue();let incidents=0;
  const runtime=app(async url=>{
    if(url.endsWith('status.json'))return reply({status:{indicator:'none'}});
    incidents++;return new Response('{"incidents":[');
  },saved);
  await settle();assert.equal(incidents,1);assert.ok(runtime.text().includes('ALL UP'),'A failed check keeps the last status');
  assert.equal(runtime.errors.length,1);assert.deepEqual([...runtime.storage],[...saved]);
  await runtime.fire(30000,true);assert.equal(incidents,2);
  assert.equal(runtime.errors.length,2);
  assert.ok([...runtime.timers.values()].some(t=>t.ms===60000&&!t.interval),'The next failed check doubles the normal delay');
});

test('an incomplete OpenAI component feed fails the check without publishing incident cards',async()=>{
  let feeds=0;let incidents=0;let statuses=0;
  const saved=openAIDue();
  const runtime=app(async url=>{
    if(url.endsWith('status.json')){statuses++;return reply({status:{indicator:'none'}});}
    if(url.endsWith('incidents.json')) {
      incidents++;return reply({incidents:[{id:'o',name:'Issue',status:'investigating',impact:'minor',created_at:'2026-11-04T19:00:00Z'}]});
    }
    const feed='<feed><entry><id>https://status.openai.com/incidents/o</id><summary><![CDATA[<li>File uploads (Degraded performance)</li>]]></summary></entry>';
    return new Response(++feeds===1 ? feed.slice(0,-8) : feed+'</feed>');
  },saved);
  await settle();assert.equal(feeds,1);assert.equal(incidents,1);assert.equal(statuses,1);
  assert.deepEqual([...runtime.storage],[...saved]);assert.equal(runtime.errors.length,1);
  await runtime.fire(30000,true);assert.equal(feeds,2);assert.equal(incidents,2);assert.equal(statuses,2);
  const current=JSON.parse(runtime.storage.get('openai-history-v1')!).current;
  assert.equal(current.incidents,1);assert.deepEqual(current.affected,[{name:'Uploads',startedAt:Date.parse('2026-11-04T19:00:00Z')}]);
  assert.equal(runtime.errors.length,1);
});

test('HTTP, timeout, memory-limit, and malformed-data errors do not get an immediate retry',async()=>{
  const failures=[
    ()=>new Response('Unavailable',{status:503}),
    ()=>{throw new Error('DNS timeout');},
    ()=>new Response('{"incidents":[{"name":"'+'x'.repeat(9000)),
    ()=>new Response('{"incidents":[{"id":}]}'),
  ];
  for(const failure of failures) {
    let incidents=0;
    const runtime=app(async url=>{
      if(url.endsWith('status.json'))return reply({status:{indicator:'none'}});
      incidents++;return failure();
    },openAIDue());
    await settle();assert.equal(incidents,1);assert.equal(runtime.errors.length,1);
    assert.ok([...runtime.timers.values()].some(t=>t.ms===30000));
  }
});

test('incomplete history retries once without changing live status or replacing the saved chart',async()=>{
  const saved=cached(60000,60000);
  const github=JSON.parse(saved.get('history-v1')!);github.historyAt=cacheTime-2*3600000;
  saved.set('history-v1',JSON.stringify(github));let requests=0;
  const runtime=app(async url=>{
    assert.equal(url,'https://www.githubstatus.com/api/v2/incidents.json');
    requests++;return new Response('{"incidents":[');
  },saved);
  await settle();assert.equal(requests,2);assert.equal(runtime.errors.length,1);
  assert.ok(runtime.text().includes('ALL UP'));assert.deepEqual([...runtime.storage],[...saved]);
  assert.ok(![...runtime.timers.values()].some(t=>t.ms===30000),'History retains its own schedule');
});

test('quitting during the immediate retry prevents further requests and leaves the cache intact',async()=>{
  const saved=githubDue();let requests=0;let incidents=0;
  let release:(response:Response)=>void=()=>{};let cancelled=false;
  const runtime=app(async url=>{
    requests++;
    if(++incidents===1)return new Response('{"status":{"indicator":"none"},"incidents":[');
    return new Promise<Response>(resolve=>release=resolve);
  },saved);
  await settle();assert.equal(incidents,2);
  await runtime.input('back');await runtime.fire(0);
  release(new Response(new ReadableStream({cancel(){cancelled=true;}})));await settle();
  assert.equal(requests,2);assert.ok(cancelled);assert.ok(runtime.detached());
  assert.equal(runtime.timers.size,0);assert.deepEqual([...runtime.storage],[...saved]);assert.deepEqual(runtime.errors,[]);
});

test('disabled providers are excluded from cache loading, polling, summary, and wheel navigation',async()=>{
  const saved=cached(60000,60000);
  const disabled=JSON.parse(saved.get('openai-history-v1')!);
  disabled.current.level=2;disabled.current.incidents=1;
  saved.set('openai-history-v1',JSON.stringify(disabled));
  const calls:string[]=[];
  const runtime=app(async url=>{
    calls.push(url);return healthy(url);
  },saved,'name',{providers:{openai:{enabled:false}}});
  await settle();assert.ok(runtime.text().includes('ALL UP'));assert.ok(runtime.text().includes('7 enabled'));
  assert.ok(!runtime.reads.includes('openai-history-v1'));
  await runtime.input('start');
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/futbol-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/jira-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/aws-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/azure-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/gcp-1.anim');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  await runtime.input('back');await runtime.input('ok');
  assert.equal(calls.length,7);assert.ok(calls.every(url=>!url.includes('openai.com')));
  assert.equal(runtime.storage.get('openai-history-v1'),saved.get('openai-history-v1'));
  assert.deepEqual(runtime.errors,[]);
});

test('all providers disabled makes a stable OFF screen with no fetches or timers',async()=>{
  const saved=cached(60000,60000);let requests=0;
  let release:(response:Response)=>void=()=>{};
  const settings=new Promise<Response>(resolve=>release=resolve);
  const runtime=app(async()=>{requests++;throw new Error('Disabled provider fetched');},saved,settings);
  await settle();await runtime.input('ok');await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(requests,0,'Input must not bypass settings loading');
  release(reply({version:1,values:{providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:false}]))}}));
  await settle();
  assert.ok(runtime.text().includes('OFF'));assert.ok(runtime.text().includes('Enable in Setup'));
  assert.ok(!runtime.text().includes('ALL UP'));assert.equal(runtime.elements.size,18);
  assert.equal(runtime.timers.size,0);
  assert.ok(!runtime.reads.some(key=>key.endsWith('history-v1')));
  for(const key of ['start','encoder','ok'])await runtime.input(key,1);
  assert.ok(runtime.text().includes('OFF'));assert.equal(requests,0);
  assert.deepEqual([...runtime.storage],[...saved]);assert.deepEqual(runtime.errors,[]);
  await runtime.input('back');await runtime.fire(0);assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
});

test('one enabled provider wraps to itself and can be re-enabled with its saved history',async()=>{
  const saved=cached(60000,60000);
  const onlyOpenAI={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='openai'}]))};
  const runtime=app(async()=>{throw new Error('Fresh cache should not fetch');},saved,'name',onlyOpenAI);
  await settle();assert.ok(runtime.text().includes('1 enabled'));
  assert.deepEqual(runtime.reads.filter(key=>key.endsWith('history-v1')),['openai-history-v1']);
  await runtime.input('start');await runtime.input('encoder',1);await runtime.input('encoder',-1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/openai-1.anim');
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  const restarted=app(async()=>{throw new Error('Fresh cache should not fetch');},runtime.storage,'name');
  await settle();assert.ok(restarted.text().includes('8 enabled'));
  await restarted.input('start');assert.equal(restarted.elements.get('front-animation-0').path,'animations/github-1.anim');
  assert.ok(restarted.elements.get('front-xpmbitmap-0').data.includes('a'.repeat(39)));
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(restarted.errors,[]);
});

test('quitting while settings load prevents later cache loads and remote requests',async()=>{
  let release:(response:Response)=>void=()=>{};
  const runtime=app(async()=>{throw new Error('Request after quit');},cached(60000,60000),new Promise<Response>(resolve=>release=resolve));
  await settle();await runtime.input('back');await runtime.fire(0);
  release(reply({version:1,values:{}}));await settle();
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
  assert.equal(runtime.reads.length,0);assert.deepEqual(runtime.errors,[]);
});

test('football is enabled by default, retries a short body once, and keeps its count out of timed cards',async()=>{
  const saved=cached(60000,60000);saved.delete('futbol-history-v1');
  let requests=0;
  const runtime=app(async url=>{
    assert.equal(url,'https://hayahora.futbol/estado/blocked-any.txt');
    return new Response(++requests===1?'1.2.3.4\n':'1.2.3.4\n5.6.7.8\n',{headers:{'content-length':'16'}});
  },saved,'logo');
  await settle();assert.equal(requests,2);
  assert.ok(runtime.text().includes('Futbol'));assert.ok(runtime.text().includes('2 IPs'));
  const snapshot=JSON.parse(runtime.storage.get('futbol-history-v1')!);
  assert.equal(snapshot.current.incidents,2);assert.deepEqual(snapshot.current.affected,[]);
  assert.equal(snapshot.days,'.'.repeat(38)+'2');
  await runtime.input('start');await runtime.input('ok');
  assert.equal(runtime.elements.get('front-image-0').path,'images/futbol.png');
  assert.equal(runtime.elements.get('front-text-0').text,'!');
  assert.equal(runtime.elements.get('front-text-0').color,'#FF4040FF');
  assert.equal(runtime.elements.get('front-text-1').text,'2 IPs');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-image-0').path,'images/jira.png','OK must not enter card browsing without incident times');
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  const disabled=app(async()=>{throw new Error('Disabled provider fetched');},runtime.storage,'logo',{providers:{futbol:{enabled:false}}});
  await settle();assert.ok(disabled.text().includes('ALL UP'));assert.ok(disabled.text().includes('7 enabled'));
  assert.ok(!disabled.reads.includes('futbol-history-v1'));
  assert.equal(disabled.storage.get('futbol-history-v1'),runtime.storage.get('futbol-history-v1'));
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(disabled.errors,[]);
});

test('saved status stays visible through incomplete-response retries and failed checks',async()=>{
  const saved=githubDue();let incidents=0;
  let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(++incidents<3)return new Response('{"status":{"indicator":"none"},"incidents":[');
    return new Promise<Response>(resolve=>release=resolve);
  },saved,'name',{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();assert.equal(incidents,3,'Two immediate retries are allowed');
  assert.ok(runtime.text().includes('ALL UP'));assert.ok(!runtime.text().includes('OFFLINE'));
  assert.deepEqual([...runtime.storage],[...saved]);
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/github-1.anim');
  release(reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.equal(JSON.parse(runtime.storage.get('history-v1')!).current.checkedAt,cacheTime);
  assert.deepEqual(runtime.errors,[]);
  // A later check gets the full allowance again after this successful response.
  await runtime.input('back');await runtime.input('ok');
  release(new Response('{"status":{"indicator":"none"},"incidents":['));await settle();
  release(new Response('{"status":{"indicator":"none"},"incidents":['));await settle();
  release(new Response('{"status":{"indicator":"none"},"incidents":['));await settle();
  assert.equal(incidents,6);
  assert.ok(runtime.text().includes('ALL UP'));assert.equal(runtime.errors.length,1);
});

test('an ordinary error during an incomplete-response retry stops immediately',async()=>{
  let incidents=0;
  const runtime=app(async url=>{
    return ++incidents===1?new Response('{"status":{"indicator":"none"},"incidents":['):new Response('Unavailable',{status:503});
  },githubDue());
  await settle();assert.equal(incidents,2);assert.ok(runtime.text().includes('ALL UP'));
  assert.equal(runtime.errors.length,1);assert.ok(String(runtime.errors[0]).includes('HTTP 503'));
  assert.ok([...runtime.timers.values()].some(t=>t.ms===30000));
});

test('holding OK on a provider page refreshes only that provider, including its independent history',async()=>{
  for(const [index,host,requests] of [[0,'githubstatus.com',2],[1,'openai.com',2],[2,'claude.com',2],[3,'hayahora.futbol',1],[4,'jira-software.status.atlassian.com',2],[5,'health.aws.amazon.com',2],[6,'azure.status.microsoft',2],[7,'status.cloud.google.com',1]] as const) {
    const saved=cached(60000,60000);const calls:string[]=[];
    const runtime=app(async url=>{calls.push(url);return healthy(url);},saved);
    await settle();assert.equal(calls.length,0);
    await runtime.input('start');
    for(let i=0;i<index;i++)await runtime.input('encoder',1);
    await runtime.input('ok',undefined,'long');
    assert.equal(calls.length,requests);assert.ok(calls.every(url=>new URL(url).hostname.includes(host)));
    const keys=['history-v1','openai-history-v1','anthropic-history-v1','futbol-history-v1','jira-history-v1','aws-history-v1','azure-history-v1','gcp-history-v1'];
    for(const key of keys) {
      if(key===keys[index]) {
        const updated=JSON.parse(runtime.storage.get(key)!);
        assert.equal(updated.current.checkedAt,cacheTime);
        if(index===0||index===2||index===4||index===5||index===6)assert.equal(updated.historyAt,cacheTime);
      } else assert.equal(runtime.storage.get(key),saved.get(key),'Other providers must keep their schedule and data');
    }
    assert.deepEqual(runtime.errors,[]);
  }
});

test('provider refresh coalesces repeated holds and waits for the current request before switching providers',async()=>{
  const calls:string[]=[];let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls.push(url);
    if(url.includes('githubstatus')&&url.endsWith('incidents.json'))return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },cached(60000,60000),'name',DEBUG);
  await settle();await runtime.input('start');await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,2);
  for(let i=0;i<5;i++)await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,2,'Repeated holds must reuse the running history request');
  assert.ok(refreshLight(runtime));
  await runtime.input('encoder',1);await runtime.input('ok',undefined,'long');await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,2,'Another provider must wait for the shared worker');
  assert.ok(refreshLight(runtime),'The selected provider is queued');
  await runtime.input('encoder',1);assert.ok(!refreshLight(runtime),'Other providers must not show the indicator');
  await runtime.input('encoder',-1);assert.ok(refreshLight(runtime));
  release(healthy('history'));await settle();
  assert.equal(calls.length,4);assert.ok(calls.slice(2).every(url=>url.includes('openai.com')));
  assert.ok(!refreshLight(runtime),'Completion clears the indicator');
  assert.deepEqual(runtime.errors,[]);
});

function staleDot(runtime:ReturnType<typeof app>) {
  return [...runtime.elements.values()].some(e=>e.display==='front'&&e.type==='rectangle'&&e.fill_colors[0]==='#FFB000FF');
}

function refreshLight(runtime:ReturnType<typeof app>) {
  return [...runtime.elements.values()].some(e=>e.display==='front'&&e.type==='rectangle'&&e.fill_colors[0]==='#409CFFFF');
}

test('hold refresh shows a light without changing incident-card wheel focus',async()=>{
  const saved=cached(60000,60000);
  const entry=JSON.parse(saved.get('history-v1')!);
  entry.current={level:1,incidents:1,checkedAt:cacheTime-60000,affected:[{name:'Actions',startedAt:cacheTime-3600000},{name:'Webhooks',startedAt:cacheTime-3600000}]};
  saved.set('history-v1',JSON.stringify(entry));
  let calls=0;let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls++;
    if(url.endsWith('summary.json'))return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },saved,'name',DEBUG);
  await settle();await runtime.input('start');await runtime.input('ok');
  assert.equal(calls,0,'A short tap must only toggle browsing');
  const bar=runtime.elements.get('front-xpmbitmap-0').data.split('\n').slice(11).map((row:string)=>row[0]).join('');
  assert.ok(bar.includes('g'),'Browsing shows the scrollbar track');
  const chart=runtime.elements.get('front-xpmbitmap-0').data;
  await runtime.input('ok',undefined,'long');
  assert.ok(refreshLight(runtime));assert.equal(calls,1);
  assert.equal(runtime.elements.get('front-xpmbitmap-0').data,chart,'Keep saved history visible');
  await runtime.input('encoder',1);assert.equal(runtime.elements.get('front-text-1').text,'Webhooks');
  release(reply({status:{indicator:'none'},incidents:[{id:'a',name:'Issue',impact:'minor',status:'investigating',created_at:new Date(cacheTime-3600000).toISOString(),components:[{name:'Actions'},{name:'Webhooks'}]}]}));await settle();
  assert.equal(calls,2);assert.ok(!refreshLight(runtime));
  await runtime.input('encoder',-1);assert.equal(runtime.elements.get('front-text-1').text,'Actions');
  assert.deepEqual(runtime.errors,[]);
});

test('a failed provider refresh clears its light and preserves the saved snapshot',async()=>{
  const saved=cached(60000,60000);let release:(response:Response)=>void=()=>{};
  const runtime=app(async()=>new Promise<Response>(resolve=>release=resolve),saved,'name',DEBUG);
  await settle();await runtime.input('start');await runtime.input('ok',undefined,'long');
  assert.ok(refreshLight(runtime));
  release(new Response('Unavailable',{status:503}));await settle();
  assert.ok(!refreshLight(runtime));assert.deepEqual([...runtime.storage],[...saved]);
  assert.equal(runtime.errors.length,1);
});

test('OpenAI hold refresh publishes complete active entries without the feed tail',async t=>{
  const fixture=(name:string)=>readFileSync(new URL('./fixtures/'+name,import.meta.url),'utf8');
  const data=JSON.parse(fixture('openai-incidents.json'));
  // Replay two recorded incidents as active; their matching Atom entries stay unchanged.
  data.incidents=data.incidents.slice(0,2).map((item:any)=>({...item,status:'monitoring',resolved_at:null}));
  const feed=fixture('openai-history.atom');
  const first=feed.indexOf('</entry>')+8;
  const second=feed.indexOf('</entry>',first)+8;

  for(const complete of [true,false])await t.test(complete?'unrelated tail missing':'active entry cut off',async()=>{
    const saved=cached(60000,60000);
    const calls:string[]=[];
    let release:()=>void;
    const gate=new Promise<void>(resolve=>release=resolve);
    let cancelled=0;
    let reads=0;
    const runtime=app(async url=>{
      calls.push(url);
      assert.equal(new URL(url).hostname,'status.openai.com');
      if(url.endsWith('status.json'))return reply({status:{indicator:'none'}});
      if(url.endsWith('incidents.json'))return reply(data);
      assert.ok(url.endsWith('/history.atom'));
      await gate;
      const parts=[feed.slice(0,first),feed.slice(first,complete?second:second-8)];
      let index=0;
      return {ok:true,body:{getReader:()=>({
        read:async()=>{
          reads++;
          assert.equal(runtime.storage.get('openai-history-v1'),saved.get('openai-history-v1'),'Do not save while any active entry is incomplete');
          return index<parts.length
            ? {done:false,value:new TextEncoder().encode(parts[index++])}
            : {done:true}; // Firmware can report EOF without an error after losing the tail.
        },
        cancel:async()=>{cancelled++;},
      })}} as unknown as Response;
    },saved,'name',DEBUG);
    await settle();await runtime.input('start');await runtime.input('encoder',1);
    await runtime.input('ok');assert.equal(calls.length,0,'A tap must not refresh');
    await runtime.input('ok',undefined,'long');
    assert.ok(refreshLight(runtime));assert.deepEqual([...runtime.storage],[...saved]);
    release!();await settle();
    assert.ok(!refreshLight(runtime),'The light clears on success and failure');
    for(const key of ['history-v1','anthropic-history-v1','futbol-history-v1'])assert.equal(runtime.storage.get(key),saved.get(key));
    if(complete) {
      const updated=JSON.parse(runtime.storage.get('openai-history-v1')!);
      assert.equal(updated.current.checkedAt,cacheTime);
      assert.equal(updated.historyAt,cacheTime);
      assert.equal(updated.current.incidents,2);
      assert.equal(updated.current.level,1);
      assert.ok(updated.current.affected.some((service:any)=>service.name==='Uploads'));
      assert.ok(updated.current.affected.length>2,'Both incidents must supply their affected services');
      assert.equal(runtime.elements.get('front-text-1').text,'Uploads');
      assert.equal(calls.length,3);assert.equal(reads,2);assert.equal(cancelled,1);
      assert.deepEqual(runtime.errors,[]);
      await runtime.input('start');assert.ok(runtime.text().includes('OpenAI'));
      assert.ok(!runtime.text().includes('OFFLINE'));
    } else {
      assert.deepEqual([...runtime.storage],[...saved]);
      assert.equal(calls.length,3,'A cut-off feed fails the check without another attempt');
      assert.equal(cancelled,1);assert.equal(runtime.errors.length,1);
      await runtime.input('start');assert.ok(runtime.text().includes('ALL UP'),'A failed check keeps the last status');
    }
  });
});

test('summary counts confirmed providers separately from incidents and the wheel wraps without fetching',async()=>{
  const saved=cached(60000,60000);
  for(const [key,count] of [['history-v1',3],['anthropic-history-v1',1]] as const) {
    const entry=JSON.parse(saved.get(key)!);
    entry.current.level=1;entry.current.incidents=count;
    saved.set(key,JSON.stringify(entry));
  }
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return healthy(url);},saved);
  await settle();
  assert.equal(runtime.elements.get('front-text-0').text,'Minor');
  assert.equal(runtime.elements.get('front-text-1').text,'3 issues');
  assert.equal(runtime.elements.get('front-text-2').text,'1/2');
  assert.equal(runtime.elements.get('front-image-0').path,'images/github.png');
  await runtime.input('encoder',-1);
  assert.equal(runtime.elements.get('front-text-1').text,'1 issue');
  assert.equal(runtime.elements.get('front-text-2').text,'2/2');
  assert.equal(runtime.elements.get('front-image-0').path,'images/anthropic.png');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-image-0').path,'images/github.png');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-image-0').path,'images/anthropic.png');
  await runtime.input('start');
  assert.equal(runtime.elements.get('front-animation-0').path,'animations/anthropic-1.anim','Details must open the provider selected on the summary');
  assert.deepEqual(calls,[]);assert.deepEqual(runtime.errors,[]);
});

test('summary wheel counts stale and failed providers by their last issues and skips disabled ones',async()=>{
  const saved=cached(60000,60000);
  for(const key of saved.keys()) {
    const entry=JSON.parse(saved.get(key)!);
    entry.current.level=1;entry.current.incidents=1;
    if(key==='history-v1')entry.current.checkedAt=cacheTime-20*60000;
    if(key==='openai-history-v1')entry.current.checkedAt=cacheTime-6*60000;
    saved.set(key,JSON.stringify(entry));
  }
  let release:(response:Response)=>void=()=>{};
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return new Promise<Response>(resolve=>release=resolve);},saved,'name',{providers:{futbol:{enabled:false},jira:{enabled:false},aws:{enabled:false},azure:{enabled:false},gcp:{enabled:false}}});
  await settle();
  assert.equal(runtime.elements.get('front-text-2').text,'1/3');
  assert.equal(runtime.elements.get('front-image-0').path,'images/github.png');assert.ok(staleDot(runtime),'Stale issues stay listed with the amber dot');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-text-2').text,'2/3');
  assert.equal(runtime.elements.get('front-image-0').path,'images/openai.png');assert.ok(!staleDot(runtime));
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-text-2').text,'3/3');
  assert.equal(runtime.elements.get('front-image-0').path,'images/anthropic.png');
  release(new Response('Unavailable',{status:503}));await settle();
  release(new Response('Unavailable',{status:503}));await settle();
  await runtime.input('encoder',-1);
  assert.equal(runtime.elements.get('front-text-2').text,'2/3');
  assert.equal(runtime.elements.get('front-image-0').path,'images/openai.png','A failed check keeps the last confirmed issue');
  await runtime.input('encoder',1);
  assert.equal(runtime.elements.get('front-text-2').text,'3/3');
  assert.equal(runtime.elements.get('front-image-0').path,'images/anthropic.png');
  assert.equal(calls.length,2,'Wheel input must only read cached state');
});

test('a single affected provider has no counter and recovery leaves the summary wheel idle',async()=>{
  const saved=cached(60000,60000);
  const entry=JSON.parse(saved.get('history-v1')!);
  entry.current.level=1;entry.current.incidents=1;
  saved.set('history-v1',JSON.stringify(entry));
  const runtime=app(async url=>healthy(url),saved);
  await settle();assert.equal(runtime.elements.get('front-text-0').text,'Minor');
  assert.equal(runtime.elements.get('front-text-1').text,'1 issue','Keep the issue count visible');
  assert.equal(runtime.elements.get('front-text-2').text,'','One affected provider shows no page');
  assert.equal(runtime.elements.get('back-text-0').text,'UPTIME');
  await runtime.input('ok');assert.ok(runtime.text().includes('ALL UP'));
  assert.equal(runtime.elements.get('front-text-0').text,'UPTIME');
  const before=JSON.stringify([...runtime.elements]);
  await runtime.input('encoder',-1);await runtime.input('encoder',1);
  assert.equal(JSON.stringify([...runtime.elements]),before);
  assert.deepEqual(runtime.errors,[]);
});

test('history ETags survive persistence, restart, and the live step of a manual refresh',async()=>{
  const saved=cached(60000,60000);const key='jira-history-v1';const entry=JSON.parse(saved.get(key)!);
  entry.etag='W/"saved-jira"';entry.historyAt=cacheTime-2*3600000;saved.set(key,JSON.stringify(entry));
  const calls:string[]=[];let cancelled=0;
  const remote=async(url:string,options?:RequestInit)=>{
    calls.push(url);
    if(!url.endsWith('/api/v2/incidents.json')) {
      assert.equal(new Headers(options?.headers).get('If-None-Match'),null,'Live checks must still fetch fresh status and incident cards');
      return healthy(url);
    }
    assert.equal(new Headers(options?.headers).get('If-None-Match'),entry.etag);
    return {status:304,ok:false,body:{cancel:async()=>{cancelled++;},getReader:()=>assert.fail('304 was parsed')}} as unknown as Response;
  };
  const runtime=app(remote,saved);
  await settle();
  assert.equal(calls.length,1);assert.equal(cancelled,1);assert.deepEqual(runtime.errors,[]);
  const stored=JSON.parse(runtime.storage.get(key)!);
  assert.equal(stored.historyAt,cacheTime);assert.equal(stored.etag,entry.etag);
  assert.equal(stored.days,'0'.repeat(39));assert.deepEqual(stored.current,entry.current);
  const restarted=app(remote,runtime.storage,'name',DEBUG);await settle();
  assert.equal(calls.length,1,'A revalidated cache must not immediately repeat its scheduled history check');
  await restarted.input('start');
  for(let i=0;i<4;i++)await restarted.input('encoder',1);
  await restarted.input('ok',undefined,'long');
  assert.equal(calls.length,3);assert.equal(cancelled,2);
  assert.equal(JSON.parse(restarted.storage.get(key)!).etag,entry.etag);
  assert.deepEqual(restarted.errors,[]);assert.equal(refreshLight(restarted),false);
});

test('live checks use in-memory ETag 304 and coalesce live+history flash saves on Hold OK',async()=>{
  const saved=cached(60000,60000);
  const headers:(string|null)[]=[];
  let writes=0;
  const origSet=Map.prototype.set;
  const runtime=app(async(url,options)=>{
    if(url.endsWith('/summary.json')) {
      const inm=new Headers(options?.headers).get('If-None-Match');
      headers.push(inm);
      if(inm==='W/"live-1"')return {status:304,ok:false,body:{cancel:async()=>{},getReader:()=>assert.fail('304 parsed')}} as unknown as Response;
      return new Response('{"status":{"indicator":"none"},"incidents":[]}',{headers:{ETag:'W/"live-1"'}});
    }
    return healthy(url);
  },saved,'logo',{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  const origStorageSet=runtime.storage.set.bind(runtime.storage);
  runtime.storage.set=(k:string,v:string)=>{writes++;return origStorageSet(k,v);};
  await runtime.input('start');
  await runtime.input('ok',undefined,'long');
  assert.equal(writes,1,'Live + history for one provider should coalesce into one flash write');
  assert.deepEqual(headers,[null]);
  await runtime.input('ok',undefined,'long');
  assert.deepEqual(headers,[null,'W/"live-1"']);
  assert.equal(writes,2);
  assert.deepEqual(runtime.errors,[]);
  void origSet;
});

test('Hold OK during live check still queues history, selected history runs first, and defensive startup guards hold',async()=>{
  // 1. Holding OK while the selected provider's live check is running must still run its history next,
  //    and selected provider history must precede other due background histories.
  const saved=cached(60000,60000);
  const gh=JSON.parse(saved.get('history-v1')!); gh.historyAt=cacheTime-2*3600000; saved.set('history-v1',JSON.stringify(gh));
  const jira=JSON.parse(saved.get('jira-history-v1')!); jira.current.checkedAt=cacheTime-10*60000; saved.set('jira-history-v1',JSON.stringify(jira));
  const calls:string[]=[];
  let releaseJiraLive:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls.push(url);
    if(url.includes('jira')&&url.endsWith('summary.json'))return new Promise<Response>(resolve=>{releaseJiraLive=resolve;});
    return healthy(url);
  },saved,'logo',{providers:{openai:{enabled:false},anthropic:{enabled:false},futbol:{enabled:false},aws:{enabled:false},azure:{enabled:false},gcp:{enabled:false}}});
  await settle();
  assert.deepEqual(calls,['https://jira-software.status.atlassian.com/api/v2/summary.json']);
  await runtime.input('start');
  await runtime.input('encoder',1); // select Jira while its live check is in flight
  await runtime.input('ok',undefined,'long');
  releaseJiraLive(reply({status:{indicator:'none'},incidents:[]}));
  await settle();
  assert.deepEqual(calls,[
    'https://jira-software.status.atlassian.com/api/v2/summary.json',
    'https://jira-software.status.atlassian.com/api/v2/incidents.json',
    'https://www.githubstatus.com/api/v2/incidents.json',
  ],'Jira history must run right after Jira live and ahead of GitHub background history');
  assert.deepEqual(runtime.errors,[]);

  // 2. Corrupt demo-v1 must not enable disabled providers, and future checkedAt must be clamped to liveMs.
  const skewed=cached(60000,60000);
  const future=JSON.parse(skewed.get('history-v1')!);
  future.current.checkedAt=cacheTime+24*3600000;
  skewed.set('history-v1',JSON.stringify(future));
  skewed.set('demo-v1','{"provider":"unknown","at":0,"summary":{}}');
  const calls2:string[]=[];
  const runtime2=app(async url=>{calls2.push(url);return healthy(url);},skewed,'logo',{
    providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}])),
  });
  await settle();
  assert.ok(runtime2.text().includes('1 enabled'),'Corrupt demo-v1 must keep disabled providers excluded');
  assert.ok([...runtime2.timers.values()].some(t=>t.ms===5*60000),'Future checkedAt must clamp poll due to liveMs');
});

test('short OK on summary shows front and back refresh indicators until live checks finish',async()=>{
  const saved=cached(60000,60000);
  let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(url.includes('githubstatus'))return new Promise<Response>(resolve=>{release=resolve;});
    return healthy(url);
  },saved,'logo',{...DEBUG,providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  assert.equal(refreshLight(runtime),false);
  assert.notEqual(runtime.elements.get('back-rectangle-0').fill_colors[0],'#D6DEE4FF');
  await runtime.input('ok');
  assert.equal(refreshLight(runtime),true,'Summary OK must light the front refresh square immediately');
  assert.equal(runtime.elements.get('back-rectangle-0').fill_colors[0],'#D6DEE4FF','Summary OK must light the back refresh square immediately');
  assert.ok(runtime.text().includes('REFRESHING...'));
  release(reply({status:{indicator:'none'},incidents:[]}));
  await settle();
  assert.equal(refreshLight(runtime),false);
  assert.notEqual(runtime.elements.get('back-rectangle-0').fill_colors[0],'#D6DEE4FF');
  assert.deepEqual(runtime.errors,[]);
});

test('refresh markers stay hidden unless debug mode is enabled',async()=>{
  const saved=cached(60000,60000);
  let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(url.includes('githubstatus'))return new Promise<Response>(resolve=>{release=resolve;});
    return healthy(url);
  },saved,'logo',{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  await runtime.input('ok');
  assert.ok(runtime.text().includes('REFRESHING...'),'The rear footer still reports the check');
  assert.equal(refreshLight(runtime),false,'No front marker without debug mode');
  assert.notEqual(runtime.elements.get('back-rectangle-0').fill_colors[0],'#D6DEE4FF','No rear marker without debug mode');
  await runtime.input('start');await runtime.input('ok',undefined,'long');
  assert.ok(runtime.text().includes('REFRESHING...'));assert.equal(refreshLight(runtime),false);
  release(reply({status:{indicator:'none'},incidents:[]}));
  await settle();
  assert.deepEqual(runtime.errors,[]);
});

test('GCP persists Last-Modified across restarts and revalidates same-day polls with 304',async()=>{
  const lm='Tue, 04 Nov 2026 19:00:00 GMT';
  const headers:(string|null)[]=[];
  let cancelled=0;
  const saved=cached(60000,60000);
  const gcp=JSON.parse(saved.get('gcp-history-v1')!);
  gcp.current.checkedAt=cacheTime-10*60000;
  saved.set('gcp-history-v1',JSON.stringify(gcp));
  const remote=async(url:string,options?:RequestInit)=>{
    assert.equal(url,'https://status.cloud.google.com/incidents.json');
    const ims=new Headers(options?.headers).get('If-Modified-Since');
    headers.push(ims);
    if(ims===lm)return {status:304,ok:false,body:{cancel:async()=>{cancelled++;},getReader:()=>assert.fail('304 parsed')}} as unknown as Response;
    return new Response('[]',{headers:{'Last-Modified':lm}});
  };
  const onlyGcp={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='gcp'}]))};
  const first=app(remote,saved,'logo',onlyGcp);
  await settle();
  assert.equal(JSON.parse(first.storage.get('gcp-history-v1')!).etag,lm);
  // Reopen app later on the same UTC day when GCP is due again.
  const reopenedStorage=new Map(first.storage);
  const entry=JSON.parse(reopenedStorage.get('gcp-history-v1')!);
  entry.current.checkedAt=cacheTime-10*60000;
  reopenedStorage.set('gcp-history-v1',JSON.stringify(entry));
  const second=app(remote,reopenedStorage,'logo',onlyGcp);
  await settle();
  assert.deepEqual(headers,[null,lm]);
  assert.equal(cancelled,1);
  assert.deepEqual(first.errors,[]);assert.deepEqual(second.errors,[]);
});

test('AWS ignore_middle_east invalidates unfiltered cache on startup and filters Bahrain/UAE by default',async()=>{
  const calls:string[]=[];
  const oldUnfiltered=new Map([['aws-history-v1',JSON.stringify({
    firstDay:Math.floor(cacheTime/86400000)-38,days:'2'.repeat(39),
    current:{level:2,incidents:2,affected:[{name:'UAE',startedAt:0}],checkedAt:cacheTime-60000},historyAt:cacheTime-60000,
  })]]);
  const onlyAws={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='aws'}]))};
  const runtime=app(async url=>{
    calls.push(url);
    if(url.endsWith('/currentevents'))return reply([{date:String(Math.floor(cacheTime/1000)),region_name:'UAE',status:'3',service:'multipleservices-me-central-1',service_name:'Multiple services',summary:'Region Availability'}]);
    return reply([{region:'me-central-1',startTime:cacheTime-86400000,metadata:{EVENT_LOG:'[{"status":3}]'}}]);
  },oldUnfiltered,'logo',onlyAws);
  await settle();
  assert.equal(calls.length,2,'Stale unfiltered cache must trigger immediate live + history rebuild');
  const saved=JSON.parse(runtime.storage.get('aws-history-v1')!);
  assert.equal(saved.cfg,'no-me');
  assert.equal(saved.current.level,0);
  assert.equal(saved.current.incidents,0);
  assert.ok(!saved.days.includes('2'));
  assert.deepEqual(runtime.errors,[]);
});
