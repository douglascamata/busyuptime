import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readIncidents} from '../src/incidents.ts';
import {fetchOpenAI} from '../src/openai.ts';
import {fetchGCP} from '../src/gcp.ts';

const now=Date.parse('2026-11-04T20:00:00Z');
const url='https://status.example.test/api/v2/incidents.json';
const tag='W/"original"';
const incident={id:'one',name:'Issue',impact:'major',status:'investigating',started_at:'2026-11-03T22:00:00Z',resolved_at:null,components:[{name:'API'}]};
const body=JSON.stringify({incidents:[incident]});
const sent=(init?:RequestInit,name='If-None-Match')=>new Headers(init?.headers).get(name);
// Firmware exposes a cancellable body even for 304. Reading it is unnecessary.
const unchanged=(cancel:()=>void)=>({status:304,ok:false,body:{cancel:async()=>cancel(),getReader:()=>assert.fail('304 must not enter the parser')}} as unknown as Response);

test('a complete incident list returns its ETag; 304 returns unchanged without parsing',async()=>{
  const original=globalThis.fetch;const headers:(string|null)[]=[];let cancelled=0;
  globalThis.fetch=async(_input,init)=>{
    headers.push(sent(init));
    return headers.length===1?new Response(body,{headers:{ETag:tag}}):unchanged(()=>cancelled++);
  };
  try {
    const first=await readIncidents(url,now,()=>false);
    assert.equal(first.etag,tag);assert.deepEqual(first.incidents.map(i=>i.id),['one']);
    const second=await readIncidents(url,now+60000,()=>false,first.etag);
    assert.deepEqual(second,{incidents:[],unchanged:true,etag:tag});assert.equal(cancelled,1);
    assert.deepEqual(headers,[null,tag]);
  } finally {globalThis.fetch=original;}
});

test('a changed list replaces the validator; absent ETags clear it',async()=>{
  const original=globalThis.fetch;let calls=0;
  globalThis.fetch=async(_input,init)=>{
    assert.equal(sent(init),calls===0?tag:'"new"');calls++;
    return new Response(body,{headers:calls===1?{ETag:'"new"'}:{}});
  };
  try {
    const fresh=await readIncidents(url,now,()=>false,tag);
    assert.equal(fresh.etag,'"new"');assert.equal(fresh.unchanged,undefined);
    assert.equal((await readIncidents(url,now,()=>false,fresh.etag)).etag,undefined);
  } finally {globalThis.fetch=original;}
});

test('a truncated list yields no validator; its immediate retries resend the same one',async()=>{
  const original=globalThis.fetch;const headers:(string|null)[]=[];
  globalThis.fetch=async(_input,init)=>{
    headers.push(sent(init));
    return new Response(headers.length<=3?body.slice(0,-2):body,{headers:{ETag:'"new"'}});
  };
  try {
    await assert.rejects(readIncidents(url,now,()=>false,tag),/Incomplete incidents/);
    assert.deepEqual(headers,[tag,tag,tag]);
    const recovered=await readIncidents(url,now,()=>false,tag);
    assert.equal(recovered.etag,'"new"');assert.deepEqual(headers,[tag,tag,tag,tag]);
  } finally {globalThis.fetch=original;}
});

test('a validator is sent on any day: an open incident needs no full reload after midnight',async()=>{
  const original=globalThis.fetch;const headers:(string|null)[]=[];
  globalThis.fetch=async(_input,init)=>{headers.push(sent(init));return unchanged(()=>{});};
  try {
    const tomorrow=await readIncidents(url,now+86400000,()=>false,tag);
    assert.deepEqual(tomorrow,{incidents:[],unchanged:true,etag:tag});
    assert.deepEqual(headers,[tag]);
  } finally {globalThis.fetch=original;}
});

test('OpenAI returns unchanged on a 304 incident list without reading the Atom feed',async()=>{
  const original=globalThis.fetch;const paths:string[]=[];const headers:(string|null)[]=[];
  globalThis.fetch=async(input,init)=>{
    const path=new URL(String(input)).pathname;paths.push(path);headers.push(sent(init));
    if(path.endsWith('status.json'))return new Response('{"status":{"indicator":"major"}}');
    if(path.endsWith('incidents.json'))return unchanged(()=>{});
    return assert.fail('An unchanged list must not fetch the feed');
  };
  try {
    assert.deepEqual(await fetchOpenAI('https://status.openai.com',now,()=>false,tag),{unchanged:true,etag:tag});
    assert.deepEqual(paths,['/api/v2/status.json','/api/v2/incidents.json']);
    assert.deepEqual(headers,[null,tag]);
  } finally {globalThis.fetch=original;}
});

test('GCP sends a passed validator regardless of day, as If-None-Match for ETags and If-Modified-Since otherwise',async()=>{
  const original=globalThis.fetch;const sentHeaders:[string|null,string|null][]=[];
  globalThis.fetch=async(_input,init)=>{
    sentHeaders.push([sent(init),sent(init,'If-Modified-Since')]);
    return unchanged(()=>{});
  };
  const lm='Tue, 03 Nov 2026 00:04:22 GMT';
  try {
    for(const validator of [lm,'"g-1"','W/"g-2"']) {
      assert.deepEqual(await fetchGCP('https://status.cloud.google.com',now+86400000,()=>false,validator),{unchanged:true,etag:validator});
    }
    globalThis.fetch=async(_input,init)=>{sentHeaders.push([sent(init),sent(init,'If-Modified-Since')]);return new Response('[]');};
    assert.equal((await fetchGCP('https://status.cloud.google.com',now,()=>false)).summary!.status.indicator,'none');
    assert.deepEqual(sentHeaders,[[null,lm],['"g-1"',null],['W/"g-2"',null],[null,null]]);
  } finally {globalThis.fetch=original;}
});
