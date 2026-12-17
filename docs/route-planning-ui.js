import { ROUTE_MODES, optimizeNetwork, parseRouteLegs, parseRouteStops, planRoadRoute, searchRoutePlaces } from './route-planning.js';

const ROAD_EXAMPLE = 'Rotterdam | 4.48 | 51.92\nUtrecht | 5.12 | 52.09\nThe Hague | 4.30 | 52.07\nAmsterdam | 4.90 | 52.37';
const NETWORK_EXAMPLE = '苏州 | 120.59 | 31.30\n上海港 | 121.90 | 30.63\n法兰克福 | 8.68 | 50.11\n鹿特丹港 | 4.14 | 51.95\n杜伊斯堡 | 6.76 | 51.43';
const LEG_EXAMPLE = '苏州 | 上海港 | road | 240 | 4\n上海港 | 鹿特丹港 | ocean | 1200 | 696\n鹿特丹港 | 杜伊斯堡 | road | 450 | 6\n上海港 | 法兰克福 | air | 2800 | 22\n法兰克福 | 杜伊斯堡 | road | 350 | 5';
const quantity = value => String(Math.round(value * 100) / 100);
const deadline = value => value === '' ? null : Number(value);

function append(container, tag, content) {
  const node = container.ownerDocument.createElement(tag);
  node.textContent = content;
  container.append(node);
  return node;
}

export function createRouteWorkspace(root, askAgent) {
  const form = root.querySelector('form');
  const status = root.querySelector('[data-route-status]');
  const result = root.querySelector('[data-route-result]');
  const mapNode = root.querySelector('[data-route-map]');
  const mode = form.elements.method;
  const goal = form.elements.goal;
  const send = root.querySelector('[data-route-send]');
  const placeQuery = root.querySelector('[data-route-query]');
  const placeResults = root.querySelector('[data-route-places]');
  const placeStatus = root.querySelector('[data-route-place-status]');
  let placeRequest = null;
  let current = null, map = null, request = null;

  function resetResult() {
    request?.abort();
    request = null;
    current = null;
    map?.remove();
    map = null;
    mapNode.hidden = true;
    send.disabled = true;
    result.replaceChildren();
    status.textContent = '';
  }

  function updateMethod() {
    const road = mode.value === 'road';
    const legs = root.querySelector('[data-route-legs]');
    legs.hidden = road;
    for (const control of legs.querySelectorAll('input, textarea, select')) control.disabled = road;
    root.querySelector('[data-route-road]').hidden = !road;
    goal.replaceChildren(new Option('最快', 'time'), new Option(road ? '最短里程' : '最低费用', road ? 'distance' : 'cost'));
  }

  async function renderMap(stops, plan, road, signal) {
    await import('./vendor/leaflet/leaflet.js');
    if (signal.aborted || root.hidden) return;
    const L = globalThis.L;
    mapNode.hidden = false;
    map = L.map(mapNode, { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    const markers = stops.map(({ lat, lon }) => [lat, lon]);
    const route = road ? plan.points.map(([lon, lat]) => [lat, lon]) : markers;
    const line = L.polyline(route, { color: '#f5f5f5', weight: 4, dashArray: road ? null : '7 6' }).addTo(map);
    stops.forEach(({ name }, index) => {
      const tooltip = document.createElement('span');
      tooltip.textContent = (index + 1) + '. ' + name;
      L.circleMarker(markers[index], { radius: 5, color: '#fafafa', fillColor: '#171717', fillOpacity: 1 })
        .bindTooltip(tooltip).addTo(map);
    });
    map.fitBounds(line.getBounds(), { padding: [25, 25], maxZoom: 12, animate: false });
  }

  form.addEventListener('input', event => { if (event.target !== placeQuery) resetResult(); });
  mode.addEventListener('change', updateMethod);
  root.querySelector('[data-route-example]').addEventListener('click', () => {
    resetResult();
    const road = mode.value === 'road';
    form.elements.nodes.value = road ? ROAD_EXAMPLE : NETWORK_EXAMPLE;
    form.elements.legs.value = road ? '' : LEG_EXAMPLE;
    form.elements.deadline.value = road ? '' : '720';
    form.elements.transfer.value = road ? '' : '4';
    form.elements.currency.value = road ? '' : 'USD';
    goal.value = road ? 'time' : 'cost';
    form.elements.source.value = road ? 'entered' : 'example';
    status.textContent = road ? '已填入公路样例节点，可点击联网计算。' : '已填入演示运输段和费用。';
  });

  const lookup = root.querySelector('[data-route-lookup]');
  lookup.addEventListener('click', async () => {
    placeRequest?.abort();
    const controller = new AbortController();
    placeRequest = controller;
    placeStatus.textContent = '正在查询公开地点…';
    placeResults.replaceChildren();
    try {
      const places = await searchRoutePlaces(placeQuery.value, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
      if (placeRequest !== controller || root.hidden) return;
      placeStatus.textContent = places.length ? '选择地点加入节点。' : '未找到地点，请尝试包含城市或国家的名称。';
      for (const place of places) {
        const button = append(placeResults, 'button', place.name);
        button.type = 'button'; button.className = 'secondary-button';
        button.addEventListener('click', () => {
          resetResult();
          const nodes = form.elements.nodes;
          const line = place.name + ' | ' + place.lon.toFixed(5) + ' | ' + place.lat.toFixed(5);
          nodes.value = [nodes.value.trim(), line].filter(Boolean).join('\n');
          nodes.focus();
        });
      }
    } catch (error) {
      if (placeRequest === controller && !root.hidden) placeStatus.textContent = error instanceof TypeError ? '无法连接地点查询服务。' : error.message;
    }
  });
  placeQuery.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); lookup.click(); }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    resetResult();
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    const road = mode.value === 'road';
    const currency = form.elements.currency.value.trim().toUpperCase();
    const options = { goal: goal.value, deadline: deadline(form.elements.deadline.value), transferHours: Number(form.elements.transfer.value) || 0 };
    try {
      const stops = parseRouteStops(form.elements.nodes.value);
      const legs = road ? null : parseRouteLegs(form.elements.legs.value, stops);
      if (!road && legs.some(leg => leg.cost !== null) && !/^[A-Z]{3}$/.test(currency)) throw new Error('比较费用前，请填入运输段统一使用的三字母币种。');
      status.textContent = road ? '正在联网计算公路路径…' : '正在比较可行的运输段…';
      const plan = road ? await planRoadRoute(stops, options, signal) : optimizeNetwork(stops, legs, options);
      if (request !== controller || root.hidden) return;
      if (!plan) throw new Error('没有符合这些条件的路线。请核对节点连通性、费用缺项和时限。');
      const path = plan.order.map(index => stops[index]);
      const hours = quantity(plan.hours) + ' 小时';
      const measure = road ? quantity(plan.distance) + ' 公里' : plan.cost === null ? '总费用待补' : quantity(plan.cost) + ' ' + currency;
      current = {
        source: road ? 'OSRM/OpenStreetMap 公路估算' : form.elements.source.value === 'example' ? '演示运输段' : '用户录入的运输段',
        nodes: path.map(node => node.name), hours: Number(quantity(plan.hours)), deadlineHours: options.deadline,
        ...(road ? { distanceKm: Number(quantity(plan.distance)) } : { modes: plan.legs.map(leg => ROUTE_MODES[leg.mode]), cost: plan.cost, currency }),
      };
      append(result, 'h3', path.map(node => node.name).join(' → '));
      append(result, 'p', current.source + ' · ' + hours + ' · ' + measure);
      if (!road) {
        const list = append(result, 'ol', '');
        for (const leg of plan.legs) append(list, 'li', stops[leg.from].name + ' → ' + stops[leg.to].name + ' · ' + ROUTE_MODES[leg.mode] +
          ' · ' + leg.hours + ' 小时' + (leg.transferHours ? ' · 换装 ' + leg.transferHours + ' 小时' : '') +
          (leg.cost === null ? ' · 费用待补' : ' · ' + quantity(leg.cost) + ' ' + currency));
      }
      status.textContent = road ? '普通驾车距离与时效估算。最短里程按道路服务返回的各段最快路径比较，请复核车型限制。'
        : '地图虚线为节点连线示意。费用和时效以本次录入的运输段为准。';
      send.disabled = false;
      try { await renderMap(path, plan, road, signal); }
      catch { if (request === controller && !signal.aborted) status.textContent += ' 地图暂不可用。'; }
    } catch (error) {
      if (request !== controller || root.hidden) return;
      status.textContent = signal.aborted ? '道路服务请求超时，请稍后再试。' :
        error instanceof TypeError ? '无法连接道路服务，请检查网络后重试。' : error.message;
    } finally {
      if (request === controller) request = null;
    }
  });
  send.addEventListener('click', () => {
    if (current) status.textContent = askAgent(current) || status.textContent;
  });
  updateMethod();
  return {
    activate() { map?.invalidateSize(); },
    hasDraft() { return Boolean(form.elements.nodes.value.trim()); },
    deactivate() {
      placeRequest?.abort();
      placeRequest = null;
      if (request) {
        request.abort();
        request = null;
        if (!current) status.textContent = '';
      }
    },
    clear() { form.reset(); placeResults.replaceChildren(); placeStatus.textContent = ''; updateMethod(); resetResult(); },
  };
}
