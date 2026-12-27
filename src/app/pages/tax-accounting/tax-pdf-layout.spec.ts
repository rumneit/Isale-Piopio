import { describe, expect, it } from 'vitest';
import { taxPdfTextRows } from './tax-pdf-layout';
const word = (str: string, x: number, y: number, width = 30) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y] });
describe('PDF text geometry', () => {
  it('sorts objects by physical row and column rather than PDF object order', () => {
    expect(taxPdfTextRows([word('100.000', 300, 100), word('Tên hàng', 20, 150), word('Sản phẩm A', 20, 100, 80), word('Số lượng', 200, 150), word('10', 200, 100), word('Thành tiền', 300, 150)]))
      .toEqual(['Tên hàng\tSố lượng\tThành tiền', 'Sản phẩm A\t10\t100.000']);
  });
  it('joins fragmented words, tolerates small baseline offsets and preserves cell gaps', () => {
    expect(taxPdfTextRows([word('giấy', 43, 99.6, 18), word('Hộp', 20, 100, 19), word('10', 200, 100)]))
      .toEqual(['Hộp giấy\t10']);
  });
  it('keeps existing text order when position metadata is incomplete or text is rotated', () => {
    expect(taxPdfTextRows([{ str: 'A', hasEOL: true }, { str: 'B' }])).toEqual(['A', 'B']);
    expect(taxPdfTextRows([{ ...word('A', 20, 100), transform: [0, 10, -10, 0, 20, 100], hasEOL: true }, word('B', 20, 50)])).toEqual(['A', 'B']);
  });
});
