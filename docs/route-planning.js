export const ROUTE_MODES = Object.freeze({ road: '公路', ocean: '海运', rail: '铁路', air: '空运' });
export const ROAD_PROVIDER = 'https://router.project-osrm.org';

export async function searchRoutePlaces(name, signal, fetchImpl = globalThis.fetch) {
  const query = name.trim();
  if (query.length < 2 || query.length > 80) throw new Error('输入 2 至 80 字的公开城市或地点名称。');
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name: query, count: '5', language: 'zh', format: 'json' });
  const response = await fetchImpl(url, { signal, credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('地点查询服务暂不可用。');
  const data = await response.json();
  return (Array.isArray(data.results) ? data.results : []).slice(0, 5).flatMap(place => {
    const components = [place.name, place.admin1, place.country].filter(value => typeof value === 'string');
    const name = [...new Set(components)].join('，').replace(/[|\r\n]/g, ' ').slice(0, 45);
    const { longitude: lon, latitude: lat } = place;
    return name && Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 85 ? [{ name, lon, lat }] : [];
  });
}

const numeric = value => String(value ?? '').trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const score = (result, goal) => goal === 'cost' ? result.cost : goal === 'distance' ? result.distance : result.hours;

export function parseRouteStops(text) {
  const stops = text.trim().split(/\r?\n/).filter(line => line.trim()).map(line => {
    const [name, longitude, latitude, ...extra] = line.split('|').map(value => value.trim());
    const lon = numeric(longitude), lat = numeric(latitude);
    if (!name || name.length > 45 || lon === null || lat === null || Math.abs(lon) > 180 || Math.abs(lat) > 85 || extra.length) {
      throw new Error('每个节点填写「名称 | 经度 | 纬度」，请核对坐标。');
    }
    return { name, lon, lat };
  });
  if (stops.length < 2 || stops.length > 10 || new Set(stops.map(stop => stop.name)).size !== stops.length) {
    throw new Error('请填写 2 至 10 个名称不同的节点。首行为起点，末行为终点。');
  }
  return stops;
}

export function parseRouteLegs(text, stops) {
  const names = new Map(stops.map((stop, index) => [stop.name, index]));
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  if (!lines.length || lines.length > 30) throw new Error('请录入 1 至 30 个可用航段或运输段。');
  return lines.map(line => {
    const [fromName, toName, mode, costText, hoursText, ...extra] = line.split('|').map(value => value.trim());
    const from = names.get(fromName), to = names.get(toName);
    const cost = numeric(costText), hours = numeric(hoursText);
    if (from === undefined || to === undefined || from === to || !Object.hasOwn(ROUTE_MODES, mode) ||
        (cost !== null && (cost < 0 || cost > 1e9)) || (cost === null && costText) ||
        hours === null || hours <= 0 || hours > 10000 || extra.length) {
      throw new Error('运输段填写「起点 | 终点 | 方式 | 费用 | 小时」。费用未知可留空，方式填 road、ocean、rail 或 air。');
    }
    return { from, to, mode, cost, hours };
  });
}

function choose(results, candidate, goal, deadline) {
  if (deadline !== null && candidate.hours > deadline) return;
  if (score(candidate, goal) === null) return;
  const best = results[0];
  if (!best || score(candidate, goal) < score(best, goal) ||
      (score(candidate, goal) === score(best, goal) && candidate.hours < best.hours)) results[0] = candidate;
}

export function optimizeNetwork(stops, legs, { goal, deadline = null, transferHours = 0 }) {
  const best = [];
  let visits = 0;
  function walk(order, chain, hours, cost) {
    if (++visits > 100000) throw new Error('候选组合过多，请减少重复运输段。');
    const position = order.at(-1);
    if (position === stops.length - 1) {
      choose(best, { order, legs: chain, hours, cost }, goal, deadline);
      return;
    }
    for (const leg of legs) {
      if (leg.from !== position || order.includes(leg.to) || (goal === 'cost' && leg.cost === null)) continue;
      const change = chain.length && chain.at(-1).mode !== leg.mode ? transferHours : 0;
      const nextHours = hours + leg.hours + change;
      if (deadline !== null && nextHours > deadline) continue;
      walk([...order, leg.to], [...chain, { ...leg, transferHours: change }], nextHours,
        cost === null || leg.cost === null ? null : cost + leg.cost);
    }
  }
  walk([0], [], 0, 0);
  return best[0] || null;
}

export function optimizeRoad(stops, durations, distances, { goal, deadline = null }) {
  if (stops.length > 8) throw new Error('公路优化最多支持 8 个节点。');
  const best = [];
  function walk(order, remaining, hours, distance) {
    const from = order.at(-1);
    for (const to of remaining.length ? remaining : [stops.length - 1]) {
      const seconds = durations?.[from]?.[to], meters = distances?.[from]?.[to];
      if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(meters) || meters < 0) continue;
      const nextHours = hours + seconds / 3600;
      if (deadline !== null && nextHours > deadline) continue;
      const nextDistance = distance + meters / 1000;
      if (!remaining.length) choose(best, { order: [...order, to], hours: nextHours, distance: nextDistance }, goal, deadline);
      else walk([...order, to], remaining.filter(index => index !== to), nextHours, nextDistance);
    }
  }
  walk([0], stops.slice(1, -1).map((_, index) => index + 1), 0, 0);
  return best[0] || null;
}

async function osrmRequest(method, stops, options, signal, fetchImpl) {
  const coordinates = stops.map(({ lon, lat }) => lon.toFixed(5) + ',' + lat.toFixed(5)).join(';');
  const endpoint = new URL('/' + method + '/v1/driving/' + coordinates, ROAD_PROVIDER);
  endpoint.search = new URLSearchParams(options);
  const response = await fetchImpl(endpoint, { signal, credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new Error('道路服务暂时不可用（HTTP ' + response.status + '）。');
  const result = await response.json();
  if (result.code !== 'Ok') throw new Error('道路服务未找到可用路径，请核对节点坐标。');
  return result;
}

export async function planRoadRoute(stops, options, signal, fetchImpl = globalThis.fetch) {
  if (stops.length > 8) throw new Error('公路优化最多支持 8 个节点。');
  const started = Date.now();
  const matrix = await osrmRequest('table', stops, { annotations: 'duration,distance', radiuses: stops.map(() => 2000).join(';') }, signal, fetchImpl);
  const result = optimizeRoad(stops, matrix.durations, matrix.distances, options);
  if (!result) return null;
  const wait = 1000 - (Date.now() - started);
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  signal?.throwIfAborted();
  const route = await osrmRequest('route', result.order.map(index => stops[index]), {
    geometries: 'geojson', overview: 'simplified', steps: 'false', radiuses: stops.map(() => 2000).join(';'),
  }, signal, fetchImpl);
  const path = route.routes?.[0];
  if (!path || !Number.isFinite(path.duration) || path.duration < 0 || !Number.isFinite(path.distance) || path.distance < 0 ||
      !Array.isArray(path.geometry?.coordinates) || path.geometry.coordinates.length < 2 ||
      path.geometry.coordinates.some(point => !Array.isArray(point) || point.length !== 2 ||
        !point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90)) {
    throw new Error('道路服务暂未返回可显示的路线。');
  }
  if (options.deadline !== null && path.duration / 3600 > options.deadline) {
    throw new Error('完整路径的预计耗时超过时限。请调整节点或时限后重算。');
  }
  return { ...result, hours: path.duration / 3600, distance: path.distance / 1000, points: path.geometry.coordinates };
}
