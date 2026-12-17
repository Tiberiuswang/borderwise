export const CUSTOMS_DIMENSIONS = {
  parties: ['主体资质', '核对收发货人、企业备案、供应商合同及报关委托授权。'],
  admission: ['商品准入', '核对禁限范围、许可证件、证书效期、标签及申报市场的准入要求。'],
  classification: ['商品归类', '核对适用税则、品目条文、类章注释、材质与用途，保留归类依据。'],
  elements: ['申报要素', '对照实物、包装和说明书核对品名、品牌、规格、成分与用途。'],
  documents: ['单证与实货一致性', '对照合同、发票、装箱单、提运单、商品主数据、实物和申报草单。'],
  valuation: ['价格和原产地', '核对计价口径、贸易术语、估价调整及实际生产地证明。'],
  procedure: ['监管方式', '核对监管方式、征免条件、流向及适用的一线或二线手续。'],
  ledger: ['关务账册与库存', '按 SKU 和相同单位核对库存、调拨、账册及随附资料版本。'],
};

export const CUSTOMS_FLOWS = {
  general: '一般贸易 / 其他', bonded: '保税业务',
  hainan1: '海南一线 · 境外与海南', hainan2: '海南二线 · 海南与内地', hainanRetail: '海南离岛免税零售',
};

export const CUSTOMS_FIELDS = {
  reference: '本票业务编号', port: '申报口岸', regime: '拟申报监管方式', importer: '申报主体 / 收货人',
  sku: 'SKU', hs: '拟申报 HS 编码', brand: '品牌', specification: '规格型号', composition: '材质 / 成分',
  use: '用途', originProof: '原产地证明或核对记录', attachments: '随附证件或原始单证编号',
  legalUnit: '法定计量单位', legalQuantity: '法定数量', quantity: '成交数量', unit: '成交单位',
  packages: '包装件数', unitsPerPackage: '每包装成交单位数',
  currency: '估价币种', invoice: '成交价', freight: '尚未计入的运输相关费用',
  insurance: '尚未计入的保险费', adjustment: '其他已核对的估价调整（可为负）',
  ledgerUnit: '账册计量单位', opening: '期初库存', inbound: '入库', sales: '销售出库',
  transfers: '调拨出库', actualStock: '期末实盘',
};

const clean = (value, limit = 120) => typeof value === 'string' ? value.normalize('NFKC').trim().slice(0, limit) : '';

export function normalizeCustoms(input) {
  const flow = Object.hasOwn(CUSTOMS_FLOWS, input?.flow) ? input.flow : '';
  const fields = Object.fromEntries(Object.keys(CUSTOMS_FIELDS).map(key => [key, clean(input?.[key])]).filter(([, value]) => value));
  const evidence = Object.fromEntries(Object.keys(CUSTOMS_DIMENSIONS).map(key => [key, clean(input?.evidence?.[key], 180)]).filter(([, value]) => value));
  return { flow, fields, evidence };
}

function number(value, { negative = false, decimals = 3 } = {}) {
  const text = clean(value);
  return new RegExp('^' + (negative ? '-?' : '') + '\\d{1,9}(?:\\.\\d{1,' + decimals + '})?$').test(text) ? Number(text) : null;
}

function amounts(fields, names, options) {
  return names.map(name => number(fields[name], options));
}

export function reviewCustoms(input = {}, shipment = {}, documentAudit = null) {
  const { flow, fields, evidence } = normalizeCustoms({ ...input?.fields, ...input, evidence: input?.evidence });
  const dimensions = Object.entries(CUSTOMS_DIMENSIONS).map(([id, [title, task]]) => ({
    id, title, task, evidence: evidence[id] ?? '', issues: [],
  }));
  function issue(id, text) { dimensions.find(item => item.id === id).issues.push(text); }
  const { hs = shipment.hs, port, currency, ledgerUnit } = fields;
  if (!fields.importer) issue('parties', '未填写本票申报主体。');
  if (!fields.attachments) issue('admission', '未登记随附证件或原始单证。');
  if (!hs || !/^\d{6,12}$/.test(hs.replace(/[.\s]/g, ''))) issue('classification', '缺少格式可核对的拟申报 HS 编码。');
  else if (/^hainan/.test(flow) && hs.replace(/[.\s]/g, '').length !== 10) issue('classification', '请核对海南申报适用的完整中国税号及其他编码要求。');
  for (const key of ['brand', 'specification', 'composition', 'use']) {
    if (!fields[key]) issue('elements', '待核对 ' + CUSTOMS_FIELDS[key] + ' 及其是否为本票适用的申报要素。');
  }
  if (!fields.legalUnit || number(fields.legalQuantity) === null) issue('elements', '请核对法定数量及计量单位，按适用税号确认。');
  if (!flow || !port || !fields.regime) issue('procedure', '待确认业务流向、申报口岸或监管方式。');
  if (/^hainan/.test(flow)) issue('procedure', '按海南当前适用政策核对商品范围、货物流向、监管方式和征免条件。');
  if (!shipment.origin || !fields.originProof) issue('valuation', '根据生产证明和原产地规则核对实际原产国及其依据。');
  const [quantity, packages, unitsPerPackage] = amounts(fields, ['quantity', 'packages', 'unitsPerPackage']);
  const converted = packages !== null && unitsPerPackage !== null && Number.isInteger(packages) && unitsPerPackage > 0 && fields.unit ?
    packages * unitsPerPackage : null;
  if (quantity !== null && converted !== null && Math.abs(quantity - converted) > 0.000001) {
    issue('documents', '包装换算数量与成交数量不一致。复核包装与实货记录。');
  }
  const differences = documentAudit?.checks.filter(item => item.status !== 'match') || [];
  if (differences.length) issue('documents', '单证审核有 ' + differences.length + ' 项差异或待复核项。');
  if (!documentAudit?.checks.length) issue('documents', '请建立本票的单证交叉审核记录。');

  const [invoice, freight, insurance] = amounts(fields, ['invoice', 'freight', 'insurance'], { decimals: 2 });
  const adjustment = number(fields.adjustment, { negative: true, decimals: 2 });
  const rawValuation = [invoice, freight, insurance, adjustment].every(value => value !== null) ?
    [invoice, freight, insurance, adjustment].reduce((sum, value) => sum + Math.round(value * 100), 0) : -1;
  const valuation = /^[A-Z]{3}$/.test(currency?.toUpperCase() ?? '') && rawValuation >= 0 ? rawValuation / 100 : null;
  if (valuation === null) issue('valuation', '计价复核尚需统一币种、成交价及完整的未计入费用。确认无该项时填 0。');

  const stock = amounts(fields, ['opening', 'inbound', 'sales', 'transfers', 'actualStock']);
  let ledger = null;
  if (!fields.sku || !ledgerUnit || stock.some(value => value === null)) issue('ledger', '需同一 SKU、同一单位和完整账册数据才能计算库存差异。');
  else {
    const [opening, inbound, sales, transfers, actual] = stock.map(value => Math.round(value * 1000));
    const expected = opening + inbound - sales - transfers;
    ledger = { unit: ledgerUnit, expected: expected / 1000, actual: actual / 1000, variance: (actual - expected) / 1000 };
    if (expected !== actual || expected < 0) issue('ledger', '理论期末库存与实盘不符，或账面为负数。查明原因并留痕。');
  }
  return {
    flow: CUSTOMS_FLOWS[flow] || '', dimensions, reference: fields.reference ?? '', valuation,
    currency: currency?.toUpperCase() ?? '', converted, unit: fields.unit ?? '', ledger,
  };
}
