import { reviewCustoms } from '../../../docs/customs-audit.js';
import { reviewClearance } from '../../../docs/import-clearance.js';
import { auditDocuments, normalizeDecision, summarizeDocumentAudit } from '../../../docs/trade-decision.js';

const parameters = { type: 'object', properties: {}, required: [], additionalProperties: false };
const noData = { status: 'needs_input', data: { note: '请先在工作台完成本票的资料录入或计算。' }, sources: [] };
const ok = (data, sources = []) => ({ status: 'ok', data, sources });

function checkedRoute(value) {
  const { nodes, source, hours, cost, currency, distanceKm, deadlineHours } = value ?? {};
  if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length > 10 || nodes.some(node => typeof node !== 'string' || !node.trim()) ||
      !['OSRM/OpenStreetMap 公路估算', '演示运输段', '用户录入的运输段'].includes(source) || !Number.isFinite(hours) || hours < 0) return null;
  return { nodes: nodes.map(node => node.slice(0, 45)), source, hours,
    ...(typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) && Number.isFinite(cost) && cost >= 0 && { cost, currency }),
    ...(Number.isFinite(distanceKm) && distanceKm >= 0 && { distanceKm }),
    ...(Number.isFinite(deadlineHours) && deadlineHours > 0 && { deadlineHours }) };
}

export function createBusinessSkillTools(kind) {
  if (kind === 'clearance') return [{
    name: 'review_import_clearance',
    description: '按本票进口市场与运输方式核对清关待办，返回美国、欧盟或大不列颠的官方参考入口',
    parameters,
    execute(_args, { shipment, logistics }) {
      const result = reviewClearance(logistics?.skill?.clearance, shipment);
      if (!result) return noData;
      const { sources, ...data } = result;
      return ok(data, sources.map(({ title, url }) => ({ title, url, kind: 'reference' })));
    },
  }];
  if (kind === 'documents') return [{
    name: 'review_shipment_documents',
    description: '比对本票录入的单证、商品主数据、实货记录和申报草单，逐项返回差异。',
    parameters,
    execute(_args, { logistics }) {
      const { documents } = normalizeDecision(logistics?.skill);
      return documents.length ? ok(summarizeDocumentAudit(documents)) : noData;
    },
  }];
  if (kind === 'customs') return [{
    name: 'review_customs_declaration',
    description: '执行八维度关务前置审核，核对录入的申报要素、估价口径、单证差异和账册差异。',
    parameters,
    execute(_args, { shipment, logistics }) {
      const input = logistics?.skill;
      if (!input?.customs || typeof input.customs !== 'object') return noData;
      const { documents } = normalizeDecision(input);
      return ok(reviewCustoms(input.customs, shipment ?? {}, auditDocuments(documents)), [
        { title: '中国国际贸易单一窗口', url: 'https://www.singlewindow.cn/', kind: 'reference' },
      ]);
    },
  }];
  if (kind === 'route') return [{
    name: 'review_route_plan',
    description: '整理用户在路线规划中已计算的方案、预计时长和费用来源。',
    parameters,
    execute(_args, { logistics }) {
      const route = checkedRoute(logistics?.skill?.route);
      return route ? ok(route) : noData;
    },
  }];
  return [];
}
