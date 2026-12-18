import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutSentenceStops } from '../docs/display-copy.js';
import { clearanceForQuestion, reviewClearance } from '../docs/import-clearance.js';
import { createBusinessSkillTools } from '../worker/src/adapters/business-skill-tools.mjs';

test('interface removes sentence stops and preserves decimal, identifier and URL dots', () => {
  assert.equal(withoutSentenceStops('资料齐全。请人工核验。'), '资料齐全，请人工核验');
  assert.equal(withoutSentenceStops('Route: 13.25 km. See example.com. 等待中...'), 'Route: 13.25 km See example.com 等待中…');
  assert.equal(withoutSentenceStops('HS 6109.10、tariff.gov.cn/demo.pdf'), 'HS 6109.10、tariff.gov.cn/demo.pdf');
});

test('US clearance branches ISF by transport mode and retains the user-reported release state', () => {
  const vessel = reviewClearance({ market: 'US', mode: 'ocean', release: 'released', review: ['party', 'unknown'] });
  const air = reviewClearance({ market: 'US', mode: 'air', review: ['isf'] });
  assert.ok(vessel.checklist.some(item => item.id === 'isf'));
  assert.ok(vessel.checklist.find(item => item.id === 'party').checked);
  assert.ok(vessel.pending.some(item => item.includes('核对回执')));
  assert.ok(!air.checklist.some(item => item.id === 'isf'));
  assert.ok(air.checklist.some(item => item.title.includes('ACE')));
});

test('EU requests a member state and includes ICS2, while GB uses CDS', () => {
  const eu = reviewClearance({ market: 'EU', mode: 'road' });
  assert.ok(eu.pending.includes('待指定进口申报成员国'));
  assert.ok(eu.checklist.some(item => item.title.includes('ICS2')));
  assert.ok(eu.sources.some(source => source.id === 'eori'));
  const [tool] = createBusinessSkillTools('clearance');
  const result = tool.execute({}, { logistics: { skill: { clearance: { market: 'GB', mode: 'road' } } } });
  assert.equal(result.status, 'ok');
  assert.ok(result.data.checklist.some(item => item.title.includes('CDS')));
  assert.ok(!result.data.checklist.some(item => item.title.includes('ICS2')));
  assert.ok(result.sources.some(source => source.url.startsWith('https://www.gov.uk/')));
});

test('a different destination or mode cannot inherit previous clearance statuses', () => {
  const usa = { market: 'US', member: '', mode: 'ocean', review: ['party'], release: 'released' };
  const germany = clearanceForQuestion('空运到德国怎么清关', usa);
  assert.equal(germany.market, 'EU');
  assert.equal(germany.member, 'DE');
  assert.equal(germany.mode, 'air');
  assert.equal(germany.release, 'pending');
  assert.deepEqual(germany.review, []);
  assert.equal(clearanceForQuestion('美国和英国清关的区别', usa), null);
  const updated = clearanceForQuestion('美国空运清关', usa);
  assert.equal(updated.release, 'pending');
  assert.deepEqual(updated.review, []);
});
