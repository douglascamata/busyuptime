import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fetchSummary, fetchHistory} from '../src/statuspage.ts';
import {stream, conditionalFetch} from '../src/transport.ts';

function reply(value: string): Response { return new Response(value); }

test('conditional GET releases a 304 before returning control to its caller', async () => {
  const original=globalThis.fetch;
  const tag='W/"saved"';
  let released=false;
  globalThis.fetch=async(input,init)=>{
    assert.equal(input,'https://status.example.test/feed');
    assert.equal(new Headers(init?.headers).get('If-None-Match'),tag);
    return {status:304,body:{
      cancel:async()=>{await new Promise(resolve=>setImmediate(resolve));released=true;},
      getReader:()=>assert.fail('An unchanged response must not be read'),
    }} as unknown as Response;
  };
  try {
    const result=await conditionalFetch('https://status.example.test/feed',tag);
    assert.equal(released,true);
    assert.deepEqual(result,{unchanged:true,etag:tag});
  } finally {globalThis.fetch=original;}
});

test('conditional GET leaves full responses readable and retains no ETag between calls', async () => {
  const original=globalThis.fetch;
  const headers:(string|null)[]=[];
  let response:Response;
  globalThis.fetch=async(_input,init)=>{
    headers.push(new Headers(init?.headers).get('If-None-Match'));
    return response=new Response('caller-owned body',{headers:{ETag:'"new"'}});
  };
  try {
    for(const tag of ['"old"',undefined]) {
      const result=await conditionalFetch('https://status.example.test/feed',tag);
      assert.equal(result.unchanged,false);
      if(result.unchanged)throw new Error('Expected a full response');
      assert.equal(result.response,response!);
      assert.equal(result.response.bodyUsed,false);
      assert.equal(result.response.body!.locked,false);
      assert.equal(await result.response.text(),'caller-owned body');
    }
    assert.deepEqual(headers,['"old"',null]);
  } finally {globalThis.fetch=original;}
});

test('conditional GET leaves HTTP errors to callers and does not retry network failures', async () => {
  const original=globalThis.fetch;
  const response=new Response('Service unavailable',{status:503});
  const failure=new Error('Network failed');
  let calls=0;
  globalThis.fetch=async()=>{if(++calls===1)return response;throw failure;};
  try {
    const result=await conditionalFetch('https://status.example.test/feed','"saved"');
    assert.equal(result.unchanged,false);
    if(result.unchanged)throw new Error('Expected an error response');
    assert.equal(result.response,response);
    assert.equal(await result.response.text(),'Service unavailable');
    await assert.rejects(conditionalFetch('https://status.example.test/feed','"saved"'),error=>error===failure);
    assert.equal(calls,2);
  } finally {globalThis.fetch=original;}
});

test('native reader errors carried in a done result cannot become a successful refresh', async () => {
  const original = globalThis.fetch;
  let cancelled = false;
  globalThis.fetch = async () => ({ok:true, body:{getReader:()=>({
    read:async()=>({done:true,value:'Incomplete response body'}),
    cancel:async()=>{cancelled=true;},
  })}} as unknown as Response);
  try {
    await assert.rejects(stream('https://status.openai.com',()=>{},()=>false), /Incomplete response body/);
    assert.equal(cancelled,true);
  } finally {globalThis.fetch=original;}
});

test('large remote responses stop at the budget and close their stream', async () => {
  let cancelled = false;
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(512))); },
    cancel() { cancelled = true; },
  }));
  try {
    await assert.rejects(fetchSummary('https://www.githubstatus.com', Date.now(), () => false), /memory budget/);
    assert.equal(cancelled, true);
  } finally { globalThis.fetch = original; }
});

test('live status calls are sequential and do not fetch historical JSON', async () => {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async input => {
    calls.push(String(input));
    return reply(calls.length === 1 ? '{"status":{"indicator":"minor"}}' : '{"incidents":[]}');
  };
  try {
    assert.deepEqual(await fetchSummary('https://www.githubstatus.com', Date.now(), () => false), {summary:{status:{indicator:'minor'},incidents:[]},history:undefined});
    assert.deepEqual(calls.map(url=>new URL(url).pathname), ['/api/v2/status.json','/api/v2/incidents/unresolved.json']);
  } finally { globalThis.fetch = original; }
});

test('quitting does not start another network request', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Request after quit'); };
  try {
    await assert.rejects(fetchHistory('https://www.githubstatus.com', Date.now(), () => true), /Stopped/);
  } finally { globalThis.fetch = original; }
});

test('an incomplete unresolved list retries without repeating the completed status request', async () => {
  const original=globalThis.fetch;
  const calls:string[]=[];
  let lists=0;
  globalThis.fetch=async input=>{
    const path=new URL(String(input)).pathname;calls.push(path);
    if(path.endsWith('status.json'))return reply('{"status":{"indicator":"minor"}}');
    return reply(++lists===1 ? '{"incidents":[' : '{"incidents":[]}');
  };
  try {
    const result=await fetchSummary('https://www.githubstatus.com',Date.now(),()=>false);
    assert.equal(result.summary.status.indicator,'minor');
    assert.deepEqual(result.summary.incidents,[]);
    assert.deepEqual(calls,['/api/v2/status.json','/api/v2/incidents/unresolved.json','/api/v2/incidents/unresolved.json']);
  } finally {globalThis.fetch=original;}
});
