import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fetchHistory} from '../src/statuspage.ts';
import {applySummary, mergeHistory, utcDay, type History} from '../src/status.ts';

const now=Date.parse('2026-11-04T20:00:00Z');
const base='https://status.example.test';
const tag='W/"original"';
const incident={id:'one',name:'Issue',impact:'major',status:'resolved',started_at:'2026-11-03T22:00:00Z',resolved_at:'2026-11-04T01:00:00Z',components:[]};
const body=JSON.stringify({incidents:[incident]});
const cached=():History=>({firstDay:utcDay(now)-38,days:Array(39).fill(0),etag:tag});
const sent=(init?:RequestInit)=>new Headers(init?.headers).get('If-None-Match');
// Firmware exposes a cancellable body even for 304. Reading it is unnecessary.
const unchanged=(cancel:()=>void)=>({status:304,ok:false,body:{cancel:async()=>cancel(),getReader:()=>assert.fail('304 must not enter the parser')}} as unknown as Response);

test('complete history records its ETag; 304 reuses the exact cached chart without parsing',async()=>{
  const original=globalThis.fetch;const headers:(string|null)[]=[];let cancelled=0;
  globalThis.fetch=async(_input,init)=>{
    headers.push(sent(init));
    return headers.length===1?new Response(body,{headers:{ETag:tag}}):unchanged(()=>cancelled++);
  };
  try {
    const first=await fetchHistory(base,now,()=>false);
    assert.equal(first.etag,tag);assert.deepEqual(first.days.slice(-2),[2,2]);
    const second=await fetchHistory(base,now+60000,()=>false,first);
    assert.equal(second,first);assert.equal(cancelled,1);
    assert.deepEqual(headers,[null,tag]);
  } finally {globalThis.fetch=original;}
});

test('changed history replaces the validator only after a complete response; absent ETags clear it',async()=>{
  const original=globalThis.fetch;const old=cached();const before=JSON.stringify(old);let calls=0;
  globalThis.fetch=async(_input,init)=>{
    assert.equal(sent(init),calls===0?tag:'"new"');calls++;
    return new Response(body,{headers:calls===1?{ETag:'"new"'}:{}});
  };
  try {
    const fresh=await fetchHistory(base,now,()=>false,old);
    assert.equal(fresh.etag,'"new"');assert.deepEqual(fresh.days.slice(-2),[2,2]);
    assert.equal(JSON.stringify(old),before);
    assert.equal((await fetchHistory(base,now,()=>false,fresh)).etag,undefined);
  } finally {globalThis.fetch=original;}
});

test('truncated history cannot poison the cached ETag, including its immediate retry',async()=>{
  const original=globalThis.fetch;const old=cached();const before=JSON.stringify(old);const headers:(string|null)[]=[];
  globalThis.fetch=async(_input,init)=>{
    headers.push(sent(init));
    return new Response(headers.length<=2?body.slice(0,-2):body,{headers:{ETag:'"new"'}});
  };
  try {
    await assert.rejects(fetchHistory(base,now,()=>false,old),/Incomplete incidents/);
    assert.equal(JSON.stringify(old),before);assert.deepEqual(headers,[tag,tag]);
    const recovered=await fetchHistory(base,now,()=>false,old);
    assert.equal(recovered.etag,'"new"');assert.deepEqual(headers,[tag,tag,tag]);
  } finally {globalThis.fetch=original;}
});

test('a new UTC day requires full history so an unchanged open incident extends into today',async()=>{
  const original=globalThis.fetch;const tomorrow=now+86400000;
  globalThis.fetch=async(_input,init)=>{
    assert.equal(sent(init),null);
    return new Response(JSON.stringify({incidents:[{...incident,status:'investigating',resolved_at:null}]}),{headers:{ETag:tag}});
  };
  try {
    const fresh=await fetchHistory(base,tomorrow,()=>false,cached());
    assert.equal(fresh.firstDay,utcDay(tomorrow)-38);
    assert.deepEqual(fresh.days.slice(-3),[2,2,2]);assert.equal(fresh.etag,tag);
  } finally {globalThis.fetch=original;}
});

test('live observations preserve same-day validators; rolling or crossing midnight clears them',()=>{
  const old=cached();
  const healthy={status:{indicator:'none'},incidents:[]};
  assert.equal(applySummary(healthy,old,now).history.etag,tag);
  assert.equal(mergeHistory(old,old,now).etag,tag);
  assert.equal(applySummary(healthy,old,now+86400000).history.etag,undefined);
  assert.equal(mergeHistory(old,old,now+86400000).etag,undefined,'A request finishing after midnight must not carry yesterday’s validator into today');
});
