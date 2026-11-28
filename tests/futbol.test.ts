import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fetchFutbol } from '../src/futbol.ts';
import { providers, normalize } from '../src/providers.ts';
import { applySummary } from '../src/status.ts';
import { screenElements, smallWidth } from '../src/screens.ts';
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
      const current = applySummary(normalize(provider, result.summary!), now);
      assert.equal(current.level, 2);assert.equal(current.incidents, 1);
      assert.deepEqual(current.affected, [], 'The feed has no incident times');
      const frame = screenElements(provider, current, false, 'ISSUES', now);
      assert.ok(frame.some(e => e.type === 'text' && e.text === '1 IP'));
      assert.ok(frame.some(e => e.type === 'image' && e.path === 'images/futbol.png'));
    }
  } finally { globalThis.fetch = original; }
});

test('an empty list clears the current status', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => response(captured);
    assert.equal(applySummary((await fetchFutbol('x', now, () => false)).summary!, now).level, 2);
    globalThis.fetch = async () => response('');
    const clear = (await fetchFutbol('x', now, () => false)).summary!;
    assert.equal(clear.count, 0);assert.equal(clear.status.indicator, 'none');
    const recovered = applySummary(clear, now);
    assert.equal(recovered.level, 0);assert.equal(recovered.incidents, 0);
  } finally { globalThis.fetch = original; }
});

test('football detail shows the compact live IP count without incident cards, dimmed when old', () => {
  const provider = providers.find(p => p.id === 'futbol')!;
  for (const [count, shown] of [[1, '1 IP'], [2, '2 IPs'], [5000, '5000 IPs'], [10000, '10k IPs'], [9999999, '10.0M IPs'], [81290312, '81.3M IPs']] as const) {
    const current = applySummary({count, status:{indicator:'major'}, incidents:[]}, now);
    assert.deepEqual(current.affected, []);
    const frame = screenElements(provider, current, true, 'ISSUES', now);
    const front = frame.filter(e => e.display === 'front');
    // One small line: the red alert icon, 3 blank columns after its mark (icon x+2 to x+4), then the count, centred together left of the panel.
    const text = front.find(e => e.type === 'text' && e.text === shown)!;
    const icon = front.find(e => e.type === 'image' && e.path === 'images/alert-FF4040-1.png')!;
    assert.ok(text?.type === 'text' && icon?.type === 'image', shown);
    assert.deepEqual([text.font, text.color, text.y, icon.y, icon.x], ['small', '#D6DEE4FF', 3, 4, text.x! - 8]);
    // Lit pixels run from the alert's mark (icon x+2) to the count's last glyph; each glyph ends in a 1 px gap.
    const left = icon.x! + 2, right = 54 - (text.x! + smallWidth(shown) - 1);
    assert.ok(Math.abs(left - right) <= 1, `The icon and count are centred left of the panel (${left} vs ${right})`);
    assert.ok(front.some(e => e.type === 'image' && e.path === 'images/futbol.png'));
    assert.ok(!front.some(e => e.type === 'xpmbitmap' && e.data !== '! XPM2\n1 1 1 1\n. c None\n.'), 'No strip or scrollbar');
    // The rear has room for the full count.
    assert.ok(frame.some(e => e.display === 'back' && e.type === 'text' && e.text === `${count} IP${count === 1 ? '' : 's'}`));
    // Old counts stay visible, dimmed to 50%.
    const stale = screenElements(provider, current, true, 'ISSUES', now, false, 0, false, 1, false, false, '', false, true);
    assert.ok(stale.some(e => e.display === 'front' && e.type === 'text' && e.text === shown && e.color === '#6B6F72FF'));
    assert.ok(stale.some(e => e.display === 'front' && e.type === 'image' && e.path === 'images/futbol.png' && e.opacity === 50));
  }
  const current = applySummary({count:0, status:{indicator:'none'}, incidents:[]}, now);
  assert.ok(screenElements(provider, current, true, 'ALL UP', now).some(e => e.type === 'text' && e.text === 'ALL UP'));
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
