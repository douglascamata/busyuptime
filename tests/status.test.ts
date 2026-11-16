import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeHistory, applySummary, utcDay, dailyDots, summaryLabel } from "../src/status.ts";

test('freshness follows the selected live interval, with the existing 15-minute minimum',()=>{
  const current={level:0 as const,incidents:0,affected:[],checkedAt:0};
  assert.equal(summaryLabel(current,59*60000,60*60000),'ALL UP');
  assert.equal(summaryLabel(current,180*60000,60*60000),'STALE');
  assert.equal(summaryLabel(current,14*60000,60000),'ALL UP');
  assert.equal(summaryLabel(current,15*60000,60000),'STALE');
});
const now = Date.parse("2026-01-02T12:00:00Z");

test("history rolls over without filling an unobserved gap with green", () => {
  const old = { firstDay: utcDay(now) - 27, days: Array(28).fill(0) };
  old.days[27] = 1;
  const later = now + 3 * 86_400_000;
  const next = mergeHistory(old, { firstDay: utcDay(later), days: [0] }, later);
  const dots = dailyDots(next, later);
  assert.deepEqual(dots.slice(-4), [1, -1, -1, 0]);
});

test("successful recovery does not erase an incident earlier today", () => {
  let history = { firstDay: utcDay(now), days: [1] };
  const result = applySummary({status:{indicator:"none"}, incidents:[]}, history, now);
  assert.equal(result.current.level, 0);
  assert.equal(dailyDots(result.history, now).slice(-1)[0], 1);
});

test("an active incident counts even when overall status says operational", () => {
  const result = applySummary({status:{indicator:"none"}, incidents:[{name:"Actions delayed", impact:"major", status:"investigating", started_at:"2026-01-01T20:00:00Z"}]}, null, now);
  assert.equal(result.current.level, 2);
  assert.equal(result.current.incidents, 1);
  assert.deepEqual(dailyDots(result.history, now).slice(-2), [2, 2]);
});

test("stale status never says all up; malformed status is rejected", () => {
  const {current} = applySummary({status:{indicator:"none"}, incidents:[]}, null, now);
  assert.equal(summaryLabel(current, now), "ALL UP");
  assert.equal(summaryLabel(current, now + 16 * 60_000), "STALE");
  assert.equal(summaryLabel(null, now), "CHECKING");
  assert.throws(() => applySummary({status:{indicator:"surprise"},incidents:[]}, null, now));
});

test("daily row shows the latest 39 days across month boundaries", () => {
  const time = Date.parse("2026-11-04T12:00:00Z");
  const days = Array(40).fill(0);
  days[0] = 2; // September 26 is outside the visible window.
  days[1] = 1; // September 27 is the oldest visible day.
  days[39] = 2; // November 4 is today.
  const row = dailyDots({ firstDay: utcDay(Date.parse("2026-09-26")), days }, time);
  assert.equal(row.length, 39);
  assert.equal(row[0], 1);
  assert.deepEqual(row.slice(1, -1), Array(37).fill(0));
  assert.equal(row[38], 2);
});
