import assert from 'node:assert/strict';
import {test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';

const code = execFileSync('tar',['-xOf','dist/app.douglas.uptime.tgz','app.douglas.uptime/scripts/main.js'],{encoding:'utf8'});

test('compiled app handles navigation, failure, backoff, and quit without blanking the display', async () => {
  assert.ok(Buffer.byteLength(code) <= 250 * 1024, 'Compiled script exceeds the firmware limit of 250 KiB');
  assert.doesNotMatch(code, /busy_regular_|registerFontMaps|AbortController|openapi-fetch/, 'Heavy or unsupported runtime code entered the device bundle');
  let listener: (event: object) => void = () => {};
  const timers = new Map<number,{callback:()=>void;ms:number}>();
  let timerId = 0;
  let offline = false;
  let detached = false;
  const elements = new Map<string, Record<string,unknown>>();
  const requests: string[] = [];
  let blanked = false;
  const errors: string[] = [];
  const feed = '{"incidents":[]}';
  const context = {
    console:{error:(s:string)=>errors.push(s)},
    localStorage:{getItem:()=>null,setItem:()=>{}},
    listen:(_type:string,cb:typeof listener)=>{listener=cb;return ()=>{detached=true;}},
    setInterval:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    setTimeout:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    clearInterval:(id:number)=>timers.delete(id),clearTimeout:(id:number)=>timers.delete(id),
    fetch:async (url:string,options?:{method:string;body:string}) => {
      requests.push(url);
      if (url.includes('/apps/settings?')) return new Response('{"version":1,"values":{"provider_display":"logo"}}');
      if (url.startsWith('http://localhost')) {
        const body = JSON.parse(options!.body);
        if (options!.method === 'DELETE') {
          body.element_ids.forEach((id:string)=>elements.delete(id));
          if (!elements.size) blanked=true;
        } else {
          assert.ok(Buffer.byteLength(options!.body) < 4096, 'Display payload exceeded 4 KB');
          body.elements.forEach((element:Record<string,unknown>)=>{
            const old=elements.get(element.id as string);
            if(old) assert.equal(element.type,old.type,'Firmware rejects type changes for an existing ID');
            elements.set(element.id as string,element);
          });
        }
        return new Response('{"result":"OK"}');
      }
      if (offline) throw new Error('DNS timeout');
      if (url.endsWith('.txt')) return new Response('',{headers:{'content-length':'0'}});
      if (url.endsWith('/summary.json')) return new Response('{"status":{"indicator":"none"},"incidents":[]}');
      if (url.endsWith('/status.json')) return new Response('{"status":{"indicator":"none"}}');
      if (url.endsWith('/public/currentevents') || url.endsWith('/public/events') || url.includes('cloud.google.com')) return new Response('[]');
      if (url.endsWith('/status/feed/')) return new Response('<rss><channel></channel></rss>');
      if (url.endsWith('/statushistoryapi/')) return new Response('<input type="hidden" class="wa-historyResult-count" value="0" />');
      return new Response(feed);
    },
  };
  const settle = async () => { for(let i=0;i<80;i++) {
    for(const [id,timer] of timers) if(timer.ms===1){timers.delete(id);timer.callback();}
    await new Promise(resolve=>setImmediate(resolve));
  } };
  runInNewContext(code,context);
  await settle();
  assert.ok([...elements.values()].some(e=>e.text==='ALL UP'));
  for(let i=0;i<100;i++) {listener({key:'start',action:'short'});await settle();assert.equal(elements.size,18);}
  assert.equal(blanked,false);
  assert.ok([...elements.values()].some(e=>e.text==='ALL UP'));
  offline=true;
  listener({key:'ok',action:'short'});
  await settle();
  assert.ok([...elements.values()].some(e=>e.text==='ALL UP'),'A failed check keeps the last status');
  assert.ok([...timers.values()].some(timer=>timer.ms>=29_900 && timer.ms<=30_000),'Failed polls must back off');
  listener({key:'back',action:'short'});
  await settle();
  for (const [id,timer] of timers) if(timer.ms===0) {timers.delete(id);timer.callback();}
  assert.equal(detached,true);
  assert.equal(timers.size,0,'No timers can outlive quit');
  assert.ok(errors.some(error=>error.includes('DNS timeout')));
  assert.equal(errors.length,8,'No display error may be hidden by the app');
  assert.ok(requests.some(url=>url.endsWith('/incidents.json')));
});

test('demo cards support auto advance, wheel focus, both exit buttons, and clean restart', async () => {
  const source = JSON.parse(readFileSync(new URL('./fixtures/github-2026-11-04.json', import.meta.url), 'utf8'));
  const savedHistory = JSON.stringify({firstDay: Math.floor(Date.now()/86_400_000), days:[0]});
  const storage = new Map([
    ['history-v1', savedHistory],
    ['demo-v1', JSON.stringify({provider:'github',at:Date.parse(source.captured_at),summary:{status:{indicator:'none'},incidents:source.incidents}})],
  ]);
  let timerId = 0;
  const timers = new Map<number,{callback:()=>void;ms:number}>();
  let listener = (_event: object) => {};
  const frames: {elements:Record<string,unknown>[]}[] = [];
  const elements = new Map<string,Record<string,unknown>>();
  const errors: unknown[] = [];
  let liveRequests = 0;
  const context = {
    console:{error:(error:unknown)=>errors.push(error)},
    localStorage:{getItem:(key:string)=>storage.get(key) ?? null,removeItem:(key:string)=>storage.delete(key),setItem:(key:string,value:string)=>storage.set(key,value)},
    listen:(_type:string,cb:typeof listener)=>{listener=cb;return ()=>{};},
    setInterval:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    setTimeout:(callback:()=>void,ms:number)=>{timers.set(++timerId,{callback,ms});return timerId;},
    clearInterval:(id:number)=>timers.delete(id),clearTimeout:(id:number)=>timers.delete(id),
    fetch:async (url:string,options?:{body:string})=>{
      if(url.includes('/apps/settings?')) return new Response('{"version":1,"values":{"provider_display":"logo"}}');
      if(url.startsWith('http://localhost')) {
        assert.ok(Buffer.byteLength(options!.body)<4096);
        frames.push(JSON.parse(options!.body));
        for(const element of frames.at(-1)!.elements) elements.set(element.id as string,element);
        return new Response('{}');
      }
      liveRequests++;
      if (url.endsWith('.txt')) return new Response('',{headers:{'content-length':'0'}});
      if(url.endsWith('/summary.json'))return new Response('{"status":{"indicator":"none"},"incidents":[]}');
      if(url.endsWith('/status.json'))return new Response('{"status":{"indicator":"none"}}');
      if(url.endsWith('/public/currentevents') || url.endsWith('/public/events') || url.includes('cloud.google.com')) return new Response('[]');
      if(url.endsWith('/status/feed/')) return new Response('<rss><channel></channel></rss>');
      if(url.endsWith('/statushistoryapi/')) return new Response('<input type="hidden" class="wa-historyResult-count" value="0" />');
      return new Response('{"incidents":[]}');
    },
  };
  const settle = async()=>{for(let i=0;i<80;i++){
    for(const [id,timer] of timers) if(timer.ms===1){timers.delete(id);timer.callback();}
    await new Promise(resolve=>setImmediate(resolve));
  }};
  const input = async(key:string,delta?:number,action='short')=>{
    // Firmware's canvas input handler clears all widgets on short Back.
    if(key==='back')elements.clear();
    listener({key,action,delta});await settle();
  };
  const fire = async(ms:number)=>{
    const entry=[...timers].find(([,timer])=>timer.ms===ms);
    assert.ok(entry,`Expected a ${ms} ms timer`);
    timers.delete(entry[0]);entry[1].callback();await settle();
  };
  const hasAutoTimer=()=>[...timers.values()].some(timer=>timer.ms===4000);
  const name=()=>elements.get('front-text-1')?.text;
  runInNewContext(code,context);
  await settle();
  assert.equal(storage.has('demo-v1'),false);
  assert.equal(storage.get('history-v1'),savedHistory);
  await input('ok',undefined,'long');
  assert.equal(liveRequests,0,'Holding OK must not fetch during demo replay');
  assert.equal(frames.length,2); // Settings-loading frame, then the replay.
  assert.equal(frames[0].elements.length,18);
  assert.ok(frames[1].elements.some(e=>e.text==='DEMO'));
  assert.equal(name(),'Actions');
  await input('encoder',1);
  assert.equal(frames.length,2,'Wheel must select providers outside card browsing');
  await fire(4000);
  assert.equal(name(),'Webhooks');
  await input('ok');
  assert.equal(hasAutoTimer(),false,'Browsing must pause automatic changes');
  const bar=()=>elements.get('front-xpmbitmap-0')?.data.split('\n').slice(11).map((row:string)=>row[0]).join('');
  assert.ok(bar().startsWith('w.')&&bar().endsWith('.w'),'Browsing adds white end caps to the card bar');
  await input('encoder',1);assert.equal(name(),'Actions');
  await input('encoder',1);assert.equal(name(),'Pages');
  await input('encoder',-1);assert.equal(name(),'Actions');
  await input('back');
  assert.equal(elements.size,18,'Back must restore every widget cleared by firmware');
  assert.equal(name(),'Actions','First Back must leave browsing without leaving history');
  assert.ok(bar().startsWith('..')&&bar().endsWith('..'),'Leaving browsing removes the end caps');
  assert.ok(hasAutoTimer());
  await input('encoder',1);assert.equal(name(),'Actions');
  await input('ok');await input('encoder',-1);assert.equal(name(),'Webhooks');
  await input('ok');assert.ok(hasAutoTimer(),'OK must also leave browsing');
  await input('ok');
  await input('encoder',-1);assert.equal(name(),'Actions');
  await input('encoder',-1);assert.equal(name(),'Copilot','Wheel must wrap at the first card');
  await input('encoder',1);assert.equal(name(),'Actions');
  await input('start');
  assert.ok(frames.at(-1)!.elements.some(e=>e.text==='UPTIME DEMO'));
  assert.equal(hasAutoTimer(),false,'No card timer on summary');
  assert.equal(storage.get('history-v1'),savedHistory);
  await input('back');await fire(0);
  assert.equal(timers.size,0,'No card or freshness timer may outlive quit');
  runInNewContext(code,context);
  await settle();
  assert.ok(liveRequests>=2,'Restart must return to live polling');
  assert.ok(frames.at(-1)!.elements.some(e=>e.text==='ALL UP'));
  assert.deepEqual(errors,[]);
});
