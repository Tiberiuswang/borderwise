import test from 'node:test';
import assert from 'node:assert/strict';
import { extractShipmentFields, readShipmentFile } from '../docs/shipment-import.js';

test('imports bilingual invoice labels and retains HS leading zero and Incoterm place', async () => {
  const file = new File(['商品名称：铝制支架\nHS Code: 0761.69.9000\nTerms of Delivery: dap Hamburg\nInvoice Total: EUR 12.450,50'], 'invoice.txt');
  assert.deepEqual(await readShipmentFile(file), {
    fields: { product: '铝制支架', hs: '0761699000', incoterm: 'DAP Hamburg', currency: 'EUR', value: '12450.50' },
    ambiguous: [],
  });
});

test('skips conflicting spreadsheet data without discarding shared values', async () => {
  const file = new File(['SKU;品名;原产地;HS Code;Incoterms\nP1;支架;中国;761699;FOB Shanghai\nP2;螺丝;中国;731815;CIF Hamburg'], 'lines.csv');
  assert.deepEqual(await readShipmentFile(file), {
    fields: { origin: '中国' },
    ambiguous: ['product', 'hs', 'incoterm'],
  });
});

test('does not guess an unclear amount, symbol-only currency or conflicting Incoterms', () => {
  assert.deepEqual(extractShipmentFields([['货值：$1.234'], ['贸易术语', 'FOB / CIF'], ['HS 编码', '123']]), {
    fields: {}, ambiguous: [],
  });
});

test('accepts tab-separated UTF-16 spreadsheets and rejects unsupported formats', async () => {
  const bytes = Buffer.from('\uFEFF品名\t贸易术语\n支架\tCIF Hamburg', 'utf16le');
  assert.deepEqual((await readShipmentFile(new File([bytes], 'shipment.tsv'))).fields, {
    product: '支架', incoterm: 'CIF Hamburg',
  });
  await assert.rejects(readShipmentFile(new File(['123'], 'shipment.xls')), /请选择/);
});
