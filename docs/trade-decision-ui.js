import {
  AUDIT_FIELDS, COST_FIELDS, DOCUMENT_TYPES, auditDocuments, calculateLandedCost, normalizeDecision, reviewTradeDecision,
} from './trade-decision.js';

const fieldsHTML = (fields, prefix, amount = false) => Object.entries(fields).map(([key, label]) =>
  '<label>' + label + '<input name="' + prefix + key + '" maxlength="' + (amount ? 32 : 100) +
  '"' + (amount ? ' inputmode="decimal"' : '') + '></label>').join('');

const quoteValue = (value, currency) => value === null ? '待补' :
  Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');

function append(container, tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  container.append(element);
  return element;
}

export function createDecisionWorkspace(dialog, { getContext, askAgent }) {
  const documentForm = dialog.querySelector('#auditDocumentsForm');
  const costForm = dialog.querySelector('#landedCostForm');
  const result = dialog.querySelector('#decisionResults');
  const notice = dialog.querySelector('#decisionNotice');
  const upload = dialog.querySelector('#auditDocumentFile');
  const status = dialog.querySelector('#auditDocumentStatus');
  for (const form of [documentForm, costForm]) form.addEventListener('submit', event => event.preventDefault());
  dialog.querySelector('#documentSections').innerHTML = Object.entries(DOCUMENT_TYPES).map(([type, title]) =>
    '<details data-document="' + type + '"><summary>' + title + '</summary>' +
    '<button type="button" class="secondary-button" data-import-document="' + type + '">导入' + title + '</button>' +
    '<div class="form-grid">' + fieldsHTML(AUDIT_FIELDS, type + '-') + '</div></details>').join('');
  dialog.querySelector('#landedCostFields').innerHTML = fieldsHTML(COST_FIELDS, '', true);

  let pendingType = '';
  let uploadRun = 0;
  let decisionRun = 0;
  let scope = 'all';
  const read = element => Object.fromEntries(new FormData(element));
  function snapshot() {
    const record = read(documentForm);
    const documents = Object.keys(DOCUMENT_TYPES).map(type => ({
      type,
      fields: Object.fromEntries(Object.keys(AUDIT_FIELDS).map(key => [key, record[type + '-' + key]])),
    }));
    return normalizeDecision({ documents, cost: read(costForm) });
  }

  function renderAudit(container, documents) {
    const audit = auditDocuments(documents);
    append(container, 'h3', '单证审核');
    if (audit.missing.length) append(container, 'p', '待提供：' + audit.missing.map(type => DOCUMENT_TYPES[type]).join('、'));
    if (!audit.checks.length) append(container, 'p', '暂无可交叉比对的字段。请为同一票货填写至少两份单据。');
    if (audit.checks.length) {
      const labels = { match: '相符', conflict: '不一致，待核对', review: '待复核' };
      const list = append(container, 'ul', '');
      for (const check of [...audit.checks].sort((a, b) => Number(a.status === 'match') - Number(b.status === 'match'))) {
        append(list, 'li', labels[check.status] + ' · ' + check.title + ' — ' + check.detail);
      }
    }
  }

  function renderCost(container, cost) {
    const estimate = calculateLandedCost(cost);
    append(container, 'h3', '落地成本');
    if (!estimate.currency) append(container, 'p', '请填写三字母统一币种，所有金额须先换算到该币种。');
    if (estimate.subtotal !== null) append(container, 'p', '已知费用小计：' + quoteValue(estimate.subtotal, estimate.currency));
    if (estimate.missing.length) append(container, 'p', '待补或格式无效：' +
      estimate.missing.map(key => COST_FIELDS[key]).join('、') + '。确认没有该费用时填 0。');
    if (estimate.total !== null) append(container, 'p', '预计落地总成本：' + quoteValue(estimate.total, estimate.currency));
    if (estimate.recoverableTax !== null) append(container, 'p', '可抵扣税费单列：' + quoteValue(estimate.recoverableTax, estimate.currency));
    if (estimate.perUnit !== null) append(container, 'p', '每件成本：' + quoteValue(estimate.perUnit, estimate.currency));
    if (estimate.profit !== null) append(container, 'p', '预计毛利：' + quoteValue(estimate.profit, estimate.currency));
    if (estimate.margin !== null) append(container, 'p', '预计毛利率：' + quoteValue(estimate.margin, '%'));
  }

  dialog.querySelector('#runTradeDecision').addEventListener('click', () => {
    const decision = snapshot();
    result.replaceChildren();
    if (scope === 'documents') {
      renderAudit(result, decision.documents);
      result.focus();
      return;
    }
    const context = getContext(decision);
    const review = reviewTradeDecision(context);
    append(result, 'h3', '贸易合规');
    append(result, 'p', review.compliance.map(check => check.title).join('；') || '本地初筛未列出高、中级提示。仍需核验适用规则。');
    for (const source of review.sources) {
      const link = append(result, 'a', source.title + ' ↗');
      link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    }
    append(result, 'h3', '运输方案');
    append(result, 'p', !review.freight ? '请先在关税与运输比价录入实际报价。' :
      '可比最低价：' + (review.freight.cheapestSameScope ?? '资料不足') + '。最快：' + (review.freight.fastest ?? '资料不足') + '。' +
      (review.freight.notices.length ? ' ' + review.freight.notices.join(' ') : ''));
    renderAudit(result, decision.documents);
    append(result, 'h3', '物流风险');
    if (review.risk.tracking) {
      const { port, planned, estimated, actual } = review.risk.tracking;
      append(result, 'p', (port ? port + ' · ' : '') + '计划到港 ' + (planned || '待补') + ' · 预计 ' +
        (estimated || '待补') + ' · 实际 ' + (actual || '待补'));
    }
    append(result, 'p', [review.risk.incident, ...review.risk.alerts.map(item => item.title + '：' + item.action)].filter(Boolean).join('；') ||
      '基于已填写的物流记录，当前没有可列出的节点告警。');
    renderCost(result, decision.cost);
    result.focus();
  });

  dialog.querySelector('#askTradeDecision').addEventListener('click', () => {
    notice.textContent = askAgent(snapshot(), scope) || '';
  });

  dialog.querySelector('#documentSections').addEventListener('click', event => {
    const type = event.target.closest('button[data-import-document]')?.dataset.importDocument;
    if (!type) return;
    pendingType = type;
    upload.click();
  });
  upload.addEventListener('change', async () => {
    const file = upload.files[0];
    upload.value = '';
    if (!file) return;
    const type = pendingType;
    const run = ++uploadRun;
    const contextRun = decisionRun;
    const before = read(documentForm);
    const current = () => uploadRun === run && decisionRun === contextRun && !dialog.hidden;
    status.textContent = '正在读取' + DOCUMENT_TYPES[type] + '…';
    try {
      const { readShipmentFile } = await import('./shipment-import.js');
      const { fields, ambiguous } = await readShipmentFile(file, { audit: true });
      if (!current()) return;
      let count = 0;
      for (const [key, value] of Object.entries(fields)) {
        const input = documentForm.elements.namedItem(type + '-' + key);
        if (!input || input.value !== before[input.name] || value.length > input.maxLength) continue;
        input.value = value;
        count++;
      }
      status.textContent = DOCUMENT_TYPES[type] + '已填入 ' + count + ' 项，请核对。' +
        (ambiguous.length ? ' 有多个候选值的字段已跳过。' : '');
    } catch (error) {
      if (current()) status.textContent = /[\u3400-\u9fff]/.test(error.message) ? error.message : '无法读取此文件。请确认格式后重试。';
    }
  });

  // Keep drafts in this workspace only. Opening a new analysis clears them.
  return {
    snapshot,
    activate(nextScope = 'all') {
      decisionRun++;
      const documentOnly = nextScope === 'documents';
      if (scope !== nextScope) result.replaceChildren();
      scope = nextScope;
      costForm.hidden = documentOnly;
      dialog.querySelector('#decisionTitle').textContent = documentOnly ? '单证审核' : '综合决策';
      dialog.querySelector('#runTradeDecision').textContent = documentOnly ? '生成单证审核报告' : '生成综合报告';
      dialog.querySelector('#decisionShareHelp').textContent = documentOnly ? '发送字段供 AI 复核，原文件留在此浏览器。' :
        '资料暂存于当前页面。点击发送会提交表单字段及本票货的物流资料，原文件只在本地读取。';
      status.textContent = ''; notice.textContent = '';
    },
    clear() {
      decisionRun++;
      documentForm.reset(); costForm.reset();
      result.replaceChildren(); status.textContent = ''; notice.textContent = '';
    },
  };
}
