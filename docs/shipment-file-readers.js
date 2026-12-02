const MAX_XML_BYTES = 12 * 1024 * 1024;
const MAX_ROWS = 6000;
const MAX_COLUMNS = 160;

function xmlDocument(bytes) {
  const text = new TextDecoder().decode(bytes);
  if (/<!DOCTYPE/i.test(text)) throw new Error('该 Office 文件包含不支持的 XML 声明。');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Office 文件内容无法解析。');
  return xml;
}

const elements = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const children = (node, name) => [...node.children].filter(child => child.localName === name);
const textRuns = node => elements(node, 't').filter(run => run.parentElement.localName !== 'rPh')
  .map(run => run.textContent).join('');

async function officeRows(data, format) {
  const { unzipSync } = await import('./vendor/fflate/browser.js');
  let expandedBytes = 0;
  const entries = unzipSync(new Uint8Array(data), { filter(entry) {
    const selected = format === 'docx' ? entry.name === 'word/document.xml' :
      /^xl\/(?:sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name);
    if (!selected) return false;
    expandedBytes += Math.max(entry.size, entry.originalSize);
    if (expandedBytes > MAX_XML_BYTES) throw new Error('文件中的表格或正文过大。请拆分文件后重试。');
    return true;
  } });
  if (format === 'docx') {
    if (!entries['word/document.xml']) throw new Error('没有找到 Word 正文。');
    const body = elements(xmlDocument(entries['word/document.xml']), 'body')[0];
    const rows = [];
    for (const block of body?.children ?? []) {
      if (block.localName === 'p') rows.push([textRuns(block)]);
      if (block.localName === 'tbl') {
        for (const row of children(block, 'tr')) {
          rows.push(children(row, 'tc').map(cell => children(cell, 'p').map(textRuns).join(' ')));
        }
      }
      if (rows.length > MAX_ROWS) throw new Error('文件包含过多行。请拆分文件后重试。');
    }
    return rows;
  }
  const sheets = Object.keys(entries).filter(name => name.startsWith('xl/worksheets/'));
  if (!sheets.length) throw new Error('没有找到 Excel 工作表。');
  const shared = entries['xl/sharedStrings.xml'];
  const strings = shared ? elements(xmlDocument(shared), 'si').map(textRuns) : [];
  const rows = [];
  for (const sheet of sheets) {
    rows.push([]);
    for (const element of elements(xmlDocument(entries[sheet]), 'row')) {
      if (rows.length >= MAX_ROWS) throw new Error('文件包含过多行。请拆分文件后重试。');
      const row = [];
      for (const cell of children(element, 'c')) {
        const letters = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        const column = letters ? [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1 : row.length;
        if (column >= MAX_COLUMNS) continue;
        const value = children(cell, 'v')[0]?.textContent ?? '';
        const type = cell.getAttribute('t');
        row[column] = type === 's' && value ? strings[Number(value)] ?? '' :
          type === 'inlineStr' ? textRuns(cell) : value;
      }
      rows.push(Array.from(row, value => value ?? ''));
    }
  }
  return rows;
}

function pdfPageRows(items) {
  const byHeight = new Map();
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [, , , , x, y] = item.transform;
    const baseline = Math.round(y / 2) * 2;
    if (!byHeight.has(baseline)) byHeight.set(baseline, []);
    byHeight.get(baseline).push({ text: item.str.trim(), x, right: x + item.width });
  }
  return [...byHeight].sort(([a], [b]) => b - a).map(([, line]) => {
    const row = [];
    let right = -Infinity;
    for (const { text, x, right: edge } of line.sort((a, b) => a.x - b.x)) {
      if (x - right > 10) row.push(text);
      else row[row.length - 1] += x - right > 1 ? ' ' + text : text;
      right = Math.max(right, edge);
    }
    return row;
  });
}

async function pdfRows(data) {
  const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const loading = pdfjs.getDocument({
    data, useWasm: false, isEvalSupported: false, disableFontFace: true,
    cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
  });
  const timer = setTimeout(() => { void loading.destroy().catch(() => {}); }, 15_000);
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > 30) throw new Error('PDF 最多可导入 30 页。请拆分后重试。');
    const rows = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const { items } = await page.getTextContent();
      rows.push(...pdfPageRows(items), []);
      if (rows.length > MAX_ROWS) throw new Error('PDF 正文过长。请拆分文件后重试。');
    }
    if (!rows.some(row => row.length)) throw new Error('PDF 没有可读取的文字。请使用可选中文字的 PDF，或先转换扫描件。');
    return rows;
  } catch (error) {
    if (error.name === 'PasswordException') throw new Error('PDF 受密码保护。请解锁文件后重试。');
    if (loading.destroyed) throw new Error('PDF 读取超时。请拆分文件后重试。');
    throw error;
  } finally {
    clearTimeout(timer);
    await loading.destroy();
  }
}

export async function readDocumentRows(data, format) {
  return format === 'pdf' ? pdfRows(data) : officeRows(data, format);
}
