import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fetchFutbol } from '../src/futbol.ts';
import { providers, normalize } from '../src/providers.ts';
import { applySummary, dailyDots } from '../src/status.ts';
import { screenElements } from '../src/screens.ts';
import { IncompleteResponse } from '../src/transport.ts';

const now = Date.parse('2026-11-04T22:00:00Z');
const captured = readFileSync(new URL('./fixtures/blocked-any.txt', import.meta.url), 'utf8');
function response(text: string, size = 256, length = text.length) {
  let offset = 0;
  return new Response(new ReadableStream({pull(controller) {
    if (offset === text.length) { controller.close(); return; }
    controller.enqueue(new TextEncoder().encode(text.slice(offset, offset + size)));
    offset = Math.min(text.length, offset + size);
  }}), {headers:{'content-length':String(length)}});
}

test('football reads the real all-operator list at every chunk boundary, without invented incidents', async () => {
  const original = globalThis.fetch;
  const provider = providers.find(p => p.id === 'futbol')!;
  try {
    for (let size = 1; size <= captured.length; size++) {
      globalThis.fetch = async input => {
        assert.equal(String(input), 'https://hayahora.futbol/estado/blocked-any.txt');
        return response(captured, size);
      };
      const result = await provider.read(provider.base, now, () => false);
      const {current, history} = applySummary(normalize(provider, result.summary!), null, now);
      assert.equal(current.level, 2);assert.equal(current.incidents, 1);
      assert.deepEqual(current.affected, [], 'The feed has no incident times');
      assert.deepEqual(dailyDots(history, now), [...Array(38).fill(-1), 2]);
      const frame = screenElements(provider, current, history, false, 'ISSUES', now);
      assert.ok(frame.some(e => e.type === 'text' && e.text === '1 IP'));
      assert.ok(frame.some(e => e.type === 'image' && e.path === 'images/futbol.png'));
    }
  } finally { globalThis.fetch = original; }
});

test('empty list clears current status, preserves observed blocked days, and leaves gaps unknown', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => response(captured);
    const blocked = applySummary((await fetchFutbol('x', now, () => false)).summary!, null, now);
    globalThis.fetch = async () => response('');
    const clear = (await fetchFutbol('x', now, () => false)).summary!;
    assert.equal(clear.count, 0);assert.equal(clear.status.indicator, 'none');
    const recovered = applySummary(clear, blocked.history, now);
    assert.equal(recovered.current.level, 0);assert.equal(recovered.current.incidents, 0);
    assert.equal(dailyDots(recovered.history, now).at(-1), 2);
    const later = now + 3 * 86400000;
    assert.deepEqual(dailyDots(applySummary(clear, recovered.history, later).history, later).slice(-4), [2,-1,-1,0]);
  } finally { globalThis.fetch = original; }
});

test('football history shows the live IP count with its alert, but never presents stale counts as current', () => {
  const provider = providers.find(p => p.id === 'futbol')!;
  for (const [count, left] of [[1, 14], [2, 12], [5000, 6], [10000, 4], [9999999, 0]]) {
    const {current, history} = applySummary({count, status:{indicator:'major'}, incidents:[]}, null, now);
    const frame = screenElements(provider, current, history, true, 'ISSUES', now);
    assert.ok(frame.some(e => e.display === 'front' && e.type === 'text' && e.text === '!' && e.font === 'tiny' && e.color === '#FF4040FF' && e.x === left && e.y === 1));
    assert.ok(frame.some(e => e.display === 'front' && e.type === 'text' && e.text === `${count} IP${count === 1 ? '' : 's'}` && e.color === '#D6DEE4FF' && e.x === left + 5 && e.y === 1 && !e.align));
    assert.ok(!frame.some(e => e.display === 'front' && e.type === 'image' && e.path.startsWith('images/alert-')));
    // Old counts stay visible and gain the amber stale dot.
    const stale = screenElements(provider, current, history, true, 'ISSUES', now, false, 0, false, 1, false, false, '', false, true);
    assert.ok(stale.some(e => e.display === 'front' && e.type === 'text' && e.text.includes('IP')));
    assert.ok(stale.some(e => e.display === 'front' && e.type === 'rectangle' && e.fill_colors?.[0] === '#FFB000FF'));
  }
  const {current, history} = applySummary({count:0, status:{indicator:'none'}, incidents:[]}, null, now);
  assert.ok(screenElements(provider, current, history, true, 'ALL UP', now).some(e => e.type === 'text' && e.text === 'ALL UP'));
});

test('large IP counts use a separate unit line above history without becoming incident cards', () => {
  const provider = providers.find(p => p.id === 'futbol')!;
  for (const count of [10000000, 81290312]) {
    const {current, history} = applySummary({count, status:{indicator:'major'}, incidents:[]}, null, now);
    const frame = screenElements(provider, current, history, true, 'ISSUES', now);
    const front = frame.filter(e => e.display === 'front');
    assert.ok(front.some(e => e.type === 'text' && e.text === '!' && e.color === '#FF4040FF' && e.x === 6 && e.y === 1));
    assert.ok(front.some(e => e.type === 'text' && e.text === String(count) && e.color === '#D6DEE4FF' && e.x === 11 && e.y === 1 && !e.align));
    assert.ok(front.some(e => e.type === 'text' && e.text === 'IPs' && e.x === 24 && e.y === 7 && e.align === 'top_mid'));
    assert.ok(front.some(e => e.type === 'xpmbitmap' && e.y === 12));
    assert.ok(!front.some(e => e.type === 'image' && e.path.startsWith('images/alert-')));
    assert.deepEqual(current.affected, []);
  }
});

test('sparse Futbol history is centered across the full left panel for odd and even day counts', () => {
  const provider = providers.find(p => p.id === 'futbol')!;
  const {current, history} = applySummary({count:1, status:{indicator:'major'}, incidents:[]}, null, now);
  for (const known of [1, 2, 3, 38, 39]) {
    history.days = [...Array(39-known).fill(-1), ...Array(known).fill(2)];
    const frame = screenElements(provider, current, history, true, 'ISSUES', now);
    const chart = frame.find(e => e.type === 'xpmbitmap' && e.display === 'front')!;
    const panel = frame.find(e => e.type === 'rectangle' && e.display === 'front' && e.width === 24)!;
    assert.ok(chart.type === 'xpmbitmap');
    const width = Number(chart.data.split('\n')[1].split(' ')[0]);
    assert.equal(width, known);
    assert.ok(Math.abs(chart.x!-(panel.x!-chart.x!-width))<=1, 'History must have balanced margins within the left 48 pixels');
  }
});

test('line counting uses bytes across CRLF boundaries, skips whitespace, and keeps the final unterminated line', async () => {
  const original = globalThis.fetch;
  const fromCharCode = String.fromCharCode;
  try {
    const body = '\r\n 1.2.3.4\r\n \t\r\n5.6.7.8\n\n9.10.11.12';
    String.fromCharCode = () => { throw new Error('IP counting must not decode bytes into text'); };
    for (let size = 1; size <= body.length; size++) {
      globalThis.fetch = async () => response(body, size);
      assert.equal((await fetchFutbol('x', now, () => false)).summary!.count, 3);
    }
    globalThis.fetch = async () => response(' \t\r\n\n', 1);
    assert.equal((await fetchFutbol('x', now, () => false)).summary!.count, 0);
  } finally { globalThis.fetch = original; String.fromCharCode = fromCharCode; }
});

test('IP lines accept CRLF and no final newline; a large list does not retain IP records', async () => {
  const original = globalThis.fetch;
  try {
    for (const [body,count] of [['1.2.3.4\r\n\r\n255.255.255.255',2], ['1.2.3.4\n'.repeat(5000),5000]] as const) {
      globalThis.fetch = async () => response(body);
      const result = await fetchFutbol('x', now, () => false);
      assert.equal(result.summary!.count, count);assert.deepEqual(result.summary!.incidents, []);
    }
  } finally { globalThis.fetch = original; }
});

test('football uses conditional GET and reuses status on 304 without scanning', async () => {
  const original = globalThis.fetch;
  const headers: (string | null)[] = [];
  let cancelled = 0;
  globalThis.fetch = async (_input, init) => {
    headers.push(new Headers(init?.headers).get('If-None-Match'));
    if (headers.length === 1) {
      return new Response(captured, { headers: { 'content-length': String(captured.length), ETag: '"f-1"' } });
    }
    return { status: 304, ok: false, body: { cancel: async () => { cancelled++; }, getReader: () => assert.fail('304 must not be scanned') } } as unknown as Response;
  };
  try {
    const first = await fetchFutbol('https://hayahora.futbol/estado/blocked-any.txt', now, () => false);
    assert.equal(first.summary!.count, 1);
    assert.equal(first.etag, '"f-1"');
    const second = await fetchFutbol('https://hayahora.futbol/estado/blocked-any.txt', now, () => false, first.etag);
    assert.deepEqual(second, { unchanged: true, etag: '"f-1"' });
    assert.equal(cancelled, 1);
    assert.deepEqual(headers, [null, '"f-1"']);
  } finally { globalThis.fetch = original; }
});

test('incomplete lists and HTTP errors cannot become a successful count', async () => {
  const original = globalThis.fetch;
  try {
    for (const body of ['', '1.2.3.4\n', '1.2.3.4\n5.6']) {
      globalThis.fetch = async () => response(body, 3, 16);
      await assert.rejects(fetchFutbol('x', now, () => false), IncompleteResponse);
    }
    globalThis.fetch = async () => new Response(captured);
    await assert.rejects(fetchFutbol('x', now, () => false), /body length/);
    globalThis.fetch = async () => new Response('Unavailable', {status:503});
    await assert.rejects(fetchFutbol('x', now, () => false), /HTTP 503/);
  } finally { globalThis.fetch = original; }
});
