import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applySummary, incidentCard, summaryLabel, type Summary } from '../src/status.ts';
import { providers, normalize } from '../src/providers.ts';
import { screenElements } from '../src/screens.ts';

// Unmodified GitHub incident records fetched on November 4, 2026.
const source = JSON.parse(readFileSync(new URL('./fixtures/github-2026-11-04.json', import.meta.url), 'utf8'));
const now = Date.parse(source.captured_at);
const summary: Summary = { status: { indicator: 'none' }, incidents: source.incidents };
normalize(providers[0], summary);

test('real GitHub records preserve component names and recorded durations in replay', () => {
  const current = applySummary(summary, now, true);
  assert.equal(current.incidents, 4);
  assert.equal(current.affected.length, 10);
  const cards = current.affected.map(service => incidentCard(service, now));
  assert.deepEqual(cards.slice(1,4), [{name:'Webhooks',duration:'55m'}, {name:'Actions',duration:'55m'}, {name:'Pages',duration:'55m'}]);
  assert.deepEqual(cards.slice(4,9), ['Git','API','Issues','PRs','Actions'].map(name=>({name,duration:'2h'})));
  assert.deepEqual(cards[9], {name:'Copilot',duration:'1h16m'});
  assert.deepEqual(current.affected.map(service=>incidentCard(service,now+3_600_000)), cards, 'Replay ages must remain frozen');
  assert.deepEqual(summary.incidents.map(i => i.status), ['investigating', 'resolved', 'resolved', 'resolved']);
});

test('live parsing excludes resolved records and advances the remaining incident age', () => {
  const current = applySummary(summary, now);
  assert.equal(current.incidents, 1);
  assert.equal(current.affected.length, 1);
  assert.equal(current.affected[0].name, 'Actions');
  const start = Date.parse('2026-11-04T17:40:33.662Z');
  assert.deepEqual(incidentCard(current.affected[0], start + 42 * 60_000), {name:'Actions',duration:'42m'});
  assert.deepEqual(incidentCard(current.affected[0], start + 43 * 60_000), {name:'Actions',duration:'43m'});
  const frame = screenElements(providers[0], current, true, summaryLabel(current), now);
  assert.ok(frame.some(e => e.type === 'text' && e.text === 'Actions'));
  assert.ok(!frame.some(e => e.type === 'text' && e.text === 'Actions' && e.scroll_rate), 'Incident cards remain static');
  const stale = screenElements(providers[0], current, true, summaryLabel(current), now + 16 * 60_000, false, 0, false, 1, false, false, '', false, true);
  assert.ok(stale.some(e => e.type === 'text' && e.text === 'Actions'), 'Stale data keeps its last incident cards');
  assert.ok(stale.some(e => e.display === 'front' && e.type === 'image' && e.opacity === 50), 'and dims them to 50%');
});

test('recovery replaces the card with the healthy status line', () => {
  const current = applySummary({ status: { indicator: 'none' }, incidents: [] }, now);
  const frame = screenElements(providers[0], current, true, summaryLabel(current), now);
  assert.equal(current.affected.length, 0);
  const front = frame.filter(e => e.display === 'front');
  assert.ok(front.some(e => e.type === 'text' && e.text === 'ALL UP' && e.font === 'small' && e.y === 3));
  assert.ok(!frame.some(e => e.type === 'xpmbitmap' && e.data.includes('\n1 14 ')), 'No scrollbar without cards');
  assert.ok(front.some(e => e.type === 'image' && e.path === 'images/check-20B86A-1.png'));
  assert.ok(!frame.some(e => e.type === 'text' && e.text === 'Actions'));
  assert.ok(frame.some(e => e.display === 'back' && e.type === 'text' && e.text === 'All clear'));
});
