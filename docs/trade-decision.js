import { SOURCES, analyzeShipment } from './engine.js';
import { compareLogistics, normalizeQuoteComparison } from './logistics.js';
import { buildShipmentWorkflow } from './shipment-workflow.js';

export const DOCUMENT_TYPES = {
  invoice: '商业发票', packing: '装箱单', bill: '运输单据', origin: '原产地证', order: '采购订单',
};
export const AUDIT_FIELDS = {
  product: '货物描述', hs: 'HS 编码', origin: '原产地', destination: '目的地',
  consignee: '收货方', incoterm: '贸易术语', value: '单据总额', currency: '币种',
  packages: '总件数及单位', grossWeight: '总毛重及单位', netWeight: '总净重及单位',
};
export const COST_FIELDS = {
  purchase: '采购成本', freight: '国际运费', insurance: '保险费', duty: '关税',
  importTax: '不可抵扣进口税费', clearance: '清关费用', storage: '仓储费用', delivery: '末端配送费用',
  other: '其他落地费用',
};

const clean = (value, max = 200) => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, max) : '';
const normalized = value => value.toLowerCase().replace(/\s+/g, ' ');
const code = value => /^[A-Z]{3}$/.test(clean(value, 8).toUpperCase()) ? clean(value).toUpperCase() : '';
const amount = value => /^\d{1,10}(?:\.\d{1,2})?$/.test(clean(value, 32)) ? Math.round(Number(value) * 100) : null;

export function normalizeDecision(input) {
  const documents = Object.keys(DOCUMENT_TYPES).flatMap(type => {
    const raw = Array.isArray(input?.documents) ? input.documents.slice(0, 5).find(item => item?.type === type) : null;
    if (!raw) return [];
    const fields = Object.fromEntries(Object.keys(AUDIT_FIELDS).map(key => [key, clean(raw.fields?.[key], 100)]).filter(([, value]) => value));
    return Object.keys(fields).length ? [{ type, fields }] : [];
  });
  const cost = Object.fromEntries(['currency', ...Object.keys(COST_FIELDS), 'recoverableTax', 'revenue', 'units']
    .map(key => [key, clean(input?.cost?.[key], 32)]).filter(([, value]) => value));
  return { documents, cost };
}

function metric(raw, type) {
  const match = clean(raw).toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  if (!match || !Number.isFinite(Number(match[1]))) return null;
  const [, value, unit] = match;
  if (type === 'packages') {
    const units = { ctn: 'carton', ctns: 'carton', carton: 'carton', cartons: 'carton', 箱: 'carton',
      pallet: 'pallet', pallets: 'pallet', 托: 'pallet', 托盘: 'pallet', pcs: 'piece', pieces: 'piece', 件: 'piece' };
    return Number.isSafeInteger(Number(value)) && (Object.hasOwn(units, unit) || !unit) ? { unit: units[unit] || '', value: Number(value) } : null;
  }
  const factor = { kg: 1, kgs: 1, 公斤: 1, 千克: 1, g: .001, 克: .001, t: 1000, 吨: 1000, lb: .45359237, lbs: .45359237 }[unit];
  return typeof factor === 'number' ? { unit: 'kg', value: Number(value) * factor } : null;
}

const amountPairs = [['invoice', 'order']];
const shippingPairs = [['packing', 'bill'], ['invoice', 'packing'], ['invoice', 'bill']];
const isPair = (pairs, a, b) => pairs.some(pair => pair.includes(a) && pair.includes(b));

export function auditDocuments(documents) {
  const checks = [];
  const add = (status, title, detail) => checks.push({ status, title, detail });
  for (const doc of documents) {
    const { fields, type } = doc;
    const gross = metric(fields.grossWeight, 'grossWeight');
    const net = metric(fields.netWeight, 'netWeight');
    if (gross && net && net.value - gross.value > .001) add('conflict', DOCUMENT_TYPES[type], '同一单据的净重高于毛重。');
  }
  for (let i = 0; i < documents.length; i++) {
    const { type: left, fields: a } = documents[i];
    for (const { type: right, fields: b } of documents.slice(i + 1)) {
      const pair = DOCUMENT_TYPES[left] + ' ↔ ' + DOCUMENT_TYPES[right];
      const compare = (key, same) => add(same ? 'match' : 'conflict', pair + ' · ' + AUDIT_FIELDS[key],
        '「' + a[key] + '」 / 「' + b[key] + '」');
      for (const field of ['product', 'hs', 'origin', 'destination', 'consignee', 'incoterm']) {
        if (a[field] && b[field]) compare(field, normalized(a[field]) === normalized(b[field]));
      }
      if (isPair(amountPairs, left, right) && a.value && b.value) {
        if (!code(a.currency) || code(a.currency) !== code(b.currency) || amount(a.value) === null || amount(b.value) === null) {
          add('review', pair + ' · 金额', '请确认总额口径、币种和金额格式后再比对。');
        } else compare('value', amount(a.value) === amount(b.value));
      }
      if (isPair(shippingPairs, left, right)) {
        for (const field of ['packages', 'grossWeight', 'netWeight']) {
          if (!a[field] || !b[field]) continue;
          const x = metric(a[field], field);
          const y = metric(b[field], field);
          if (!x || !y || !x.unit || x.unit !== y.unit) {
            add('review', pair + ' · ' + AUDIT_FIELDS[field], '请确认填写了相同口径的总量与明确单位。');
          } else compare(field, Math.abs(x.value - y.value) <= (field === 'packages' ? 0 : .001));
        }
      }
    }
  }
  const missing = ['invoice', 'packing'].filter(type => !documents.some(doc => doc.type === type));
  return { missing, documents: documents.map(doc => doc.type), checks };
}

export function calculateLandedCost(cost) {
  const currency = code(cost.currency);
  const entries = Object.keys(COST_FIELDS).map(key => [key, amount(cost[key])]);
  const missing = entries.filter(([, value]) => value === null).map(([key]) => key);
  const entered = entries.length - missing.length;
  const subtotal = entered ? entries.reduce((sum, [, value]) => sum + (value ?? 0), 0) : null;
  const total = currency && !missing.length ? subtotal : null;
  const revenue = amount(cost.revenue);
  const units = /^\d{1,10}$/.test(clean(cost.units)) ? Number(cost.units) : 0;
  return {
    currency, missing, subtotal: subtotal === null ? null : subtotal / 100, total: total === null ? null : total / 100,
    recoverableTax: amount(cost.recoverableTax) === null ? null : amount(cost.recoverableTax) / 100,
    perUnit: total !== null && units > 0 ? total / 100 / units : null,
    profit: total !== null && revenue !== null ? (revenue - total) / 100 : null,
    margin: total !== null && revenue > 0 ? (revenue - total) / revenue * 100 : null,
  };
}

export function reviewTradeDecision({ shipment, logistics }) {
  const { documents, cost } = normalizeDecision(logistics?.decision);
  const checks = analyzeShipment(shipment).checks.filter(check => check.level !== 'info')
    .sort((a, b) => Number(a.level !== 'high') - Number(b.level !== 'high')).slice(0, 6);
  const compliance = checks.map(({ level, title }) => ({ level, title }));
  const sources = SOURCES.filter(source => checks.some(check => check.sourceId === source.id));
  const docReview = auditDocuments(documents);
  const quoteInput = normalizeQuoteComparison(logistics?.comparison);
  const quotes = quoteInput ? compareLogistics({ ...quoteInput, shipment: { ...shipment, ...quoteInput.shipment }, today: logistics?.date }) : null;
  const workflow = buildShipmentWorkflow({ shipment, details: logistics?.workflow, today: logistics?.date });
  return {
    compliance,
    sources,
    freight: quotes ? {
      cheapestSameScope: quotes.cheapest?.label ?? null,
      fastest: quotes.fastest?.label ?? null,
      notices: quotes.flags.map(flag => flag.text).slice(0, 4),
    } : null,
    documents: {
      ...docReview, totalChecks: docReview.checks.length,
      checks: [...docReview.checks].sort((a, b) => Number(a.status === 'match') - Number(b.status === 'match'))
        .slice(0, 6),
    },
    risk: { alerts: workflow.alerts.slice(0, 4), incident: workflow.incident?.title ?? null,
      ...(workflow.tracking && { tracking: workflow.tracking }) },
    cost: calculateLandedCost(cost),
  };
}
