const DAY_MS = 86_400_000;
const MAX_EVENTS = 100;
const CLASSIFICATIONS = new Set(['PLN', 'EST', 'ACT']);
const TRANSPORT_EVENTS = new Set(['ARRI', 'DEPA']);

const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : '';
}

const portCode = value => /^[A-Z]{2}[A-Z0-9]{3}$/.test(text(value, 12).toUpperCase()) ? value.trim().toUpperCase() : '';

function isoTimestamp(value) {
  const source = text(value, 45);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(source) ||
      !calendarDay(source.slice(0, 10))) return '';
  return Number.isFinite(Date.parse(source)) ? source : '';
}

function normalizeEvent(event) {
  const port = portCode(event?.port);
  const kind = event?.kind;
  const classification = event?.classification;
  const day = calendarDay(event?.day);
  if (!port || !TRANSPORT_EVENTS.has(kind) || !CLASSIFICATIONS.has(classification) || !day) return null;
  return {
    port, kind, classification, day,
    call: text(event.call, 80),
    reported: isoTimestamp(event.reported),
    id: text(event.id, 80),
  };
}

export function mergeTrackingEvents(current, imported) {
  const unique = new Map();
  for (const item of [...current, ...imported]) {
    const event = normalizeEvent(item);
    if (!event) continue;
    const key = JSON.stringify([event.port, event.call, event.kind, event.classification,
      event.id || event.day + '|' + event.reported]);
    const existing = unique.get(key);
    if (!existing || (Date.parse(event.reported) || 0) >= (Date.parse(existing.reported) || 0)) unique.set(key, event);
  }
  return [...unique.values()].sort((a, b) => (Date.parse(b.reported) || 0) - (Date.parse(a.reported) || 0)).slice(0, MAX_EVENTS);
}

export function readDcsaEvents(payload) {
  const items = Array.isArray(payload) ? payload : payload?.events;
  if (!Array.isArray(items) || items.length > 2000) throw new Error('请选择最多 2,000 条事件的 DCSA JSON 文件。');
  const imported = items.flatMap(item => {
    if (item?.eventType !== 'TRANSPORT' || !isoTimestamp(item.eventDateTime)) return [];
    const call = item.transportCall;
    if (call?.modeOfTransport && call.modeOfTransport !== 'VESSEL') return [];
    const event = normalizeEvent({
      port: call?.UNLocationCode ?? call?.location?.UNLocationCode,
      kind: item.transportEventTypeCode, classification: item.eventClassifierCode,
      day: item.eventDateTime.slice(0, 10), reported: item.eventCreatedDateTime, id: item.eventID,
      call: call?.transportCallID || text(call?.carrierImportVoyageNumber ?? call?.carrierVoyageNumber, 40) || '未提供挂靠编号',
    });
    return event ? [event] : [];
  });
  if (!imported.length) throw new Error('未发现有港口与日期的计划、预计或实际到港／离港事件。');
  return mergeTrackingEvents([], imported);
}

export function normalizeTracking(input) {
  return {
    port: portCode(input?.port),
    deadline: calendarDay(input?.deadline),
    planned: calendarDay(input?.planned),
    estimated: calendarDay(input?.estimated),
    actual: calendarDay(input?.actual),
    call: text(input?.call, 80),
    events: Array.isArray(input?.events) ? mergeTrackingEvents([], input.events.slice(0, MAX_EVENTS)) : [],
  };
}

export function trackingCalls(input) {
  return [...new Set(input.events.filter(event => event.port === input.port && event.kind === 'ARRI').map(event => event.call))];
}

function latestArrival(events, classification) {
  const candidates = events.filter(event => event.classification === classification);
  if (!candidates.length) return { day: '', ambiguous: false };
  const mostRecent = Math.max(...candidates.map(item => Date.parse(item.reported) || 0));
  const latest = candidates.filter(item => (Date.parse(item.reported) || 0) === mostRecent);
  const days = new Set(latest.map(item => item.day));
  return { day: days.size === 1 ? latest[0].day : '', ambiguous: days.size !== 1 };
}

export function trackingSummary(input) {
  const tracking = normalizeTracking(input);
  const calls = trackingCalls(tracking);
  const needsCall = calls.length > 1 && !calls.includes(tracking.call);
  const selected = needsCall ? null : calls.length > 1 ? tracking.call : calls[0];
  const events = tracking.events.filter(event => event.port === tracking.port && event.kind === 'ARRI' && event.call === selected);
  const latest = ['PLN', 'EST', 'ACT'].map(classification => latestArrival(events, classification));
  const dates = Object.fromEntries(['planned', 'estimated', 'actual'].map((key, index) => [key, tracking[key] || latest[index].day]));
  const latestEstimateTime = Math.max(...events.filter(item => item.classification === 'EST').map(item => Date.parse(item.reported) || 0));
  const previousEstimate = !tracking.estimated && dates.estimated && latestArrival(events.filter(item =>
    item.reported && item.day !== dates.estimated && Date.parse(item.reported) < latestEstimateTime), 'EST').day;
  return { port: tracking.port, deadline: tracking.deadline, ...dates, previousEstimate: previousEstimate || '',
    missingPort: tracking.events.length > 0 && !tracking.port, needsCall,
    missingArrival: Boolean(tracking.port && tracking.events.length && !calls.length && !dates.estimated && !dates.actual),
    ambiguous: latest.some((item, index) => item.ambiguous && !tracking[['planned', 'estimated', 'actual'][index]]) };
}

export function evaluateTracking(input, todayValue) {
  const { port, deadline: due, planned, estimated, actual } = normalizeTracking(input);
  const dates = { planned, estimated, actual };
  const alerts = [];
  const add = (level, title, action) => alerts.push({ level, title, action });

  if (input?.missingPort === true && !port) add('info', '缺少目的港代码', '填写目标港口 UN/LOCODE，避免使用中转港船期。');
  if (input?.missingArrival === true && port) add('medium', '导入文件没有该目的港的到港事件', '核对港口代码，或向承运商获取包含该港到港事件的更新。');
  if (input?.needsCall === true) add('medium', '同一目的港有多个船舶挂靠记录', '选择与本票货对应的挂靠记录后再核对到港时间。');
  if (input?.ambiguous === true) {
    add('medium', '同类事件有多个日期', '核对承运商原始事件，确认有效日期后可手动填写。');
  }

  const today = calendarDay(todayValue);
  const observed = dates.actual && dates.actual <= today ? dates.actual : '';
  if (dates.actual && today && dates.actual > today) {
    add('medium', '实际到港日期晚于今天', '核对该记录是预计还是实际事件。');
  }
  const arrival = observed || dates.estimated;
  if (due && arrival > due) {
    add('high', observed ? '实际到港晚于最晚到港日' : '预计到港晚于最晚到港日',
      '向承运商确认原因及最新安排，并核对提货、清关和客户交付计划。');
  } else if (due && today > due && !observed) {
    add('high', '最晚到港日已过，尚无有效到港实绩', '向承运商确认实际是否到港，及时更新记录。');
  }
  const delayDays = arrival && dates.planned ? (Date.parse(arrival) - Date.parse(dates.planned)) / DAY_MS : null;
  if (delayDays > 0) {
    add('medium', (observed ? '实际' : '预计') + '到港比计划晚 ' + delayDays + ' 天', '核对滞箱、仓储与交付安排是否受影响。');
  }
  const previous = calendarDay(input?.previousEstimate);
  if (!observed && previous && dates.estimated > previous) {
    add('medium', '承运商预计到港日期再次推迟', '上一条不同的预计到港日期为 ' + previous + '，最新记录为 ' + dates.estimated + '。');
  }
  if (!observed && dates.estimated && today > dates.estimated) {
    add('medium', '预计到港日已过', '核对承运商最新船期或实际到港记录。');
  }
  return { port, deadline: due, ...dates, delayDays, alerts };
}
