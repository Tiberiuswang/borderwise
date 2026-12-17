import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeNetwork, optimizeRoad, parseRouteLegs, parseRouteStops, searchRoutePlaces } from '../docs/route-planning.js';
import { reviewCustoms } from '../docs/customs-audit.js';
import { auditDocuments, normalizeDecision } from '../docs/trade-decision.js';
import { readShipmentFile } from '../docs/shipment-import.js';
import { createBusinessSkillTools } from '../worker/src/adapters/business-skill-tools.mjs';

const stops = parseRouteStops('A | 113 | 22\nB | 114 | 23\nC | 115 | 24\nD | 116 | 25');

test('road sequencing uses the directed matrix and respects a deadline', () => {
  const meter = [[0, 1000, 2000, null], [null, 0, 1000, 2000], [null, 2000, 0, 1000], [null, null, null, 0]];
  const time = [[0, 3600, 900, null], [null, 0, 3600, 900], [null, 900, 0, 3600], [null, null, null, 0]];
  assert.deepEqual(optimizeRoad(stops, time, meter, { goal: 'distance' }).order, [0, 1, 2, 3]);
  assert.deepEqual(optimizeRoad(stops, time, meter, { goal: 'distance', deadline: 1 }).order, [0, 2, 1, 3]);
  assert.equal(optimizeRoad(stops, time, meter, { goal: 'time', deadline: .5 }), null);
});

test('multimodal optimization includes transfer hours and excludes unknown charges from cheapest ranking', () => {
  const legs = parseRouteLegs('A | B | road | 50 | 4\nB | D | ocean | 60 | 5\nA | C | air | | 2\nC | D | air | | 3\nA | D | road | 160 | 10', stops);
  assert.deepEqual(optimizeNetwork(stops, legs, { goal: 'cost', transferHours: 3 }).order, [0, 1, 3]);
  assert.deepEqual(optimizeNetwork(stops, legs, { goal: 'cost', transferHours: 3, deadline: 10 }).order, [0, 3]);
  const fastest = optimizeNetwork(stops, legs, { goal: 'time' });
  assert.equal(fastest.hours, 5);
  assert.equal(fastest.cost, null);
});

test('place search returns only usable coordinates', async () => {
  const places = await searchRoutePlaces('Hamburg', undefined, async url => {
    assert.equal(url.hostname, 'geocoding-api.open-meteo.com');
    assert.equal(url.searchParams.get('name'), 'Hamburg');
    return Response.json({ results: [{name:'汉堡', country:'德国', longitude:10, latitude:53}, {name:'invalid', latitude:133, longitude:10}] });
  });
  assert.deepEqual(places, [{ name: '汉堡，德国', lon: 10, lat: 53 }]);
});

test('document audit compares imports against master data and declaration draft without merging distinct SKUs', async () => {
  const first = await readShipmentFile(new File(['SKU: PF001\n品名: 香水\n规格: 50 mL\n成交数量（瓶）: 1000\n原产国: 法国\n监管方式: 离岛免税'], 'invoice.txt'), { audit: true });
  const { documents } = normalizeDecision({ documents: [
    { type: 'invoice', fields: first.fields },
    { type: 'master', fields: { sku: 'PF001', specification: '100 mL', origin: '意大利' } },
    { type: 'draft', fields: { sku: 'PF001', quantity: '980 bottles', supervision: '一般贸易' } },
    { type: 'goods', fields: { sku: 'PF002', quantity: '200 bottles' } },
  ] });
  const review = auditDocuments(documents);
  for (const field of ['规格型号', '成交数量及单位', '原产地', '监管方式']) {
    assert.ok(review.checks.some(item => item.status === 'conflict' && item.title.endsWith(field)), field);
  }
  assert.ok(!review.checks.some(item => item.title.includes('实货核验记录') && item.title.endsWith('成交数量及单位')));
  const [skill] = createBusinessSkillTools('documents');
  assert.equal(skill.execute({}, { logistics: { skill: { documents } } }).status, 'ok');
});

test('customs review retains all eight evidence areas and computes inventory and valuation', () => {
  const review = reviewCustoms({
    flow: 'hainan2', sku: 'PF001', port: '海口', quantity: '980', unit: '瓶', packages: '100', unitsPerPackage: '10',
    invoice: '30000', freight: '2000', insurance: '100', adjustment: '0', currency: 'USD',
    opening: '500', inbound: '1000', sales: '800', transfers: '100', actualStock: '580', ledgerUnit: '瓶',
    evidence: { parties: '备案凭证 A1' },
  }, { hs: '3303', origin: '法国' });
  assert.equal(review.dimensions.length, 8);
  assert.equal(review.dimensions[0].evidence, '备案凭证 A1');
  assert.equal(review.valuation, 32100);
  assert.equal(review.converted, 1000);
  assert.equal(review.ledger.variance, -20);
  assert.ok(review.dimensions.find(item => item.id === 'classification').issues.length);
});
