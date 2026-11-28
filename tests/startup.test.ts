import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {packaged, runApp} from './package.ts';
import {SLOT_COUNT} from '../src/screens.ts';
const tickers: (()=>void)[]=[];
const settle=async()=>{for(let i=0;i<40;i++){for(const tick of tickers)tick();await new Promise(r=>setImmediate(r));}};

function app(remote:(url:string,options?:RequestInit)=>Promise<Response>, saved = new Map<string,string>(), settings: Record<string,unknown> | Promise<Response> = {}) {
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
  runApp({
    Date:Clock,console:{error:(e:unknown)=>errors.push(e)},
    localStorage:{getItem:(k:string)=>{reads.push(k);return storage.get(k)??null;},setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},
    listen:(_type:string,cb:typeof listener)=>{listener=cb;return()=>{detached=true;};},
    setTimeout:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    setInterval:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms,interval:true});return timerId;},
    clearTimeout:(id:number)=>timers.delete(id),clearInterval:(id:number)=>timers.delete(id),
    fetch:async(url:string,options?:RequestInit)=>{
      if(url.includes('/apps/settings?'))return settings instanceof Promise ? settings : reply({version:1,values:settings});
      if(!url.startsWith('http://localhost'))return remote(url,options);
      assert.equal(++activeDraws,1,'Display requests must never overlap');
      const body=JSON.parse(options!.body as string);assert.ok(Buffer.byteLength(options!.body as string)<4096);
      updates.push(body.elements.map((e:any)=>e.id));
      for(const e of body.elements) {
        if(elements.has(e.id))assert.equal(e.type,elements.get(e.id).type,'Firmware rejects type changes for an existing ID');
        assert.ok(['text','rectangle','image','xpmbitmap','animation'].includes(e.type),`Unexpected ${e.type} element`);
        elements.set(e.id,e);
      }
      await new Promise(r=>setImmediate(r));activeDraws--;
      return new Response('{}');
    },
  });
  return {
    elements,storage,errors,timers,updates,reads,
    text:()=>[...elements.values()].filter(e=>e.type==='text').map(e=>e.text),
    get:(id:string)=>elements.get(id),
    logo:()=>elements.get('front-image-0').path,
    input:async(key:string,delta?:number,action='short')=>{if(key==='back')elements.clear();listener({key,action,delta});await settle();},
    fire:async(ms:number,poll=false)=>{const entry=[...timers].find(([,t])=>t.ms===ms&&(!poll||!t.interval));assert.ok(entry,`Missing ${ms} timer`);timers.delete(entry[0]);now+=ms;entry[1].callback();await settle();},
    /** Moves the clock without running a timer, as if the bar sat idle. */
    advance:(ms:number)=>{now+=ms;},
    detached:()=>detached,
  };
}
const reply=(data:unknown)=>new Response(JSON.stringify(data));
const DEBUG={debug:true};
const WHITE='#D6DEE4FF';
const GREY='#98A4ADFF';
const healthy=(url:string)=>url.endsWith('.txt')?new Response('',{headers:{'content-length':'0'}}):url.endsWith('/public/currentevents')||url.includes('cloud.google.com')?reply([]):url.endsWith('/status/feed/')?new Response('<rss><channel></channel></rss>'):reply(url.endsWith('summary.json')?{status:{indicator:'none'},incidents:[]}:url.endsWith('status.json')?{status:{indicator:'none'}}:{incidents:[]});
const key=(id:string)=>id+'-status-v1';

test('startup remains interactive, checks providers one at a time, and isolates provider failures', async()=>{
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
  await runtime.input('start');assert.equal(runtime.logo(),'images/github.png');
  await runtime.input('encoder',1);assert.equal(runtime.logo(),'images/openai.png');
  await runtime.input('encoder',1);assert.equal(runtime.logo(),'images/anthropic.png');
  await runtime.input('back');assert.equal(runtime.elements.size,SLOT_COUNT);
  releases[0](reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.equal(releases.length,2);assert.ok(!runtime.text().includes('ALL UP'));
  assert.ok(!calls.some(u=>u==='https://www.githubstatus.com/api/v2/incidents.json'),'Live checks never read the incident history');
  releases[1](reply({status:{indicator:'none'}}));await settle();
  assert.equal(releases.length,3);assert.ok(!runtime.text().includes('ALL UP'));
  releases[2](new Response('Unavailable',{status:503}));await settle();
  releases[3](reply({status:{indicator:'none'},incidents:[]}));await settle();
  initial=false;
  assert.ok(runtime.text().includes('CHECKING...'),'A provider that never loaded keeps checking instead of showing Offline');
  assert.equal(runtime.errors.length,1);
  assert.deepEqual(Object.keys(JSON.parse(runtime.storage.get(key('github'))!)),['current'],'Saved status holds only the current status');
  assert.ok(runtime.storage.has(key('openai')));
  assert.equal(runtime.storage.has(key('anthropic')),false);
  assert.ok(![...runtime.storage.keys()].some(k=>k.includes('history')),'No history is saved');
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
  await runtime.input('start');
  assert.equal(runtime.get('front-text-1').text,'Actions');
  assert.equal(runtime.get('front-text-2').text,'1h','Line 2 says how long the component has been affected');
  assert.ok(scrollbar(runtime).shown,'Two components add the scrollbar');
  await runtime.input('ok');await runtime.input('encoder',1);
  assert.equal(runtime.get('front-text-1').text,'Webhooks');
  assert.equal(runtime.logo(),'images/github.png');
  await runtime.input('back');assert.equal(runtime.elements.size,SLOT_COUNT);
  await runtime.input('encoder',1);assert.equal(runtime.logo(),'images/openai.png');
  assert.equal(runtime.get('front-text-1').text,'Uploads');
  assert.ok(!scrollbar(runtime).shown,'A single component shows no scrollbar');
  await runtime.input('encoder',1);assert.equal(runtime.logo(),'images/anthropic.png');
  assert.equal(runtime.get('front-text-1').text,'ALL UP');
  for(const id of ['futbol','jira','aws','azure','gcp','github']) {await runtime.input('encoder',1);assert.equal(runtime.logo(),`images/${id}.png`);}
  assert.equal(runtime.get('front-text-1').text,'Actions');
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
function cached(age:number) {
  return new Map(ALL_IDS.map(id=>[key(id),JSON.stringify({
    current:{level:0,incidents:0,affected:[],checkedAt:cacheTime-age},
    ...(id==='aws'?{cfg:'no-me'}:{}),
  })]));
}
/** Rewrites one provider's saved status. */
function edit(saved:Map<string,string>,id:string,change:(current:any)=>void) {
  const entry=JSON.parse(saved.get(key(id))!);change(entry.current);saved.set(key(id),JSON.stringify(entry));
  return saved;
}

test('warm startup uses fresh snapshots without network; the wheel reads saved status',async()=>{
  const saved=cached(60000);
  // Storage from before live-only status: never read, never rewritten.
  saved.set('history-v1','{"firstDay":0,"days":"0"}');saved.set('openai-history-v1','{"firstDay":0,"days":"0"}');
  const runtime=app(async()=>{throw new Error('Unexpected request');},saved);
  await settle();assert.ok(runtime.text().includes('ALL UP'));
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/openai.png');
  assert.equal(runtime.get('front-text-1').text,'ALL UP');
  assert.deepEqual(runtime.errors,[]);
  assert.deepEqual(runtime.reads.filter(k=>k!=='demo-v1'),ALL_IDS.map(key));
  assert.deepEqual([...runtime.storage],[...saved]);
});

test('expired snapshots show stale immediately; a live refresh saves the new check time',async()=>{
  const calls:string[]=[];let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls.push(url);
    if(calls.length===1)return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },cached(20*60000));
  await settle();assert.ok(runtime.text().includes('ALL UP'));assert.ok(staleDot(runtime),'Old snapshots keep their status, dimmed');
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/openai.png');
  release(reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.ok(!calls.includes('https://www.githubstatus.com/api/v2/incidents.json'));
  await runtime.input('start');assert.ok(!staleDot(runtime),'Fresh checks restore full brightness');
  assert.ok(!calls.includes('https://status.claude.com/api/v2/incidents.json'));
  const saved=JSON.parse(runtime.storage.get(key('github'))!);
  assert.deepEqual(saved,{current:{level:0,incidents:0,checkedAt:cacheTime,affected:[]}});
  assert.deepEqual(runtime.errors,[]);
});

test('healthy detail shows the logo, ALL UP and a check, and idles without timers',async()=>{
  const runtime=app(async()=>{throw new Error('Unexpected remote request');},cached(60000));
  await settle();await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/openai.png');
  assert.deepEqual([runtime.get('front-image-0').x,runtime.get('front-image-0').y],[55,0],'The logo sits in the right panel');
  assert.equal(runtime.get('front-text-0').text,'','No DEMO label');
  const status=runtime.get('front-text-1');
  assert.deepEqual([status.text,status.y,status.font,status.color],['ALL UP',3,'small',WHITE]);
  const check=runtime.get('front-image-1');
  assert.deepEqual([check.path,check.x,check.y],['images/check-20B86A-1.png',status.x-10,4]);
  assert.equal(runtime.get('front-text-2').text,'','A healthy provider has one line');
  assert.ok(!scrollbar(runtime).shown,'No strip or scrollbar');
  assert.equal(runtime.get('back-animation-0').path,'animations/openai-2.anim');
  const rearLogo=runtime.get('back-image-0');
  assert.deepEqual([rearLogo.path,rearLogo.x,rearLogo.y],['images/openai.png',113,32]);
  assert.equal(runtime.get('back-text-1').text,'All clear');
  assert.equal(runtime.get('back-text-2').text,'CHECKED 19:59 UTC');
  // Only the next poll (4 minutes) and the stale transition (14 minutes) are scheduled.
  assert.deepEqual([...runtime.timers.values()].map(t=>t.ms).sort((a,b)=>a-b),[4*60000,14*60000]);
  const before=runtime.updates.length;
  await runtime.fire(14*60000);
  assert.equal(runtime.updates.length,before+1,'The stale transition redraws once');
  assert.equal(runtime.get('front-image-0').opacity,50);
  assert.deepEqual(runtime.errors,[]);
});

test('detail shows the affected component and how long on two lines, with a scrollbar for several',async()=>{
  const started=cacheTime-(92*60+7)*60000;
  const saved=edit(cached(60000),'anthropic',current=>{
    current.level=2;current.incidents=1;
    current.affected=[{name:'Claude Developer Platform',startedAt:started},{name:'Code',startedAt:started}];
  });
  const runtime=app(async()=>{throw new Error('Unexpected remote request');},saved);
  await settle();await runtime.input('start');
  assert.equal(runtime.logo(),'images/anthropic.png','Detail opens the provider shown on the summary');
  const name=runtime.get('front-text-1');
  assert.deepEqual([name.text,name.x,name.y,name.font,name.color,name.align],['Claude D.',26,0,'small','#FF4040FF','top_mid'],'Long names are cut to 9 characters, in the status colour');
  const elapsed=runtime.get('front-text-2');
  assert.deepEqual([elapsed.text,elapsed.x,elapsed.y,elapsed.font,elapsed.color,elapsed.align],['92h7m',26,8,'small',WHITE,'top_mid']);
  assert.equal(runtime.get('front-image-1').opacity,0,'A card has no separate status mark');
  const bar=runtime.get('front-xpmbitmap-0');
  assert.deepEqual([bar.x,bar.y],[1,1]);
  assert.deepEqual(scrollbar(runtime),{shown:true,track:false});
  const rearLogo=runtime.get('back-image-0');
  assert.deepEqual([rearLogo.path,rearLogo.x,rearLogo.y],['images/anthropic.png',113,46]);
  const heading=runtime.get('back-text-1');
  assert.deepEqual([heading.text,heading.font],['Claude D.','bold']);
  assert.equal(runtime.get('back-text-2').text,'92h7m');
  assert.equal(runtime.get('back-text-3').text,'CHECKED 19:59 UTC');
  assert.equal(runtime.get('back-rectangle-0').fill_colors[0],'#00000000','No browsing bar until OK');
  // Short OK browses: the scrollbar track appears and the rear marks the component.
  await runtime.input('ok');
  assert.deepEqual(scrollbar(runtime),{shown:true,track:true});
  const mark=runtime.get('back-rectangle-0');
  assert.deepEqual([mark.x,mark.y,mark.width,mark.height,mark.fill_colors[0]],[9,23,2,10,WHITE]);
  assert.equal(runtime.get('back-text-3').text,'BROWSING - OK EXIT');
  assert.equal([...runtime.timers.values()].some(t=>t.ms===4000),false,'Browsing pauses auto-advance');
  await runtime.input('encoder',1);
  assert.equal(runtime.get('front-text-1').text,'Code');
  await runtime.input('encoder',1);assert.equal(runtime.get('front-text-1').text,'Claude D.','Browsing wraps');
  await runtime.input('back');
  assert.deepEqual(scrollbar(runtime),{shown:true,track:false},'Back leaves browsing first');
  assert.equal(runtime.logo(),'images/anthropic.png');
  assert.ok([...runtime.timers.values()].some(t=>t.ms===4000),'Components auto-advance outside browsing');
  await runtime.fire(4000);assert.equal(runtime.get('front-text-1').text,'Code');
  // A minute later the elapsed time flips on its own.
  const flip=[...runtime.timers.values()].find(t=>t.ms<=60000&&t.ms!==4000);
  assert.ok(flip,'The elapsed time schedules its next minute');
  await runtime.input('back');
  assert.equal(runtime.get('front-text-0').text,'Anthropic','Second Back returns to the summary');
  await runtime.input('back');await runtime.fire(0);
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
  assert.deepEqual(runtime.errors,[]);
});

test('stale detail dims the front and asks for a hold on the rear',async()=>{
  const saved=edit(cached(20*60000),'github',current=>{
    current.level=1;current.incidents=1;
    current.affected=[{name:'Actions',startedAt:cacheTime-3600000},{name:'Pages',startedAt:cacheTime-3600000}];
  });
  const runtime=app(async()=>new Response('Unavailable',{status:503}),saved,{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();await runtime.input('start');
  assert.equal(runtime.get('front-text-1').color,'#805800FF','The amber service name dims to half brightness');
  assert.equal(runtime.get('front-text-2').color,'#6B6F72FF');
  assert.equal(runtime.get('front-image-0').opacity,50);
  assert.equal(runtime.get('front-xpmbitmap-0').opacity,50,'The scrollbar dims');
  assert.equal(runtime.get('front-rectangle-0').fill_colors[0],'#182129FF','The panel keeps its colour');
  assert.equal(runtime.get('back-text-3').text,'OLD 19:40 UTC - HOLD OK');
  assert.equal(runtime.get('back-text-0').text,'OLD');
  assert.equal(runtime.errors.length,1);
});

test('settings load before monitoring; a failed settings read uses enabled defaults',async()=>{
  let release:(response:Response)=>void=()=>{};
  const settings=new Promise<Response>(resolve=>release=resolve);
  const runtime=app(async()=>{throw new Error('Unexpected remote request');},cached(60000),settings);
  await settle();assert.ok(runtime.text().includes('CHECKING...'));
  await runtime.input('start');await runtime.input('encoder',1);
  await runtime.input('ok');assert.ok(runtime.text().includes('CHECKING...'));
  release(new Response('Unavailable',{status:503}));await settle();
  assert.ok(runtime.text().includes('ALL UP'));
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/openai.png');
  assert.equal(runtime.errors.length,1);
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
});

test('settings offer provider display, one global refresh, per-provider overrides that inherit it, and debug last',()=>{
  const schema=JSON.parse(packaged('appmeta/settings.json').toString('utf8'));
  assert.deepEqual(Object.keys(schema.fields),['provider_display','refresh','providers','debug']);
  const display=schema.fields.provider_display;
  assert.equal(display.type,'enum');assert.equal(display.default,'logo');
  assert.deepEqual(display.options.map((o:any)=>o.value),['logo','name']);
  const refresh=schema.fields.refresh;
  assert.equal(refresh.type,'enum');assert.equal(refresh.label,'Refresh');assert.equal(refresh.default,'5');
  assert.deepEqual(refresh.options.map((o:any)=>o.value),['1','2','5','10','15','30','60']);
  assert.equal(schema.fields.debug.type,'boolean');assert.equal(schema.fields.debug.default,false);
  assert.equal(schema.fields.debug.label,'Debug mode');
  const providers=schema.fields.providers.fields;
  assert.deepEqual(Object.keys(providers),ALL_IDS);
  for(const id of ALL_IDS) assert.deepEqual(Object.keys(providers[id].fields),id==='aws'?['enabled','live','ignore_middle_east']:['enabled','live']);
  assert.equal(providers.aws.fields.ignore_middle_east.type,'boolean');
  assert.equal(providers.aws.fields.ignore_middle_east.default,true);
  assert.equal(providers.aws.fields.ignore_middle_east.label,'Ignore Middle East');
  for(const provider of Object.values(providers) as any[]) {
    assert.equal(provider.fields.enabled.type,'boolean');assert.equal(provider.fields.enabled.default,true);
    assert.equal(provider.fields.enabled.label,'Enabled');
    assert.equal(provider.fields.live.label,'Refresh');assert.equal(provider.fields.live.default,'inherit');
    assert.deepEqual(provider.fields.live.options.map((o:any)=>o.value),['inherit',...refresh.options.map((o:any)=>o.value)]);
  }
});

test('saved display choice controls the detail panel without resetting native scrolling on idle redraws',async()=>{
  for(const mode of ['logo','name']) {
    const runtime=app(async()=>{throw new Error('Unexpected remote request');},cached(60000),{provider_display:mode});
    await settle();await runtime.input('start');await runtime.input('encoder',1);
    assert.equal(runtime.get('back-animation-0').path,'animations/openai-2.anim');
    if(mode==='logo') {
      assert.equal(runtime.get('front-image-0').path,'images/openai.png');
      assert.equal(runtime.get('front-image-1').path,'images/check-20B86A-1.png');
      assert.equal(runtime.get('front-animation-0').path,'animations/blank.anim');
    } else {
      const name=runtime.get('front-animation-0');
      assert.equal(name.path,'animations/openai-1.anim');assert.equal(name.loop,true,'OpenAI is wider than the 18 px panel and bounces');
      assert.equal(runtime.get('front-image-0').path,'images/check-20B86A-1.png','Name mode has no front logo');
      await runtime.input('encoder',1);
      assert.equal(runtime.get('front-animation-0').path,'animations/anthropic-1.anim');
      assert.equal(runtime.get('front-animation-0').loop,true,'Longer names still bounce');
      for(let i=0;i<2;i++) await runtime.input('encoder',1);
      assert.equal(runtime.get('front-animation-0').path,'animations/jira-1.anim');
      assert.equal(runtime.get('front-animation-0').loop,false,'Jira fits without scrolling');
    }
    const before=runtime.updates.length;
    assert.ok(![...runtime.timers.values()].some(t=>t.ms===60000),'Healthy idle view must not schedule a 60s timer');
    await runtime.fire(14*60000);
    assert.ok(runtime.updates.length>=before);
    assert.deepEqual(runtime.errors,[]);
  }
});

test('live overrides change request times and inherited providers follow the global setting',async()=>{
  const calls:string[]=[];
  const remote=async(url:string)=>{calls.push(url);return healthy(url);};
  const settings={refresh:'5',providers:{github:{live:'1'},openai:{live:'2'},anthropic:{live:'inherit'}}};
  const runtime=app(remote,cached(0),settings);
  await settle();assert.deepEqual(calls,[]);
  await runtime.fire(60000,true);
  assert.equal(calls.length,1);assert.ok(calls.every(url=>url.includes('githubstatus')));
  await runtime.fire(60000,true);
  assert.ok(calls.includes('https://status.openai.com/api/v2/incidents.json'));
  assert.ok(!calls.some(url=>url.includes('claude.com')));
  // A new global value takes effect on reopening; explicit overrides stay intact.
  calls.length=0;
  const reopened=app(remote,cached(60000),{...settings,refresh:'1'});
  await settle();
  assert.ok(calls.some(url=>url.includes('githubstatus')));
  assert.ok(calls.some(url=>url.includes('claude.com')));
  assert.ok(!calls.some(url=>url.includes('openai.com')));
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(reopened.errors,[]);
});

test('slow live checks remain fresh until their expiry and poll only when due',async()=>{
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return healthy(url);},cached(0),{refresh:'60'});
  await settle();
  assert.deepEqual([...runtime.timers.values()].map(t=>t.ms).sort((a,b)=>a-b),[60*60000,180*60000],'One poll and one stale transition');
  runtime.advance(20*60000);
  await runtime.input('start');await runtime.input('start');
  assert.ok(runtime.text().includes('ALL UP'));
  assert.ok(!staleDot(runtime),'A deliberate hourly check must not become stale after 15 minutes');
  assert.deepEqual(calls,[]);
  await runtime.fire(60*60000,true);
  assert.equal(calls.filter(url=>url==='https://www.githubstatus.com/api/v2/summary.json').length,1);
  assert.equal(calls.filter(url=>url==='https://status.claude.com/api/v2/summary.json').length,1);
  assert.ok(!calls.some(url=>url.endsWith('/api/v2/incidents.json')&&!url.includes('openai')),'No history requests');
  assert.equal(JSON.parse(runtime.storage.get(key('github'))!).current.checkedAt,cacheTime+80*60000);
  assert.deepEqual(runtime.errors,[]);
});

const openAIDue=()=>edit(cached(60000),'openai',current=>{current.checkedAt=cacheTime-6*60000;});
const githubDue=()=>edit(cached(60000),'github',current=>{current.checkedAt=cacheTime-6*60000;});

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
  assert.equal(runtime.logo(),'images/openai.png');
  await runtime.fire(30000,true);assert.equal(incidents,2);
  const current=JSON.parse(runtime.storage.get(key('openai'))!).current;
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

test('failure backoff doubles from 30 seconds up to 30 minutes and resets after a success',async()=>{
  let fail=true;let requests=0;
  // Already stale, so no freshness timer competes with the poll timer.
  const saved=edit(cached(60000),'github',current=>{current.checkedAt=cacheTime-20*60000;});
  const runtime=app(async url=>{requests++;if(fail)throw new Error('DNS timeout');return healthy(url);},saved,
    {providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  const delays:number[]=[];
  for(let i=0;i<8;i++) {
    const poll=[...runtime.timers.values()].map(t=>t.ms);
    assert.equal(poll.length,1,'Only the poll timer runs');
    delays.push(poll[0]);
    await runtime.fire(poll[0],true);
  }
  assert.deepEqual(delays,[30000,60000,120000,240000,480000,960000,1800000,1800000]);
  assert.equal(requests,9,'One request per failed check, never an immediate retry');
  assert.ok(runtime.text().includes('ALL UP'),'The saved status stays through failures');
  fail=false;await runtime.fire(1800000,true);
  assert.ok([...runtime.timers.values()].some(t=>t.ms===5*60000),'A success returns to the refresh interval');
  assert.equal(runtime.errors.length,9);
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
  const current=JSON.parse(runtime.storage.get(key('openai'))!).current;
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
  const saved=edit(cached(60000),'openai',current=>{current.level=2;current.incidents=1;});
  const calls:string[]=[];
  const runtime=app(async url=>{
    calls.push(url);return healthy(url);
  },saved,{providers:{openai:{enabled:false}}});
  await settle();assert.ok(runtime.text().includes('ALL UP'));assert.ok(runtime.text().includes('7 enabled'));
  assert.ok(!runtime.reads.includes(key('openai')));
  await runtime.input('start');
  assert.equal(runtime.logo(),'images/github.png');
  for(const id of ['anthropic','futbol','jira','aws','azure','gcp','github']) {await runtime.input('encoder',1);assert.equal(runtime.logo(),`images/${id}.png`);}
  await runtime.input('back');await runtime.input('ok');
  assert.equal(calls.length,7);assert.ok(calls.every(url=>!url.includes('openai.com')));
  assert.equal(runtime.storage.get(key('openai')),saved.get(key('openai')));
  assert.deepEqual(runtime.errors,[]);
});

test('all providers disabled makes a stable OFF screen with no fetches or timers',async()=>{
  const saved=cached(60000);let requests=0;
  let release:(response:Response)=>void=()=>{};
  const settings=new Promise<Response>(resolve=>release=resolve);
  const runtime=app(async()=>{requests++;throw new Error('Disabled provider fetched');},saved,settings);
  await settle();await runtime.input('ok');await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(requests,0,'Input must not bypass settings loading');
  release(reply({version:1,values:{providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:false}]))}}));
  await settle();
  assert.ok(runtime.text().includes('OFF'));assert.ok(runtime.text().includes('Enable in Setup'));
  assert.ok(!runtime.text().includes('ALL UP'));assert.equal(runtime.elements.size,SLOT_COUNT);
  assert.equal(runtime.timers.size,0);
  assert.ok(!runtime.reads.some(k=>k.endsWith('-status-v1')));
  for(const input of ['start','encoder','ok'])await runtime.input(input,1);
  assert.ok(runtime.text().includes('OFF'));assert.equal(requests,0);
  assert.deepEqual([...runtime.storage],[...saved]);assert.deepEqual(runtime.errors,[]);
  await runtime.input('back');await runtime.fire(0);assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
});

test('one enabled provider wraps to itself and can be re-enabled with its saved status',async()=>{
  const saved=cached(60000);
  const onlyOpenAI={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='openai'}]))};
  const runtime=app(async()=>{throw new Error('Fresh cache should not fetch');},saved,onlyOpenAI);
  await settle();assert.ok(runtime.text().includes('1 enabled'));
  assert.deepEqual(runtime.reads.filter(k=>k.endsWith('-status-v1')),[key('openai')]);
  await runtime.input('start');await runtime.input('encoder',1);await runtime.input('encoder',-1);
  assert.equal(runtime.logo(),'images/openai.png');
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  const restarted=app(async()=>{throw new Error('Fresh cache should not fetch');},runtime.storage);
  await settle();assert.ok(restarted.text().includes('8 enabled'));
  await restarted.input('start');assert.equal(restarted.logo(),'images/github.png');
  assert.equal(restarted.get('front-text-1').text,'ALL UP');
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(restarted.errors,[]);
});

test('quitting while settings load prevents later cache loads and remote requests',async()=>{
  let release:(response:Response)=>void=()=>{};
  const runtime=app(async()=>{throw new Error('Request after quit');},cached(60000),new Promise<Response>(resolve=>release=resolve));
  await settle();await runtime.input('back');await runtime.fire(0);
  release(reply({version:1,values:{}}));await settle();
  assert.ok(runtime.detached());assert.equal(runtime.timers.size,0);
  assert.equal(runtime.reads.length,0);assert.deepEqual(runtime.errors,[]);
});

test('football is enabled by default, retries a short body once, and shows its count instead of timed cards',async()=>{
  const saved=cached(60000);saved.delete(key('futbol'));
  let requests=0;
  const runtime=app(async url=>{
    assert.equal(url,'https://hayahora.futbol/estado/blocked-any.txt');
    return new Response(++requests===1?'1.2.3.4\n':'1.2.3.4\n5.6.7.8\n',{headers:{'content-length':'16'}});
  },saved);
  await settle();assert.equal(requests,2);
  assert.ok(runtime.text().includes('Futbol'));assert.ok(runtime.text().includes('2 IPs'));
  const snapshot=JSON.parse(runtime.storage.get(key('futbol'))!);
  assert.deepEqual(Object.keys(snapshot),['current']);
  assert.equal(snapshot.current.incidents,2);assert.deepEqual(snapshot.current.affected,[]);
  await runtime.input('start');await runtime.input('ok');
  assert.equal(runtime.logo(),'images/futbol.png');
  assert.equal(runtime.get('front-text-1').text,'2 IPs');
  assert.equal(runtime.get('front-image-1').path,'images/alert-FF4040-1.png','The count has a red alert');
  assert.equal(runtime.get('front-text-2').text,'','A count has no second line');
  assert.ok(!scrollbar(runtime).shown,'A count has no cards');
  assert.equal(runtime.get('back-animation-0').path,'animations/futbol-2.anim');
  assert.equal(runtime.get('back-text-1').text,'2 IPs');
  assert.ok(!runtime.text().includes('BROWSING - OK EXIT'),'OK must not browse without incident times');
  await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/jira.png','The wheel still selects providers');
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  const disabled=app(async()=>{throw new Error('Disabled provider fetched');},runtime.storage,{providers:{futbol:{enabled:false}}});
  await settle();assert.ok(disabled.text().includes('ALL UP'));assert.ok(disabled.text().includes('7 enabled'));
  assert.ok(!disabled.reads.includes(key('futbol')));
  assert.equal(disabled.storage.get(key('futbol')),runtime.storage.get(key('futbol')));
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(disabled.errors,[]);
});

test('saved status stays visible through incomplete-response retries and failed checks',async()=>{
  const saved=githubDue();let incidents=0;
  let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(++incidents<3)return new Response('{"status":{"indicator":"none"},"incidents":[');
    return new Promise<Response>(resolve=>release=resolve);
  },saved,{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();assert.equal(incidents,3,'Two immediate retries are allowed');
  assert.ok(runtime.text().includes('ALL UP'));assert.ok(!runtime.text().includes('OFFLINE'));
  assert.deepEqual([...runtime.storage],[...saved]);
  await runtime.input('start');await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/github.png');
  release(reply({status:{indicator:'none'},incidents:[]}));await settle();
  assert.equal(JSON.parse(runtime.storage.get(key('github'))!).current.checkedAt,cacheTime);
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

test('holding OK on a provider page refreshes only that provider with one live check',async()=>{
  for(const [index,host,requests] of [[0,'githubstatus.com',1],[1,'openai.com',2],[2,'claude.com',1],[3,'hayahora.futbol',1],[4,'jira-software.status.atlassian.com',1],[5,'health.aws.amazon.com',1],[6,'azure.status.microsoft',1],[7,'status.cloud.google.com',1]] as const) {
    const saved=cached(60000);const calls:string[]=[];
    const runtime=app(async url=>{calls.push(url);return healthy(url);},saved);
    await settle();assert.equal(calls.length,0);
    await runtime.input('start');
    for(let i=0;i<index;i++)await runtime.input('encoder',1);
    await runtime.input('ok',undefined,'long');
    assert.equal(calls.length,requests);assert.ok(calls.every(url=>new URL(url).hostname.includes(host)));
    for(const id of ALL_IDS) {
      if(id===ALL_IDS[index]) {
        const updated=JSON.parse(runtime.storage.get(key(id))!);
        assert.equal(updated.current.checkedAt,cacheTime);
      } else assert.equal(runtime.storage.get(key(id)),saved.get(key(id)),'Other providers must keep their schedule and data');
    }
    assert.deepEqual(runtime.errors,[]);
  }
});

test('provider refresh coalesces repeated holds and waits for the current request before switching providers',async()=>{
  const calls:string[]=[];let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls.push(url);
    if(url.includes('githubstatus'))return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },cached(60000),DEBUG);
  await settle();await runtime.input('start');await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,1);
  for(let i=0;i<5;i++)await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,1,'Repeated holds must reuse the running request');
  assert.ok(refreshLight(runtime));
  await runtime.input('encoder',1);await runtime.input('ok',undefined,'long');await runtime.input('ok',undefined,'long');
  assert.equal(calls.length,1,'Another provider must wait for the shared worker');
  assert.ok(refreshLight(runtime),'The selected provider is queued');
  await runtime.input('encoder',1);assert.ok(!refreshLight(runtime),'Other providers must not show the indicator');
  await runtime.input('encoder',-1);assert.ok(refreshLight(runtime));
  release(healthy('summary.json'));await settle();
  assert.equal(calls.length,3);assert.ok(calls.slice(1).every(url=>url.includes('openai.com')));
  assert.ok(!refreshLight(runtime),'Completion clears the indicator');
  assert.deepEqual(runtime.errors,[]);
});

/** The detail card scrollbar: absent with one card; its grey track shows only while browsing. */
function scrollbar(runtime:ReturnType<typeof app>) {
  const data:string=runtime.get('front-xpmbitmap-0').data;
  return {shown:data.includes('\n1 14 '),track:data.split('\n').slice(5).join('').includes('g')};
}

function staleDot(runtime:ReturnType<typeof app>) {
  return runtime.elements.get('front-image-0').opacity===50;
}

function refreshLight(runtime:ReturnType<typeof app>) {
  return [...runtime.elements.values()].some(e=>e.display==='front'&&e.type==='rectangle'&&e.fill_colors[0]==='#409CFFFF');
}

test('hold refresh shows a light without changing incident-card wheel focus',async()=>{
  const saved=edit(cached(60000),'github',current=>{
    Object.assign(current,{level:1,incidents:1,affected:[{name:'Actions',startedAt:cacheTime-3600000},{name:'Webhooks',startedAt:cacheTime-3600000}]});
  });
  let calls=0;let release:(response:Response)=>void=()=>{};
  const runtime=app(async url=>{
    calls++;
    if(url.endsWith('summary.json'))return new Promise<Response>(resolve=>release=resolve);
    return healthy(url);
  },saved,DEBUG);
  await settle();await runtime.input('start');await runtime.input('ok');
  assert.equal(calls,0,'A short tap must only toggle browsing');
  assert.ok(scrollbar(runtime).track,'Browsing shows the scrollbar track');
  await runtime.input('ok',undefined,'long');
  assert.ok(refreshLight(runtime));assert.equal(calls,1);
  assert.equal(runtime.get('front-text-1').text,'Actions','Keep the saved card visible');
  assert.equal(runtime.get('back-text-3').text,'REFRESHING...');
  await runtime.input('encoder',1);assert.equal(runtime.get('front-text-1').text,'Webhooks');
  assert.equal(runtime.get('back-text-1').text,'Webhooks');
  release(reply({status:{indicator:'none'},incidents:[{id:'a',name:'Issue',impact:'minor',status:'investigating',created_at:new Date(cacheTime-3600000).toISOString(),components:[{name:'Actions'},{name:'Webhooks'}]}]}));await settle();
  assert.equal(calls,1,'One live check and no history request');assert.ok(!refreshLight(runtime));
  assert.equal(runtime.get('back-text-1').text,'Webhooks','Focus survives the refresh');
  assert.equal(runtime.get('back-text-3').text,'BROWSING - OK EXIT');
  await runtime.input('encoder',-1);assert.equal(runtime.get('front-text-1').text,'Actions');
  assert.deepEqual(runtime.errors,[]);
});

test('a failed provider refresh clears its light and preserves the saved snapshot',async()=>{
  const saved=cached(60000);let release:(response:Response)=>void=()=>{};
  const runtime=app(async()=>new Promise<Response>(resolve=>release=resolve),saved,DEBUG);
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
    const saved=cached(60000);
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
          assert.equal(runtime.storage.get(key('openai')),saved.get(key('openai')),'Do not save while any active entry is incomplete');
          return index<parts.length
            ? {done:false,value:new TextEncoder().encode(parts[index++])}
            : {done:true}; // Firmware can report EOF without an error after losing the tail.
        },
        cancel:async()=>{cancelled++;},
      })}} as unknown as Response;
    },saved,DEBUG);
    await settle();await runtime.input('start');await runtime.input('encoder',1);
    await runtime.input('ok');assert.equal(calls.length,0,'A tap must not refresh');
    await runtime.input('ok',undefined,'long');
    assert.ok(refreshLight(runtime));assert.deepEqual([...runtime.storage],[...saved]);
    release!();await settle();
    assert.ok(!refreshLight(runtime),'The light clears on success and failure');
    for(const id of ['github','anthropic','futbol'])assert.equal(runtime.storage.get(key(id)),saved.get(key(id)));
    if(complete) {
      const updated=JSON.parse(runtime.storage.get(key('openai'))!);
      assert.equal(updated.current.checkedAt,cacheTime);
      assert.equal(updated.current.incidents,2);
      assert.equal(updated.current.level,1);
      assert.ok(updated.current.affected.some((service:any)=>service.name==='Uploads'));
      assert.ok(updated.current.affected.length>2,'Both incidents must supply their affected services');
      const first:string=updated.current.affected[0].name;
      assert.equal(runtime.get('back-text-1').text,first.length>9?first.slice(0,8)+'.':first);
      assert.ok(scrollbar(runtime).shown,'Several affected services add the scrollbar');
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
  const saved=cached(60000);
  for(const [id,count] of [['github',3],['anthropic',1]] as const) edit(saved,id,current=>{current.level=1;current.incidents=count;});
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return healthy(url);},saved);
  await settle();
  assert.equal(runtime.get('front-text-0').text,'GitHub');
  assert.equal(runtime.get('front-text-1').text,'3 minor');
  assert.equal(runtime.get('front-text-2').text,'1/2');
  assert.equal(runtime.logo(),'images/github.png');
  await runtime.input('encoder',-1);
  assert.equal(runtime.get('front-text-1').text,'1 minor');
  assert.equal(runtime.get('front-text-2').text,'2/2');
  assert.equal(runtime.logo(),'images/anthropic.png');
  await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/github.png');
  await runtime.input('encoder',1);
  assert.equal(runtime.logo(),'images/anthropic.png');
  await runtime.input('start');
  assert.equal(runtime.logo(),'images/anthropic.png','Details must open the provider selected on the summary');
  assert.equal(runtime.get('back-animation-0').path,'animations/anthropic-2.anim');
  assert.equal(runtime.get('front-text-1').text,'ISSUES','Without components detail shows the status');
  assert.equal(runtime.get('front-image-1').path,'images/alert-FFB000-1.png');
  assert.equal(runtime.get('back-text-1').text,'1 issue');
  assert.deepEqual(calls,[]);assert.deepEqual(runtime.errors,[]);
});

test('summary wheel counts stale and failed providers by their last issues and skips disabled ones',async()=>{
  const saved=cached(60000);
  for(const id of ALL_IDS) edit(saved,id,current=>{
    current.level=1;current.incidents=1;
    if(id==='github')current.checkedAt=cacheTime-20*60000;
    if(id==='openai')current.checkedAt=cacheTime-6*60000;
  });
  let release:(response:Response)=>void=()=>{};
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return new Promise<Response>(resolve=>release=resolve);},saved,{providers:{futbol:{enabled:false},jira:{enabled:false},aws:{enabled:false},azure:{enabled:false},gcp:{enabled:false}}});
  await settle();
  assert.equal(runtime.get('front-text-2').text,'1/3');
  assert.equal(runtime.logo(),'images/github.png');assert.ok(staleDot(runtime),'Stale issues stay listed, dimmed');
  await runtime.input('encoder',1);
  assert.equal(runtime.get('front-text-2').text,'2/3');
  assert.equal(runtime.logo(),'images/openai.png');assert.ok(!staleDot(runtime));
  await runtime.input('encoder',1);
  assert.equal(runtime.get('front-text-2').text,'3/3');
  assert.equal(runtime.logo(),'images/anthropic.png');
  release(new Response('Unavailable',{status:503}));await settle();
  release(new Response('Unavailable',{status:503}));await settle();
  await runtime.input('encoder',-1);
  assert.equal(runtime.get('front-text-2').text,'2/3');
  assert.equal(runtime.logo(),'images/openai.png','A failed check keeps the last confirmed issue');
  await runtime.input('encoder',1);
  assert.equal(runtime.get('front-text-2').text,'3/3');
  assert.equal(runtime.logo(),'images/anthropic.png');
  assert.equal(calls.length,2,'Wheel input must only read cached state');
});

test('a single affected provider has no counter and recovery leaves the summary wheel idle',async()=>{
  const saved=edit(cached(60000),'github',current=>{current.level=1;current.incidents=1;});
  const runtime=app(async url=>healthy(url),saved);
  await settle();assert.equal(runtime.get('front-text-0').text,'GitHub');
  assert.equal(runtime.get('front-text-1').text,'1 minor','Keep the issue count visible');
  assert.equal(runtime.get('front-text-2').text,'','One affected provider shows no page');
  assert.equal(runtime.get('back-text-0').text,'UPTIME');
  await runtime.input('ok');assert.ok(runtime.text().includes('ALL UP'));
  assert.equal(runtime.get('front-text-0').text,'UPTIME');
  const before=JSON.stringify([...runtime.elements]);
  await runtime.input('encoder',-1);await runtime.input('encoder',1);
  assert.equal(JSON.stringify([...runtime.elements]),before);
  assert.deepEqual(runtime.errors,[]);
});

test('live checks send the in-memory ETag, keep status on 304, save once per check, and never persist the ETag',async()=>{
  const headers:(string|null)[]=[];
  const remote=async(url:string,options?:RequestInit)=>{
    assert.ok(url.endsWith('/summary.json'));
    const inm=new Headers(options?.headers).get('If-None-Match');
    headers.push(inm);
    if(inm==='W/"live-1"')return {status:304,ok:false,body:{cancel:async()=>{},getReader:()=>assert.fail('304 parsed')}} as unknown as Response;
    return new Response('{"status":{"indicator":"none"},"incidents":[]}',{headers:{ETag:'W/"live-1"'}});
  };
  const onlyGithub={providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))};
  const runtime=app(remote,cached(60000),onlyGithub);
  await settle();
  let writes=0;
  const set=runtime.storage.set.bind(runtime.storage);
  runtime.storage.set=(k:string,v:string)=>{writes++;return set(k,v);};
  await runtime.input('start');
  await runtime.input('ok',undefined,'long');
  assert.equal(writes,1,'One flash write per completed check');
  assert.deepEqual(headers,[null],'The first check after launch has no validator');
  await runtime.input('ok',undefined,'long');
  assert.deepEqual(headers,[null,'W/"live-1"']);
  assert.equal(writes,2,'A 304 still records the new check time');
  const stored=JSON.parse(runtime.storage.get(key('github'))!);
  assert.deepEqual(stored,{current:{level:0,incidents:0,affected:[],checkedAt:cacheTime}});
  await runtime.input('back');await runtime.input('back');await runtime.fire(0);
  const restarted=app(remote,runtime.storage,onlyGithub);
  await settle();await restarted.input('start');await restarted.input('ok',undefined,'long');
  assert.deepEqual(headers,[null,'W/"live-1"',null],'A restart starts without the old ETag');
  assert.deepEqual(runtime.errors,[]);assert.deepEqual(restarted.errors,[]);
});

test('a corrupt demo replay keeps disabled providers excluded and future check times are clamped',async()=>{
  const skewed=edit(cached(60000),'github',current=>{current.checkedAt=cacheTime+24*3600000;});
  skewed.set('demo-v1','{"provider":"unknown","at":0,"summary":{}}');
  const calls:string[]=[];
  const runtime=app(async url=>{calls.push(url);return healthy(url);},skewed,{
    providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}])),
  });
  await settle();
  assert.ok(runtime.text().includes('1 enabled'),'Corrupt demo-v1 must keep disabled providers excluded');
  assert.equal(skewed.has('demo-v1'),true);assert.equal(runtime.storage.has('demo-v1'),false,'The replay is consumed once');
  assert.ok([...runtime.timers.values()].some(t=>t.ms===5*60000),'Future checkedAt must clamp poll due to liveMs');
  assert.deepEqual(calls,[]);
  assert.equal(runtime.errors.length,1);assert.ok(String(runtime.errors[0]).includes('Invalid demo replay'));
});

test('short OK on summary shows front and back refresh indicators until live checks finish',async()=>{
  const saved=cached(60000);
  let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(url.includes('githubstatus'))return new Promise<Response>(resolve=>{release=resolve;});
    return healthy(url);
  },saved,{...DEBUG,providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  assert.equal(refreshLight(runtime),false);
  assert.notEqual(runtime.get('back-rectangle-0').fill_colors[0],WHITE);
  await runtime.input('ok');
  assert.equal(refreshLight(runtime),true,'Summary OK must light the front refresh square immediately');
  const marker=runtime.get('front-rectangle-0');
  assert.deepEqual([marker.x,marker.y,marker.width,marker.height],[68,1,3,3]);
  assert.equal(runtime.get('back-rectangle-0').fill_colors[0],WHITE,'Summary OK must light the back refresh square immediately');
  assert.ok(runtime.text().includes('REFRESHING...'));
  release(reply({status:{indicator:'none'},incidents:[]}));
  await settle();
  assert.equal(refreshLight(runtime),false);
  assert.notEqual(runtime.get('back-rectangle-0').fill_colors[0],WHITE);
  assert.deepEqual(runtime.errors,[]);
});

test('refresh markers stay hidden unless debug mode is enabled',async()=>{
  const saved=cached(60000);
  let release:(r:Response)=>void=()=>{};
  const runtime=app(async url=>{
    if(url.includes('githubstatus'))return new Promise<Response>(resolve=>{release=resolve;});
    return healthy(url);
  },saved,{providers:Object.fromEntries(ALL_IDS.filter(id=>id!=='github').map(id=>[id,{enabled:false}]))});
  await settle();
  await runtime.input('ok');
  assert.ok(runtime.text().includes('REFRESHING...'),'The rear footer still reports the check');
  assert.equal(refreshLight(runtime),false,'No front marker without debug mode');
  assert.notEqual(runtime.get('back-rectangle-0').fill_colors[0],WHITE,'No rear marker without debug mode');
  await runtime.input('start');await runtime.input('ok',undefined,'long');
  assert.ok(runtime.text().includes('REFRESHING...'));assert.equal(refreshLight(runtime),false);
  release(reply({status:{indicator:'none'},incidents:[]}));
  await settle();
  assert.deepEqual(runtime.errors,[]);
});

test('GCP revalidates with Last-Modified in the same session and fetches in full after a restart',async()=>{
  const lm='Tue, 04 Nov 2026 19:00:00 GMT';
  const headers:(string|null)[]=[];
  let cancelled=0;
  const remote=async(url:string,options?:RequestInit)=>{
    assert.equal(url,'https://status.cloud.google.com/incidents.json');
    const ims=new Headers(options?.headers).get('If-Modified-Since');
    headers.push(ims);
    if(ims===lm)return {status:304,ok:false,body:{cancel:async()=>{cancelled++;},getReader:()=>assert.fail('304 parsed')}} as unknown as Response;
    return new Response('[]',{headers:{'Last-Modified':lm}});
  };
  const onlyGcp={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='gcp'}]))};
  const first=app(remote,edit(cached(60000),'gcp',current=>{current.checkedAt=cacheTime-10*60000;}),onlyGcp);
  await settle();
  assert.deepEqual(headers,[null]);
  assert.deepEqual(Object.keys(JSON.parse(first.storage.get(key('gcp'))!)),['current'],'The validator stays in memory');
  await first.input('start');await first.input('ok',undefined,'long');
  assert.deepEqual(headers,[null,lm]);assert.equal(cancelled,1);
  await first.input('back');await first.input('back');await first.fire(0);
  const second=app(remote,edit(new Map(first.storage),'gcp',current=>{current.checkedAt=cacheTime-10*60000;}),onlyGcp);
  await settle();
  assert.deepEqual(headers,[null,lm,null]);
  assert.deepEqual(first.errors,[]);assert.deepEqual(second.errors,[]);
});

test('AWS ignore_middle_east invalidates unfiltered cache on startup and filters Bahrain/UAE by default',async()=>{
  const calls:string[]=[];
  const oldUnfiltered=new Map([[key('aws'),JSON.stringify({
    current:{level:2,incidents:2,affected:[{name:'UAE',startedAt:0}],checkedAt:cacheTime-60000},
  })]]);
  const onlyAws={providers:Object.fromEntries(ALL_IDS.map(id=>[id,{enabled:id==='aws'}]))};
  const runtime=app(async url=>{
    calls.push(url);
    if(url.endsWith('/currentevents'))return reply([{date:String(Math.floor(cacheTime/1000)),region_name:'UAE',status:'3',service:'multipleservices-me-central-1',service_name:'Multiple services',summary:'Region Availability'}]);
    return reply([]);
  },oldUnfiltered,onlyAws);
  await settle();
  assert.deepEqual(calls,['https://health.aws.amazon.com/public/currentevents'],'An unfiltered cache must trigger an immediate live check');
  const saved=JSON.parse(runtime.storage.get(key('aws'))!);
  assert.equal(saved.cfg,'no-me');
  assert.equal(saved.current.level,0);
  assert.equal(saved.current.incidents,0);
  assert.deepEqual(runtime.errors,[]);
});
