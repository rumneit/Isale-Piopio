import { describe, expect, it } from 'vitest';
import { reviewTaxImport } from './tax-import-review';
const line = { source_name: 'Hàng mẫu', unit: 'Thùng', quantity: '10', unit_price: '287963.000', discount: '0', vat_rate: '0.08', source_amount: '2879630' };
const totals = { subtotal: '2879630', vat: '230370', total: '3110000' };
describe('Imported invoice reconciliation', () => {
  it('accepts whole-VND issuer VAT while preserving source quantity and price', () => { expect(reviewTaxImport([line], totals)).toEqual([]); });
  it('identifies line mismatch before any server write', () => { expect(reviewTaxImport([{ ...line, quantity: '1' }], totals).join(' ')).toContain('thành tiền trên PDF'); });
  it('requires all source totals and catches missing rows', () => {
    expect(reviewTaxImport([line], { ...totals, vat: '' }).join(' ')).toContain('Điền đủ');
    expect(reviewTaxImport([line], { ...totals, subtotal: '2879631', total: '3110001' }).join(' ')).toContain('Tổng các dòng');
  });
  it('does not silently round away unsupported source precision', () => {
    expect(reviewTaxImport([{ ...line, unit_price: '287963.123' }], totals).join(' ')).toContain('hơn 2');
    expect(reviewTaxImport([{ ...line, quantity: '10.0001' }], totals).join(' ')).toContain('hơn 3');
  });
  it('rejects missing units, invented default quantities, invalid tax and NaN', () => {
    const errors = reviewTaxImport([{ source_name: 'A', unit: '', quantity: '', unit_price: 'NaN', vat_rate: '', source_amount: '' }], totals).join(' ');
    for (const term of ['đơn vị', 'số lượng', 'đơn giá', 'thuế suất']) expect(errors).toContain(term);
  });
});
