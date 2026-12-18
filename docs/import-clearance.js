export const CLEARANCE_MARKETS = { US: '美国', EU: '欧盟', GB: '英国（大不列颠）' };
export const CLEARANCE_MODES = { ocean: '海运', air: '空运', road: '公路', rail: '铁路', parcel: '快件' };
export const EU_MEMBERS = {
  AT: '奥地利', BE: '比利时', BG: '保加利亚', HR: '克罗地亚', CY: '塞浦路斯',
  CZ: '捷克', DK: '丹麦', EE: '爱沙尼亚', FI: '芬兰', FR: '法国', DE: '德国',
  GR: '希腊', HU: '匈牙利', IE: '爱尔兰', IT: '意大利', LV: '拉脱维亚', LT: '立陶宛',
  LU: '卢森堡', MT: '马耳他', NL: '荷兰', PL: '波兰', PT: '葡萄牙', RO: '罗马尼亚',
  SK: '斯洛伐克', SI: '斯洛文尼亚', ES: '西班牙', SE: '瑞典',
};

const SOURCES = {
  cbp: { title: 'CBP 进口指南', url: 'https://www.cbp.gov/trade/basic-import-export/importing-into-united-states' },
  ace: { title: 'CBP ACE', url: 'https://www.cbp.gov/trade/automated' },
  isf: { title: '美国 19 CFR 第 149 部分 · ISF', url: 'https://www.ecfr.gov/current/title-19/chapter-I/part-149' },
  hts: { title: 'USITC 美国税则', url: 'https://hts.usitc.gov/' },
  fda: { title: 'FDA 进口项目', url: 'https://www.fda.gov/industry/import-program' },
  eu: { title: 'EU Access2Markets', url: 'https://trade.ec.europa.eu/access-to-markets/en/home' },
  eori: { title: '欧盟委员会 EORI', url: 'https://taxation-customs.ec.europa.eu/customs/customs-procedures-import-and-export/customs-operations/economic-operators-registration-and-identification-number-eori_en' },
  ics2: { title: '欧盟委员会 ICS2', url: 'https://taxation-customs.ec.europa.eu/customs/customs-security/import-control-system-2_en' },
  gb: { title: 'GOV.UK 进口指南', url: 'https://www.gov.uk/import-goods-into-uk' },
  cds: { title: 'GOV.UK Customs Declaration Service', url: 'https://www.gov.uk/guidance/get-access-to-the-customs-declaration-service' },
  ukens: { title: 'GOV.UK 入境摘要申报', url: 'https://www.gov.uk/guidance/making-an-entry-summary-declaration' },
  uktariff: { title: '英国 Trade Tariff', url: 'https://www.trade-tariff.service.gov.uk/' },
};

const steps = {
  US: [
    ['party', '到货前', '进口商、报关行与海关保证', '确认 Importer of Record、报关代理授权及适用的海关保证安排', 'cbp'],
    ['isf', '到货前', '海运 ISF', '核对 19 CFR Part 149 是否适用，确认责任方、申报时点与回执', 'isf'],
    ['entry', '申报', 'ACE 进口申报', '与报关行核对申报类型、运输单据与入境申报数据，并跟踪 ACE 回执', 'ace'],
    ['tax', '申报', 'HTSUS 与税费', '按完整税号、原产地及估价复核基础税、附加税、贸易救济措施和费用', 'hts'],
    ['agency', '申报', '其他监管机构要求', '根据商品核对 PGA 许可、数据和查验条件，例如适用时的 FDA 或 USDA 要求', 'fda'],
    ['release', '放行与归档', '放行、提货与 Entry Summary', '区分 CBP 放行、其他机构状态、承运商提货条件及 Entry Summary 后续事项', 'ace'],
  ],
  EU: [
    ['party', '到货前', '进口方、代理与 EORI', '确认申报成员国、经济运营者 EORI 及代理授权和代理方式', 'eori'],
    ['security', '到货前', 'ICS2 与 ENS', '按运输方式和首入境安排核对 ENS 责任方、提交时点和回执', 'ics2'],
    ['entry', '申报', '进口申报或过境', '确认成员国申报系统、海关程序、商品编码、原产地及所需随附文件', 'eu'],
    ['tax', '申报', 'TARIC、关税与进口 VAT', '核对 TARIC 措施、优惠资格和当地进口 VAT，记录估价口径及税费责任', 'eu'],
    ['agency', '申报', '产品准入与许可证件', '按货物及成员国核对产品监管、检验或许可证件等要求', 'eu'],
    ['release', '放行与归档', '海关放行与后续义务', '核对申报参考号、放行回执、提货条件及适用的税务申报和档案义务', 'eu'],
  ],
  GB: [
    ['party', '到货前', '进口方、代理与 GB EORI', '确认大不列颠进口主体、GB EORI 和代理授权，另核对北爱尔兰适用流程', 'gb'],
    ['security', '到货前', '入境安全申报', '按路线和运输安排核对 ENS 是否适用，确认责任方、时限与回执', 'ukens'],
    ['entry', '申报', 'CDS 进口申报', '核对海关程序、单证、申报方和 CDS 回执，适用时另核口岸货运流程', 'cds'],
    ['tax', '申报', '英国税则、关税与进口 VAT', '按贸易税则核对税率、附加措施、估价与原产地，以及进口 VAT 处理方式', 'uktariff'],
    ['agency', '申报', '商品准入与证件', '确认商品是否需要许可证、证书或额外检查', 'gb'],
    ['release', '放行与归档', '放行、提货与归档', '核对海关及承运商状态，保留申报、放行和税务资料', 'cds'],
  ],
};

const selected = (list, value) => typeof value === 'string' && Object.hasOwn(list, value) ? value : '';
const filled = value => typeof value === 'string' && Boolean(value.trim());
const RELEASE = { pending: '尚未确认', inspection: '查验或补件', released: '已取得放行回执' };

export function normalizeClearance(input) {
  const market = selected(CLEARANCE_MARKETS, input?.market);
  const mode = selected(CLEARANCE_MODES, input?.mode);
  const member = market === 'EU' ? selected(EU_MEMBERS, input?.member) : '';
  const release = selected(RELEASE, input?.release) || 'pending';
  const review = Array.isArray(input?.review) ? input.review : [];
  const applicable = steps[market]?.filter(([id]) => id !== 'isf' || !mode || mode === 'ocean' || mode === 'parcel') ?? [];
  return { market, mode, member, release, review: applicable.map(([id]) => id).filter(id => review.includes(id)) };
}

export function clearanceForQuestion(question, current) {
  if (!/清关|海关放行|\b(?:customs clearance|import clearance)\b/i.test(question)) return null;
  if (/北爱尔兰|Northern Ireland/i.test(question)) return null;
  const memberMatches = Object.keys(EU_MEMBERS).filter(code => question.includes(EU_MEMBERS[code]));
  const markets = [
    /美国|\b(?:US|USA|United States)\b/i.test(question) ? 'US' : '',
    memberMatches.length || /欧盟|欧洲|\b(?:EU|European Union)\b/i.test(question) ? 'EU' : '',
    /英国|大不列颠|\b(?:UK|GB|United Kingdom|Britain)\b/i.test(question) ? 'GB' : '',
  ].filter(Boolean);
  if (markets.length > 1 || memberMatches.length > 1) return null;
  const market = markets[0] || current?.market;
  if (!market) return null;
  const modes = Object.entries(CLEARANCE_MODES).filter(([, label]) => question.includes(label));
  const matchingMarket = current?.market === market;
  const mode = modes.length === 1 ? modes[0][0] : !modes.length && matchingMarket ? current.mode : '';
  const member = memberMatches[0] || (matchingMarket ? current.member : '');
  const sameEntry = modes.length < 2 && matchingMarket && current.mode === mode && current.member === member;
  return normalizeClearance({ ...(sameEntry ? current : {}), market, mode, member });
}

export function reviewClearance(input, shipment = {}) {
  const { market, mode, member, release, review } = normalizeClearance(input);
  if (!market) return null;
  const sequence = steps[market].filter(([id]) => id !== 'isf' || !mode || mode === 'ocean' || mode === 'parcel');
  const checklist = sequence.map(([id, stage, title, action, source]) => ({
    id, stage, title, action, source, checked: review.includes(id),
  }));
  const pending = [];
  if (!mode) pending.push('待确认运输方式');
  if (market === 'EU' && !member) pending.push('待指定进口申报成员国');
  if (!filled(shipment?.product)) pending.push('待填写货物名称和规格资料');
  if (!filled(shipment?.origin)) pending.push('待核对原产地及依据');
  if (!filled(shipment?.hs) || !/^\d{6,12}$/.test(shipment.hs.replace(/[.\s]/g, ''))) pending.push('待提供供人工复核的完整税号');
  if (release === 'inspection') pending.push('已记录查验或补件，请核对回执要求并跟进');
  if (release === 'released' && !review.includes('release')) pending.push('已录入放行状态，请核对回执和实际提货条件');
  const sources = [...new Set(checklist.map(item => item.source))]
    .map(id => ({ id, ...SOURCES[id] }));
  return {
    market, marketLabel: CLEARANCE_MARKETS[market], member: EU_MEMBERS[member] || '', mode: CLEARANCE_MODES[mode] || '',
    release: RELEASE[release], checklist, pending, sources,
  };
}
