const LABELS = {
  product: ['商品名称', '货物名称', '品名', '产品名称', '货物描述', '商品描述', 'product', 'product name', 'description', 'description of goods', 'goods description', 'item description'],
  hs: ['hs 编码', '海关编码', '商品编码', '税则号', 'hs', 'hs code', 'hts code', 'tariff code', 'commodity code'],
  origin: ['原产地', '原产国', 'country of origin', 'origin country', 'origin', 'made in'],
  exportCountry: ['出口地', '出口国', '发货国', 'country of export', 'export country', 'country of dispatch'],
  destination: ['目的地', '目的国', '进口国', 'country of destination', 'destination country', 'destination', 'country of import'],
  consignee: ['收货方', '收货人', '买方', 'consignee', 'buyer', 'bill to', 'ship to'],
  value: ['货值', '申报货值', '发票总额', '货物总价', '合计金额', '总金额', 'invoice total', 'total invoice value', 'total amount', 'declared value', 'goods value', 'grand total'],
  currency: ['币种', '货币', '结算币种', 'currency', 'invoice currency'],
  incoterm: ['贸易术语', '国际贸易术语', '交货术语', '交货条件', 'incoterm', 'incoterms', 'incoterms 2020', 'delivery terms', 'terms of delivery', 'trade terms'],
  transport: ['运输方式', '运输模式', 'mode of transport', 'transport mode', 'shipping mode'],
  material: ['商品材质与用途', '材质及用途', '材质与用途', 'material and use'],
  documents: ['已有单证', 'documents'],
  notes: ['其他说明', '备注', 'notes', 'remarks'],
};

const labelKey = value => value.normalize('NFKC').trim().toLowerCase().replace(/[\s_:\-./()]+/g, '');
const fieldsByLabel = new Map(Object.entries(LABELS).flatMap(([key, labels]) => labels.map(label => [labelKey(label), key])));
const auditLabels = new Map([...fieldsByLabel, ...Object.entries({
  packages: ['总件数', '包装件数', '箱数', 'number of packages', 'total packages', 'no of packages', 'total cartons'],
  grossWeight: ['毛重', '总毛重', 'gross weight', 'total gross weight'],
  netWeight: ['净重', '总净重', 'net weight', 'total net weight'],
  value: ['订单总额', 'order total', 'purchase order total'],
  sku: ['sku', 'sku 编码', 'sku code', '库存货号'],
  specification: ['规格', '型号', '规格型号', 'specification', 'model'],
  brand: ['品牌', 'brand'],
  seller: ['卖方', '供应商', 'seller', 'supplier'],
  buyer: ['买方', 'buyer', 'bill to'],
  shipper: ['发货人', '发货方', 'shipper', 'consignor'],
  quantity: ['成交数量', '商品数量', '数量', 'quantity', 'qty'],
  unitPrice: ['单价', '成交单价', 'unit price'],
  supervision: ['监管方式', '贸易方式', 'customs procedure', 'supervision mode'],
}).flatMap(([field, names]) => names.map(name => [labelKey(name), field]))]);
const unitSuffix = /\s*[（(]\s*(kg|kgs|公斤|千克|lb|lbs|t|吨|ctn|ctns|cartons?|箱|pcs|件|个|瓶|台|套|bottles?|pallets?|托盘)\s*[）)]\s*$/i;
function lookupLabel(label, labels) {
  return labels.get(labelKey(labels === auditLabels ? label.replace(unitSuffix, '') : label));
}
const termPattern = /^(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP|DAT|DDU)(?=$|[\s,/(\-\u3400-\u9fff])/i;
const currencyPattern = /\b(USD|EUR|CNY|RMB|GBP|JPY|HKD|AUD|CAD|CHF|SGD|KRW|NZD|INR|BRL|MXN|AED|SAR|THB|VND|MYR|IDR|ZAR|TWD|TRY|PLN|SEK|NOK|DKK|RUB)\b/i;
const clean = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

function parseAmount(raw) {
  let text = raw.replace(currencyPattern, '').replace(/人民币|美元|欧元|英镑|日元|[¥$€£]/g, '').trim();
  if (/^\d{1,3}\.\d{3}$/.test(text)) return '';
  if (/^\d{1,3}( \d{3})+([.,]\d+)?$/.test(text)) text = text.replaceAll(' ', '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) text = text.replaceAll(',', '');
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(text)) text = text.replaceAll('.', '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(text) && Number.isFinite(Number(text)) ? text : '';
}

function currencyCode(value) {
  return (value.match(currencyPattern)?.[1]?.toUpperCase() ??
    { 人民币: 'CNY', 美元: 'USD', 欧元: 'EUR', 英镑: 'GBP', 日元: 'JPY' }[value] ??
    (value.includes('€') ? 'EUR' : value.includes('£') ? 'GBP' : ''))?.replace(/^RMB$/, 'CNY');
}

export function extractShipmentFields(rows, labels = fieldsByLabel) {
  const values = new Map();
  const add = (field, raw, label = '') => {
    let text = clean(raw);
    if (!field || !text || lookupLabel(text, labels)) return;
    if (labels === auditLabels && ['packages', 'quantity', 'grossWeight', 'netWeight'].includes(field) && /^\d+(?:\.\d+)?$/.test(text)) {
      const unit = label.match(unitSuffix)?.[1] || (/箱数|cartons/i.test(label) ? 'CTN' : '');
      if (unit) text += ' ' + unit;
    }
    let value = text;
    if (field === 'hs') {
      value = /^[\d.\s-]+$/.test(text) ? text.replace(/[.\s-]/g, '') : '';
      if (!/^\d{6,12}$/.test(value)) return;
    }
    if (field === 'incoterm') {
      const code = text.match(termPattern)?.[1];
      if (!code || text.slice(code.length).match(/\b(?:EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP|DAT|DDU)\b/i)) return;
      value = code.toUpperCase() + text.slice(code.length);
    }
    if (field === 'value' || field === 'unitPrice') {
      value = field === 'unitPrice' && /^\d+(?:\.\d{1,6})?$/.test(text) ? text : parseAmount(text);
      add('currency', currencyCode(text));
    }
    if (field === 'currency') value = currencyCode(text) || (/^[A-Z]{3}$/.test(text) ? text : '');
    if (!value) return;
    if (!values.has(field)) values.set(field, new Map());
    values.get(field).set(field === 'value' ? String(Number(value)) : value.toLowerCase(), value);
  };

  let headers = [];
  for (const [index, row] of rows.entries()) {
    if (!row.some(cell => clean(cell))) { headers = []; continue; }
    const fields = row.map(cell => lookupLabel(clean(cell), labels));
    if (fields.filter(Boolean).length >= 2 && !fields.some((field, i) => field && !fields[i + 1] &&
      clean(row[i]).endsWith(':') && clean(row[i + 1]))) {
      headers = fields.map((field, column) => [field, clean(row[column])]);
      continue;
    }
    const pairs = row.map(cell => clean(cell).match(/^([^:]{1,65}):\s*(.+)$/));
    for (const pair of pairs) if (pair) add(lookupLabel(pair[1], labels), pair[2], pair[1]);
    if (fields.some((field, column) => field && !fields[column + 1] && clean(row[column + 1]))) {
      fields.forEach((field, column) => { if (!fields[column + 1]) add(field, row[column + 1], clean(row[column])); });
      headers = [];
    } else if (headers.length && row.length === headers.length && !fields.some(Boolean) && !pairs.some(Boolean)) {
      headers.forEach(([field, label], column) => add(field, row[column], label));
    } else if (fields[0] && row.length === 1 && rows[index + 1]?.length === 1) {
      add(fields[0], rows[index + 1][0], clean(row[0]));
    } else if (!pairs.some(Boolean)) {
      for (const cell of row) {
        // Labels and values in plain text invoices are sometimes separated by one space.
        const words = clean(cell).split(' ');
        for (let end = Math.min(words.length - 1, 7); end > 0; end--) {
          const label = words.slice(0, end).join(' ');
          const field = lookupLabel(label, labels);
          if (field) { add(field, words.slice(end).join(' '), label); break; }
        }
      }
    }
  }

  return {
    fields: Object.fromEntries([...values].filter(([, candidates]) => candidates.size === 1)
      .map(([field, candidates]) => [field, candidates.values().next().value])),
    ambiguous: [...values].filter(([, candidates]) => candidates.size > 1).map(([field]) => field),
  };
}

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (character === '"' && (quoted || !value)) {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (character === delimiter || character === '\n')) {
      row.push(value); value = '';
      if (character === '\n') { rows.push(row); row = []; }
      if (row.length > 160 || rows.length > 6000) return [];
    } else value += character;
  }
  return [...rows, [...row, value]];
}

export function rowsFromText(text, csv = false, labels = fieldsByLabel) {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!csv) {
    const lines = normalized.split('\n', 6001);
    if (lines.length > 6000) throw new Error('文件包含过多行。请拆分文件后重试。');
    return lines.map(line => line.split(/\t+| {2,}/, 160).map(cell => cell.trim()));
  }
  const candidates = [',', ';', '\t'].map(delimiter => parseDelimited(normalized, delimiter));
  if (candidates.every(rows => !rows.length)) throw new Error('文件包含过多行或列。请拆分文件后重试。');
  const score = rows => rows.slice(0, 25).reduce((sum, row) => sum + row.filter(cell => lookupLabel(cell, labels)).length, 0);
  return candidates.reduce((best, rows) => score(rows) > score(best) ? rows : best);
}

export async function readShipmentFile(file, { audit = false } = {}) {
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('请选择非空且不超过 10 MB 的文件。');
  const extension = file.name.toLowerCase().split('.').at(-1);
  const labels = audit ? auditLabels : fieldsByLabel;
  let rows;
  if (extension === 'txt' || extension === 'csv' || extension === 'tsv') {
    const data = await file.arrayBuffer();
    const [first, second] = new Uint8Array(data, 0, Math.min(data.byteLength, 2));
    let text;
    if (first === 255 && second === 254) text = new TextDecoder('utf-16le').decode(data);
    else if (first === 254 && second === 255) text = new TextDecoder('utf-16be').decode(data);
    else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); }
      catch { text = new TextDecoder('gb18030').decode(data); }
    }
    rows = rowsFromText(text, extension !== 'txt', labels);
  } else if (['pdf', 'docx', 'xlsx'].includes(extension)) {
    const { readDocumentRows } = await import('./shipment-file-readers.js');
    rows = await readDocumentRows(await file.arrayBuffer(), extension);
  } else {
    throw new Error('请选择 PDF、Word（.docx）、Excel（.xlsx）、CSV 或 TXT 文件。');
  }
  return extractShipmentFields(rows, labels);
}
