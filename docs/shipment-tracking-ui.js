import { mergeTrackingEvents, normalizeTracking, readDcsaEvents, trackingCalls, trackingSummary } from './shipment-tracking.js';

export function createTrackingPanel(root, onChange) {
  root.innerHTML = `
    <h3 id="trackingTitle">到港追踪与预警</h3>
    <p>填入承运商更新，或导入同一票货的 DCSA Track &amp; Trace JSON。按港口当地日期填写。记录保存在此浏览器，相关 AI 提问只附带港口和日期摘要。</p>
    <form class="form-grid" data-tracking-form>
      <label>目的港 UN/LOCODE<input name="port" maxlength="5" placeholder="例：DEHAM" autocapitalize="characters"></label>
      <label>最晚到港日<input type="date" name="deadline"></label>
      <label>计划到港日<input type="date" name="planned"></label>
      <label>预计到港日<input type="date" name="estimated"></label>
      <label>实际到港日<input type="date" name="actual"></label>
      <label data-tracking-call hidden>目的港挂靠<select name="call"></select></label>
    </form>
    <div class="workflow-form-actions">
      <button type="button" class="secondary-button" data-tracking-import>导入 DCSA 事件</button>
      <button type="button" class="secondary-button" data-tracking-clear>清除已导入事件</button>
    </div>
    <input type="file" accept=".json,application/json" data-tracking-file hidden>
    <p data-tracking-status role="status"></p>
    <p data-tracking-summary></p>
    <details data-tracking-history hidden><summary>导入的到港与离港记录</summary><ul></ul></details>`;

  const form = root.querySelector('[data-tracking-form]');
  const fileInput = root.querySelector('[data-tracking-file]');
  const status = root.querySelector('[data-tracking-status]');
  const callLabel = root.querySelector('[data-tracking-call]');
  const callSelect = form.elements.namedItem('call');
  const history = root.querySelector('[data-tracking-history]');
  const clear = root.querySelector('[data-tracking-clear]');
  let state = normalizeTracking();
  let loadRun = 0;
  function setFields() {
    for (const field of ['port', 'deadline', 'planned', 'estimated', 'actual']) form.elements.namedItem(field).value = state[field];
  }

  function stored() {
    return state.events.length || state.port || state.deadline || state.planned || state.estimated || state.actual ? state : null;
  }

  function render() {
    const calls = trackingCalls(state);
    callLabel.hidden = calls.length < 2;
    const options = [''].concat(calls);
    if (options.join('\t') !== [...callSelect.options].map(option => option.value).join('\t')) {
      callSelect.replaceChildren(...options.map(call => new Option(call || '选择本票货的挂靠记录', call)));
    }
    callSelect.value = calls.includes(state.call) ? state.call : '';
    const summary = trackingSummary(state);
    const dates = [['计划', summary.planned], ['预计', summary.estimated], ['实际', summary.actual]]
      .map(([label, day]) => label + ' ' + (day || '待补')).join(' · ');
    root.querySelector('[data-tracking-summary]').textContent = state.events.length || summary.planned || summary.estimated || summary.actual ?
      (summary.port ? summary.port + ' · ' : '') + dates + '。手动日期优先。' : '';
    history.hidden = !state.events.length;
    clear.disabled = !state.events.length;
    const labels = { ACT: '实际', EST: '预计', PLN: '计划', ARRI: '到港', DEPA: '离港' };
    const preferred = state.port ? state.events.filter(event => event.port === state.port) : state.events;
    history.querySelector('ul').replaceChildren(...preferred.slice(0, 20).map(event => {
      const item = document.createElement('li');
      item.textContent = event.port + ' · ' + labels[event.classification] + labels[event.kind] + ' · ' + event.day +
        (event.reported ? '（发布 ' + event.reported + '）' : '');
      return item;
    }));
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', () => {
    state = normalizeTracking({ ...Object.fromEntries(new FormData(form)), events: state.events });
    render();
    onChange();
  });
  root.querySelector('[data-tracking-import]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    const run = ++loadRun;
    status.textContent = '正在读取追踪事件…';
    try {
      if (!file.size || file.size > 512 * 1024) throw new Error('请选择不超过 512 KB 的非空 JSON 文件。');
      const imported = readDcsaEvents(JSON.parse(await file.text()));
      if (run !== loadRun || root.closest('[role=dialog]')?.hidden) return;
      state.events = mergeTrackingEvents(state.events, imported);
      status.textContent = '已读取 ' + imported.length + ' 条可用事件。请核对对应的目的港、挂靠和本票货。';
      render();
      onChange();
    } catch (error) {
      if (run === loadRun) status.textContent = error instanceof SyntaxError ? '无法解析 JSON 文件。' : error.message;
    }
  });
  clear.addEventListener('click', () => {
    loadRun++;
    state.events = [];
    state.call = '';
    status.textContent = '已清除导入事件，保留手动日期。';
    render();
    onChange();
  });

  render();
  return {
    load(input) {
      loadRun++;
      state = normalizeTracking(input);
      status.textContent = '';
      setFields();
      render();
    },
    stored,
    snapshot() {
      return stored() ? trackingSummary(state) : null;
    },
  };
}
