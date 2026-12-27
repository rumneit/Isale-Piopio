import { describe, expect, it } from 'vitest';
import { parseTaxInvoiceText } from './tax-invoice-parser';

// Anonymized layout regression: bilingual labels, detached PDF total cells.
export const bilingualInvoice = `CÔNG TY NHÀ CUNG CẤP MẪU
Mã số thuế (Tax code) :   0000000000
Ký hiệu   (Serial) :   QA26TEST
Số   (No.) :   QA-00001
Cộng tiền hàng   (Total) :
Thuế suất GTGT   (VAT Rate) :   8   %   Tiền thuế GTGT   (VAT Amount) :
Tổng tiền thanh toán   (Grand Total) :
HÓA ĐƠN GIÁ TRỊ GIA TĂNG
(VAT INVOICE)
Ngày   (Date)   07   Tháng   (Month)   05   Năm   (Year)   2026
STT
(No.)
Tên hàng hóa, dịch vụ
(Description)
Đơn vị tính
(Unit)
Số lượng
(Quantity)
Đơn giá
(Unit Price)
Thành tiền
(Amount)
A   B   C   1   2   3=1x2
1   Hàng giấy mẫu màu vàng   Thùng   10   287.963,000   2.879.630,00
2.879.630,00
230.370,00
3.110.000,00
Số tiền viết bằng chữ (Amount in words): Ba triệu một trăm mười ngàn đồng chẵn.`;

describe('Bilingual supplier PDF text', () => {
  it('reads explicit product, unit, decimal price, date, invoice and original totals', () => {
    const result = parseTaxInvoiceText(bilingualInvoice);
    expect(result).toMatchObject({ supplier: 'CÔNG TY NHÀ CUNG CẤP MẪU', taxCode: '0000000000', invoice: 'QA-00001', serial: 'QA26TEST', date: '2026-05-07', subtotal: '2879630.00', vat: '230370.00', total: '3110000.00' });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ source_name: 'Hàng giấy mẫu màu vàng', unit: 'Thùng', quantity: '10', unit_price: '287963.000', source_amount: '2879630.00', vat_rate: '0.08', product_id: '' });
  });
  it('does not invent totals when detached numbers do not reconcile', () => {
    const result = parseTaxInvoiceText(bilingualInvoice.replace('3.110.000,00', '9.999.999,00'));
    expect(result.total).toBe(''); expect(result.lines).toHaveLength(1); expect(result.warning).toContain('chưa chắc chắn');
  });
  it('keeps multiple explicit rows, including fractional quantities', () => {
    const result = parseTaxInvoiceText(bilingualInvoice.replace('2.879.630,00\n230.370', '2   Hàng thử thứ hai   Hộp   1,25   2.000   2.500\n2.882.130,00\n230.370').replace('3.110.000,00', '3.112.500,00'));
    expect(result.lines).toHaveLength(2); expect(result.lines[1]).toMatchObject({ source_name: 'Hàng thử thứ hai', unit: 'Hộp', quantity: '1.25', unit_price: '2000' });
  });
  it('flags an unsupported row instead of guessing a product or column boundary', () => {
    const result = parseTaxInvoiceText(bilingualInvoice.replace('Hàng giấy mẫu màu vàng   Thùng', 'Hàng giấy mẫu màu vàng Thùng'));
    expect(result.lines).toHaveLength(0); expect(result.warning).toContain('chưa nhận diện');
  });
  it('does not accept a numeric footer as an invoice item', () => {
    expect(parseTaxInvoiceText('Mã tra cứu 123456\n2879630\n230370\n3110000').lines).toEqual([]);
  });
  it('rejects an invalid calendar date without silently normalizing it', () => {
    expect(parseTaxInvoiceText(bilingualInvoice.replace('(Date)   07', '(Date)   31').replace('(Month)   05', '(Month)   02')).date).toBe('');
  });
});
