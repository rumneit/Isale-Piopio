import { describe, expect, it } from 'vitest';
import { formatTaxError, normalizeTaxName, parseTaxInvoiceText, taxInvoiceHtml } from './tax-utils';

const fixture = `CÔNG TY A
HÓA ĐƠN BÁN HÀNG
Số hóa đơn: HD-A-MAU-001
Ngày hóa đơn: 26/12/2026
Khách hàng: Công ty của tôi
STT | Tên hàng hóa | Đơn vị tính | Số lượng | Đơn giá | Thành tiền
1 | hộp giấy 1000 ml có chống nước | cái | 500 | 2.000 | 1.000.000
Cộng tiền hàng: 1.000.000
Thuế suất GTGT: 8%
Tiền thuế GTGT: 80.000
Tổng tiền thanh toán: 1.080.000`;
describe('Tax handoff fixtures', () => {
  it('formats server decimal shortage in Vietnamese without misreading 1.000 as one thousand', () => {
    expect(formatTaxError('thiếu 1.000 đơn vị gốc')).toBe('thiếu 1 đơn vị gốc');
    expect(formatTaxError('thiếu 1234.500 đơn vị gốc')).toBe('thiếu 1.234,5 đơn vị gốc');
  });
  it('TC04: parses the supplied purchase invoice without guessing product IDs', () => {
    const p = parseTaxInvoiceText(fixture);
    expect(p.invoice).toBe('HD-A-MAU-001'); expect(p.date).toBe('2026-12-26');
    expect(p.total).toBe('1080000'); expect(p.supplier).toBe('CÔNG TY A');
    expect(p.lines[0]).toMatchObject({ source_name: 'hộp giấy 1000 ml có chống nước', quantity: '500', unit_price: '2000', vat_rate: '0.08', product_id: '' });
  });
  it('TC06: normalization retains accents and does not fuzzy-match', () => {
    expect(normalizeTaxName('  HỘP  Giấy  ')).toBe('hộp giấy');
    expect(normalizeTaxName('hộp giấy')).not.toBe(normalizeTaxName('hop giay'));
    expect(normalizeTaxName('HT04')).not.toBe(normalizeTaxName('HT05'));
  });
  it('TC12: flags missing/scan invoice data without inventing lines', () => {
    const p = parseTaxInvoiceText(''); expect(p.lines).toEqual([]); expect(p.warning).toContain('chưa nhận diện');
    expect(parseTaxInvoiceText('Hóa đơn không rõ').lines).toEqual([]);
  });
  it('TC03: renders only the customer whitelist, escapes HTML and never prints costs', () => {
    const html = taxInvoiceHtml({ code: 'BH-C-001', customer: 'Công ty C', company: { name: 'PioPio' },
      subtotal: '5250000', vat: '420000', total: '5670000',
      supplier: 'Công ty A', cost_total: 3250000, allocations: [{ unit_cost: 2500 }],
      lines: [{ code: 'HG1000', name: 'Hộp Giấy 1000ml<script>', unit: 'cái', quantity: 1500, price: 3500, total: 5670000, supplier: 'Công ty B' }] });
    for (const secret of ['Công ty A', 'Công ty B', '3.250.000', 'allocations', 'unit_cost', '<script>']) expect(html).not.toContain(secret);
    expect(html).toContain('5.670.000'); expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('onclick=');
  });
});
