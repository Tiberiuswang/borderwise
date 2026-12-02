import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTracking, mergeTrackingEvents, readDcsaEvents, trackingSummary } from '../docs/shipment-tracking.js';
import { buildShipmentWorkflow } from '../docs/shipment-workflow.js';
import { reviewTradeDecision } from '../docs/trade-decision.js';

function arrival(eventID, eventClassifierCode, date, reported, port = 'DEHAM', call = 'call-1') {
  return {
    eventID, eventType: 'TRANSPORT', transportEventTypeCode: 'ARRI', eventClassifierCode,
    eventDateTime: date + 'T02:00:00+01:00', eventCreatedDateTime: reported + 'T02:00:00Z',
    transportCall: { UNLocationCode: port, transportCallID: call, modeOfTransport: 'VESSEL' },
  };
}

test('matches the destination call, keeps local calendar day and detects a revised ETA', () => {
  const events = readDcsaEvents([
    arrival('a', 'PLN', '2026-12-07', '2026-11-01'),
    arrival('b', 'EST', '2026-12-08', '2026-11-25'),
    arrival('c', 'EST', '2026-12-10', '2026-12-02'),
    arrival('d', 'ACT', '2026-11-30', '2026-12-01', 'NLRTM'),
  ]);
  const summary = trackingSummary({ port: 'deham', deadline: '2026-12-09', events });
  assert.equal(summary.estimated, '2026-12-10');
  assert.equal(summary.actual, '');
  assert.equal(summary.previousEstimate, '2026-12-08');
  assert.ok(!JSON.stringify(summary).includes('call-1'));
  const reviewed = evaluateTracking(summary, '2026-12-02');
  assert.equal(reviewed.delayDays, 3);
  assert.ok(reviewed.alerts.some(alert => alert.title === '预计到港晚于最晚到港日'));
  assert.ok(reviewed.alerts.some(alert => alert.title === '承运商预计到港日期再次推迟'));
  assert.deepEqual(mergeTrackingEvents(events, events), events);
});

test('multiple vessel calls and conflicting revision times do not produce a guessed ETA', () => {
  const events = readDcsaEvents({ events: [
    arrival('a', 'EST', '2026-12-08', '2026-12-02'),
    arrival('b', 'EST', '2026-12-10', '2026-12-02', 'DEHAM', 'another-call'),
    arrival('c', 'EST', '2026-12-11', '2026-12-02', 'DEHAM', 'another-call'),
  ] });
  assert.equal(trackingSummary({ port: 'DEHAM', events }).needsCall, true);
  const selected = trackingSummary({ port: 'DEHAM', call: 'another-call', events });
  assert.equal(selected.ambiguous, true);
  assert.equal(selected.estimated, '');
});

test('actual arrival wins over ETA and is reused by workflow and decision report', () => {
  const tracking = trackingSummary({
    port: 'DEHAM', deadline: '2026-12-01', planned: '2026-11-28', estimated: '2026-12-10', actual: '2026-12-01',
  });
  const details = { tracking };
  assert.equal(buildShipmentWorkflow({ details, today: '2026-12-02' }).tracking.delayDays, 3);
  const decision = reviewTradeDecision({ shipment: {}, logistics: { workflow: details, date: '2026-12-02' } });
  assert.equal(decision.risk.tracking.actual, '2026-12-01');
  assert.ok(!decision.risk.alerts.some(alert => alert.level === 'high'));
  assert.throws(() => readDcsaEvents([{ eventType: 'EQUIPMENT' }]), /未发现/);
});

test('a future actual-arrival entry cannot suppress a passed deadline alert', () => {
  const result = evaluateTracking(trackingSummary({ actual: '2026-12-09', deadline: '2026-12-01' }), '2026-12-02');
  assert.ok(result.alerts.some(alert => alert.title === '实际到港日期晚于今天'));
  assert.ok(result.alerts.some(alert => alert.title === '最晚到港日已过，尚无有效到港实绩'));
});
