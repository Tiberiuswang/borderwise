import { CUSTOMS_DIMENSIONS, CUSTOMS_FIELDS, CUSTOMS_FLOWS, normalizeCustoms, reviewCustoms } from './customs-audit.js';

const sections = [
  ['申报资料', ['reference', 'port', 'regime', 'importer', 'sku', 'hs', 'brand', 'specification', 'composition', 'use', 'originProof', 'attachments']],
  ['数量与估价', ['legalUnit', 'legalQuantity', 'quantity', 'unit', 'packages', 'unitsPerPackage', 'currency', 'invoice', 'freight', 'insurance', 'adjustment']],
  ['库存账册', ['ledgerUnit', 'opening', 'inbound', 'sales', 'transfers', 'actualStock']],
];

function append(parent, tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  parent.append(node);
  return node;
}

export function createCustomsWorkspace(root, getContext, askAgent) {
  const form = root.querySelector('form');
  const results = root.querySelector('[data-customs-results]');
  const status = root.querySelector('[data-customs-status]');
  const download = root.querySelector('[data-customs-download]');
  const send = root.querySelector('[data-customs-send]');
  let last = null;

  for (const [value, name] of Object.entries(CUSTOMS_FLOWS)) form.elements.flow.add(new Option(name, value));
  for (const [title, names] of sections) {
    const section = append(root.querySelector('[data-customs-fields]'), 'details', '');
    append(section, 'summary', title);
    const grid = append(section, 'div', '');
    grid.className = 'form-grid';
    for (const name of names) {
      const field = append(append(grid, 'label', CUSTOMS_FIELDS[name]), 'input', '');
      field.name = name;
      field.maxLength = 120;
    }
  }
  for (const [key, [title, task]] of Object.entries(CUSTOMS_DIMENSIONS)) {
    const label = append(root.querySelector('[data-customs-evidence]'), 'label', title);
    append(label, 'small', task.replace(/。$/, ''));
    const field = append(label, 'input', '');
    field.name = 'evidence-' + key;
    field.placeholder = '证据编号或复核记录';
    field.maxLength = 180;
  }

  function snapshot() {
    const record = Object.fromEntries(new FormData(form));
    return normalizeCustoms({ ...record, evidence: Object.fromEntries(Object.keys(CUSTOMS_DIMENSIONS)
      .map(key => [key, record['evidence-' + key]])) });
  }
  function invalidate() {
    last = null;
    download.disabled = true;
    send.disabled = true;
    results.replaceChildren();
    status.textContent = '';
  }
  function reportText(review) {
    const lines = ['关务前置审核记录', '生成时间 ' + new Date().toISOString(), '业务编号 ' + (review.reference || '待补'),
      '业务流向 ' + (review.flow || '待补')];
    for (const item of review.dimensions) {
      lines.push('', item.title, item.task, '复核记录 ' + (item.evidence || '待补'),
        ...item.issues.map(issue => '• ' + issue));
    }
    if (review.converted !== null) lines.push('', '包装折算 ' + review.converted + ' ' + review.unit);
    if (review.valuation !== null) lines.push('', '已录入估价小计 ' + review.valuation + ' ' + review.currency);
    if (review.ledger) lines.push('', '期末库存：理论 ' + review.ledger.expected + '，实盘 ' + review.ledger.actual +
      '，差异 ' + review.ledger.variance + ' ' + review.ledger.unit);
    return lines.join('\n');
  }

  form.addEventListener('input', invalidate);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const context = getContext();
    const audit = reviewCustoms(snapshot(), context.shipment, context.documents);
    last = audit;
    results.replaceChildren();
    append(results, 'h3', '前置复核记录');
    if (audit.flow) append(results, 'p', audit.flow + (audit.reference ? ' · ' + audit.reference : ''));
    for (const item of audit.dimensions) {
      append(results, 'h4', item.title);
      append(results, 'p', item.task);
      append(results, 'p', item.evidence ? '复核记录 · ' + item.evidence : '待补复核记录');
      if (item.issues.length) {
        const list = append(results, 'ul', '');
        for (const issue of item.issues) append(list, 'li', issue);
      }
    }
    if (audit.converted !== null) append(results, 'p', '包装折算 · ' + audit.converted + ' ' + audit.unit);
    if (audit.valuation !== null) append(results, 'p', '已录入估价小计 · ' + audit.valuation + ' ' + audit.currency);
    if (audit.ledger) append(results, 'p', '期末库存 · 理论 ' + audit.ledger.expected + ' · 实盘 ' + audit.ledger.actual +
      ' · 差异 ' + audit.ledger.variance + ' ' + audit.ledger.unit);
    download.disabled = false;
    send.disabled = false;
    results.focus();
  });
  download.addEventListener('click', () => {
    if (!last) return;
    const url = URL.createObjectURL(new Blob([reportText(last)], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'Borderwise-关务前置审核.txt';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  send.addEventListener('click', () => {
    if (last) status.textContent = askAgent(snapshot(), last) || '';
  });

  return {
    hasDraft() { return Boolean(form.elements.flow.value) || [...form.querySelectorAll('input')].some(input => input.value.trim()); },
    activate() { invalidate(); },
    clear() { form.reset(); invalidate(); },
  };
}
