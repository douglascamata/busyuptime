import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startDemo, type DemoSeed} from '../script/daily_demo.ts';
import {utcDay} from '../src/status.ts';

const at=Date.parse('2026-11-05T12:00:00Z');
const seed:DemoSeed={at,providers:['github','openai','anthropic'].map((id,i)=>({
  id,name:id,history:{firstDay:utcDay(at)-38,days:Array.from({length:39},(_,day)=>day===i?2:0)},
}))};

function harness(block=false) {
  const platform=globalThis as any;
  const saved=Object.fromEntries(['fetch','listen','setTimeout','clearTimeout','console'].map(k=>[k,platform[k]]));
  const timers=new Map<number,{callback:()=>void;ms:number}>();let serial=0;
  const elements=new Map<string,any>();const errors:string[]=[];
  let input=(event:any)=>{};let detached=false;let requests=0;let release=()=>{};
  platform.console={...console,error:(error:unknown)=>errors.push(String(error))};
  platform.setTimeout=(callback:()=>void,ms:number)=>{timers.set(++serial,{callback,ms});return serial;};
  platform.clearTimeout=(id:number)=>timers.delete(id);
  platform.listen=(_type:string,handler:typeof input)=>{input=handler;return()=>{detached=true;};};
  platform.fetch=async(url:string,init:RequestInit)=>{
    assert.equal(url,'http://localhost/api/display/draw','Demo must not poll providers');
    requests++;
    if(block&&requests===1)await new Promise<void>(resolve=>{release=resolve;});
    const body=init.body as string;assert.ok(Buffer.byteLength(body)<4096);
    const frame=JSON.parse(body);assert.equal(frame.application_name,'io.github.douglascamata.uptime.design-demo');
    for(const e of frame.elements){const old=elements.get(e.id);if(old)assert.equal(old.type,e.type);elements.set(e.id,e);}
    return new Response('{}');
  };
  const settle=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
  return {
    elements,timers,errors,settle,
    input:async(key:string,action='short',delta=1)=>{input({key,action,delta});await settle();},
    fire:async(ms:number)=>{const entry=[...timers].find(([,t])=>t.ms===ms);assert.ok(entry);timers.delete(entry[0]);entry[1].callback();await settle();},
    release:async()=>{release();await settle();},
    get detached(){return detached;},get requests(){return requests;},
    restore:()=>Object.assign(platform,saved),
  };
}

test('daily demo cycles providers, pulses refresh, supports wheel and pause, and quits cleanly',async()=>{
  const h=harness();const before=JSON.stringify(seed);
  const logo=()=>h.elements.get('front-image-0').path;
  const blue=()=>h.elements.get('front-rectangle-1').fill_colors[0]==='#409CFFFF';
  try {
    startDemo(seed);await h.settle();
    assert.equal(h.elements.size,18);assert.equal(logo(),'images/github.png');assert.equal(blue(),true);
    const indicator=h.elements.get('front-rectangle-1');
    assert.deepEqual([indicator.x,indicator.y,indicator.width,indicator.height],[69,2,3,3]);
    const panel=h.elements.get('front-rectangle-0');
    for(const id of ['front-image-0','front-xpmbitmap-0','front-rectangle-1']) {
      assert.ok(h.elements.get(id).z_index>panel.z_index,'Panel must not cover its foreground');
    }
    await h.fire(2000);assert.equal(blue(),false);assert.equal(logo(),'images/github.png');
    await h.fire(2000);assert.equal(blue(),true);assert.equal(logo(),'images/openai.png');
    await h.input('encoder','',-1);assert.equal(logo(),'images/github.png');
    await h.input('encoder','',-1);assert.equal(logo(),'images/anthropic.png');
    await h.input('ok');assert.equal(h.elements.get('back-text-2').text,'OK: play');
    await h.fire(2000);assert.equal(blue(),false);assert.equal(h.timers.size,0);
    await h.input('ok','long');assert.equal(blue(),true);
    await h.fire(2000);assert.equal(blue(),false);assert.equal(h.timers.size,0);
    await h.input('back');await h.input('encoder');await h.fire(0);
    assert.equal(h.detached,true);assert.equal(h.timers.size,0);
    assert.deepEqual(h.errors,[]);assert.equal(JSON.stringify(seed),before);
  } finally {h.restore();}
});

test('daily demo coalesces input during a slow draw and starts no request after quit',async()=>{
  const h=harness(true);
  try {
    startDemo(seed);await h.settle();
    await h.input('encoder');await h.input('encoder');
    assert.equal(h.requests,1);
    await h.input('back');await h.fire(0);await h.release();
    assert.equal(h.requests,1);assert.equal(h.detached,true);assert.equal(h.timers.size,0);
    assert.deepEqual(h.errors,[]);
  } finally {h.restore();}
});
