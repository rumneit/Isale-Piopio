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
  it('uses header names for reordered columns, item codes, discounts and different VAT rates', () => {
    const text = `CÔNG TY MẪU
Số: QA-9
Ngày lập: 27/12/2026
STT | Mã hàng | Tên sản phẩm | Số lượng | Đơn vị | Đơn giá | Chiết khấu | Thuế suất | Thành tiền
1 | A01 | Sản phẩm A | 2 | Thùng | 1.000 | 100 | 8% | 1.900
2 | B02 | Sản phẩm B | 1,5 | Hộp | 2.000 | 0 | 10% | 3.000
Cộng tiền hàng: 4.900
Tiền thuế GTGT: 452
Tổng tiền thanh toán: 5.352`;
    const result = parseTaxInvoiceText(text);
    expect(result.invoice).toBe('QA-9'); expect(result.lines).toHaveLength(2);
    expect(result.lines[0]).toMatchObject({ source_name: 'Sản phẩm A', quantity: '2', unit: 'Thùng', discount: '100', vat_rate: '0.08' });
    expect(result.lines[1]).toMatchObject({ quantity: '1.5', vat_rate: '0.1' }); expect(result.issues).toEqual([]);
  });
  it('supports English labels and comma grouping without multiplying decimal values by 1000', () => {
    const text = `Seller: Example Supplier
Invoice No: TEST-123
Invoice Date: 2026-12-27
No. | Description | Unit | Quantity | Unit Price | VAT Rate | Amount
1 | Product A | Box | 1.25 | 1,200.00 | 8% | 1,500.00
Subtotal: 1,500.00
Tax Amount: 120.00
Grand Total: 1,620.00`;
    const result = parseTaxInvoiceText(text);
    expect(result).toMatchObject({ numberStyle: 'en', supplier: 'Example Supplier', date: '2026-12-27', total: '1620.00' });
    expect(result.lines[0]).toMatchObject({ quantity: '1.25', unit_price: '1200.00', source_amount: '1500.00' }); expect(result.issues).toEqual([]);
  });
  it('accepts comma-grouped integer amounts and allows an explicit format override', () => {
    const text = `CÔNG TY MẪU\n1 | Hàng A | Hộp | 2 | 1,250 | 2,500`;
    expect(parseTaxInvoiceText(text).lines[0].unit_price).toBe('1250');
    expect(parseTaxInvoiceText(text, 'vi').lines[0].unit_price).toBe('1.250');
  });
  it('identifies multiple invoices and skipped item sequence instead of silently merging them', () => {
    const multi = parseTaxInvoiceText(bilingualInvoice + '\nSố hóa đơn: ANOTHER-99'); expect(multi.multipleInvoices).toBe(true);
    const skipped = parseTaxInvoiceText(bilingualInvoice.replace('2.879.630,00\n230.370', '3   Hàng B   Hộp   1   1.000   1.000\n2.880.630,00\n230.370').replace('3.110.000,00', '3.111.000,00'));
    expect(skipped.issues.join(' ')).toContain('Số thứ tự');
  });
  it('does not use the buyer company as supplier when the seller is unknown', () => {
    const result = parseTaxInvoiceText('HÓA ĐƠN\nKhách hàng: A\nCÔNG TY NGƯỜI MUA'); expect(result.supplier).toBe('');
  });
  it('flags an explicit foreign currency rather than treating it as VND', () => {
    const result = parseTaxInvoiceText('Currency: USD\n' + bilingualInvoice);
    expect(result.currency).toBe('USD'); expect(result.issues.join(' ')).toContain('USD');
  });
  it('reads Vietnamese combining accents and invisible PDF spacing consistently', () => {
    const result = parseTaxInvoiceText(bilingualInvoice.normalize('NFD').replace('GTGT', 'GT\u200bGT'));
    expect(result.invoice).toBe('QA-00001'); expect(result.lines[0].source_name).toBe('Hàng giấy mẫu màu vàng'); expect(result.issues).toEqual([]);
  });
  it('reads common alternate invoice labels and a numeric day/month/year date', () => {
    expect(parseTaxInvoiceText('Số hoá đơn: HD_2026.01\nNgày: 27/12/2026')).toMatchObject({ invoice: 'HD_2026.01', date: '2026-12-27' });
  });
});
