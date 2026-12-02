import assert from 'node:assert/strict';
import test from 'node:test';
import { auditDocuments, calculateLandedCost, COST_FIELDS, normalizeDecision, reviewTradeDecision } from '../docs/trade-decision.js';
import { readShipmentFile } from '../docs/shipment-import.js';

test('checks document package counts, weight units and invoice total comparability', async () => {
  const { fields } = await readShipmentFile(new File(['品名：支架\n总件数：120 CTN\n总毛重：1000 KG'], 'packing.txt'), { audit: true });
  const { documents } = normalizeDecision({ documents: [
    { type: 'packing', fields },
    { type: 'bill', fields: { packages: '100 箱', grossWeight: '1 t', netWeight: '1100 kg' } },
    { type: 'invoice', fields: { product: '支架', value: '100', currency: 'USD' } },
    { type: 'order', fields: { value: '100', currency: 'EUR' } },
  ] });
  const audit = auditDocuments(documents);
  assert.deepEqual(audit.missing, []);
  assert.equal(audit.checks.find(check => check.title.endsWith('总件数及单位')).status, 'conflict');
  assert.equal(audit.checks.find(check => check.title.endsWith('总毛重及单位')).status, 'match');
  assert.equal(audit.checks.find(check => check.detail.includes('净重高于毛重')).status, 'conflict');
  assert.equal(audit.checks.find(check => check.title.endsWith('金额')).status, 'review');
});

test('keeps incomplete cost separate and calculates complete totals with explicit zero fees', () => {
  const incomplete = calculateLandedCost({ currency: 'USD', purchase: '100.10', freight: '3.20', duty: 'invalid' });
  assert.equal(incomplete.subtotal, 103.3);
  assert.equal(incomplete.total, null);
  assert.ok(incomplete.missing.includes('duty'));
  const zeros = Object.fromEntries(Object.keys(COST_FIELDS).map(key => [key, '0']));
  const complete = calculateLandedCost({
    ...zeros, currency: 'USD', purchase: '100.10', freight: '3.20', recoverableTax: '5', units: '2', revenue: '200',
  });
  assert.equal(complete.total, 103.3);
  assert.equal(complete.recoverableTax, 5);
  assert.equal(complete.perUnit, 51.65);
  assert.equal(complete.profit, 96.7);
  assert.equal(complete.margin, 48.35);
});

test('coordinator combines the five areas and avoids a freight ranking with no quotes', () => {
  const result = reviewTradeDecision({ shipment: { product: '铝制支架', incoterm: 'FOB' }, logistics: { decision: {} } });
  assert.ok(result.compliance.some(check => /HS/.test(check.title)));
  assert.ok(result.sources.some(source => source.id === 'wco'));
  assert.equal(result.freight, null);
  assert.ok(result.risk.alerts.some(alert => /指定地点/.test(alert.title)));
  assert.equal(result.documents.totalChecks, 0);
  assert.equal(result.cost.total, null);
});
