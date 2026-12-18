import { CLEARANCE_MARKETS, CLEARANCE_MODES, EU_MEMBERS, normalizeClearance, reviewClearance } from './import-clearance.js';

function append(parent, tag, content) {
  const item = parent.ownerDocument.createElement(tag);
  item.textContent = content;
  parent.append(item);
  return item;
}

export function createClearanceWorkspace(root, getShipment, askAgent) {
  const form = root.querySelector('form');
  const results = root.querySelector('[data-clearance-results]');
  const status = root.querySelector('[data-clearance-status]');
  const send = root.querySelector('[data-clearance-send]');
  const download = root.querySelector('[data-clearance-download]');
  const memberLabel = root.querySelector('[data-clearance-member]');
  let checked = new Set();

  for (const [field, values] of Object.entries({ market: CLEARANCE_MARKETS, mode: CLEARANCE_MODES, member: EU_MEMBERS })) {
    for (const [value, label] of Object.entries(values)) form.elements[field].add(new Option(label, value));
  }

  function snapshot() {
    return normalizeClearance({ ...Object.fromEntries(new FormData(form)), review: [...checked] });
  }

  function render() {
    const input = snapshot();
    const result = reviewClearance(input, getShipment());
    memberLabel.hidden = input.market !== 'EU';
    memberLabel.querySelector('select').disabled = memberLabel.hidden;
    download.disabled = send.disabled = !result;
    results.replaceChildren();
    if (!result) return;

    append(results, 'h3', [result.marketLabel, result.member, result.mode].filter(Boolean).join(' · '));
    const remaining = result.checklist.filter(item => !item.checked).length;
    append(results, 'p', '待核对 ' + remaining + ' 项 · 放行状态 ' + result.release);
    if (result.pending.length) {
      const list = append(results, 'ul', '');
      for (const pending of result.pending) append(list, 'li', pending);
    }
    const sources = new Map(result.sources.map(source => [source.id, source]));
    for (const stage of ['到货前', '申报', '放行与归档']) {
      const group = append(results, 'section', '');
      append(group, 'h4', stage);
      for (const step of result.checklist.filter(item => item.stage === stage)) {
        const row = append(group, 'div', '');
        row.className = 'clearance-step';
        append(row, 'strong', step.title);
        append(row, 'p', step.action);
        const source = sources.get(step.source);
        const link = append(row, 'a', source.title + ' ↗');
        link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.className = 'case-link';
        const label = append(row, 'label', '');
        label.className = 'review-toggle';
        const input = append(label, 'input', '');
        input.type = 'checkbox';
        input.checked = step.checked;
        input.setAttribute('aria-label', '已核对 ' + step.title);
        label.append('已核对');
        input.addEventListener('change', () => {
          if (input.checked) checked.add(step.id);
          else checked.delete(step.id);
          results.querySelector('p').textContent = '待核对 ' + result.checklist.filter(item => !checked.has(item.id)).length +
            ' 项 · 放行状态 ' + result.release;
        });
      }
    }
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('change', event => {
    if (event.target.name !== 'release') {
      checked.clear();
      form.elements.release.value = 'pending';
      if (event.target.name === 'market') form.elements.member.value = '';
    }
    status.textContent = '';
    render();
  });
  download.addEventListener('click', () => {
    const result = reviewClearance(snapshot(), getShipment());
    if (!result) return;
    const lines = [
      'Borderwise 进口清关清单', new Date().toISOString(), [result.marketLabel, result.member, result.mode].filter(Boolean).join(' · '),
      '放行状态 ' + result.release, ...result.pending, '',
      ...result.checklist.flatMap(item => [item.stage + ' · ' + (item.checked ? '已核对' : '待核对') + ' · ' + item.title, item.action, '']),
      ...result.sources.map(source => source.title + ' ' + source.url),
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'Borderwise-进口清关清单.txt'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  send.addEventListener('click', () => {
    const input = snapshot();
    const result = reviewClearance(input, getShipment());
    if (result) status.textContent = askAgent(input, result) || '';
  });

  return {
    snapshot,
    activate() { status.textContent = ''; render(); },
    hasDraft() { return Boolean(form.elements.market.value); },
    clear() { checked.clear(); form.reset(); status.textContent = ''; render(); },
  };
}
