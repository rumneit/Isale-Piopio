import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { TaxAccountingService } from '../../core/services/tax-accounting.service';
import { TAX_PDF_READER, TaxAccountingPage } from './tax-accounting.page';

const readTaxPdf = vi.fn();
const eventFor = (name: string, data = '%PDF-1.4', size = data.length) => ({ target: {
  value: name, files: [{ name, size, text: async () => data, arrayBuffer: async () => new TextEncoder().encode(data).buffer }],
} }) as unknown as Event;

describe('Tax import replacement safety', () => {
  let page: TaxAccountingPage;
  const rpc = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({ providers: [
      { provide: TaxAccountingService, useValue: { rpc } },
      { provide: TAX_PDF_READER, useValue: readTaxPdf },
      { provide: AuthService, useValue: { session: () => ({ user: { id: 'qa' } }) } },
    ] });
    page = TestBed.runInInjectionContext(() => new TaxAccountingPage());
    page.newDocument('purchase');
    page.editor.invoice_no = 'OLD-INVOICE'; page.editor.partner_id = 'OLD-SUPPLIER'; page.editor.paid_total = '500';
    page.editorLines[0].source_name = 'OLD-LINE'; page.editorLines[0].unit_price = '999';
    page.importText = 'OLD-TEXT'; page.importTotal = '999'; page.confirmedImport = true;
  });
  it('clears the preceding invoice after choosing a scanned PDF', async () => {
    vi.mocked(readTaxPdf).mockResolvedValue('');
    await page.importFile(eventFor('scan.pdf'));
    expect(page.editor).toMatchObject({ invoice_no: '', partner_id: '', paid_total: '0', source_type: 'pdf' });
    expect(page.editorLines[0].source_name).toBe(''); expect(page.importTotal).toBe(''); expect(page.importText).toBe('');
    expect(page.confirmedImport).toBe(false); expect(page.importWarning).toContain('OCR'); expect(page.importFileName).toBe('scan.pdf');
    await page.saveDocument(false); expect(rpc).not.toHaveBeenCalled();
  });
  it('blocks saving after an invalid replacement even if the old import was confirmed', async () => {
    vi.mocked(readTaxPdf).mockRejectedValue(new Error('PDF bị hỏng'));
    await page.importFile(eventFor('broken.pdf'));
    expect(page.importError).toBe('PDF bị hỏng'); expect(page.confirmedImport).toBe(false);
    expect(page.editorLines[0].unit_price).toBe(''); expect(page.importTotal).toBe('');
    page.confirmedImport = true;
    await page.saveDocument(false); expect(rpc).not.toHaveBeenCalled(); expect(page.error()).toContain('File chưa đọc thành công');
  });
  it('rejects oversized files before loading PDF and invalidates the preceding confirmation', async () => {
    await page.importFile(eventFor('big.pdf', '', 10 * 1024 * 1024 + 1));
    expect(readTaxPdf).not.toHaveBeenCalled(); expect(page.importError).toContain('10 MB'); expect(page.confirmedImport).toBe(false);
  });
  it('does not change the draft when the user cancels the picker', async () => {
    await page.importFile({ target: { files: [], value: '' } } as unknown as Event);
    expect(page.editor.invoice_no).toBe('OLD-INVOICE'); expect(page.confirmedImport).toBe(true);
  });
  it('requires the original invoice total even after manual review is confirmed', async () => {
    page.editor.source_type = 'pdf'; page.importTotal = ''; page.confirmedImport = true;
    await page.saveDocument(false);
    expect(rpc).not.toHaveBeenCalled(); expect(page.error()).toContain('Nhập tổng thanh toán');
  });
  it('resets file text, error and total when opening another draft', () => {
    page.importError = 'failed'; page.importFileName = 'old.pdf';
    page.editDocument({ id: 'draft-2', source_type: 'manual' });
    expect(page.importText).toBe(''); expect(page.importError).toBe(''); expect(page.importFileName).toBe(''); expect(page.importTotal).toBe('');
  });
  it('invalidates confirmation and reports malformed pasted text without leaving an unhandled exception', () => {
    page.importText = '1 | wrong columns'; page.parseText();
    expect(page.confirmedImport).toBe(false); expect(page.editorLines[0].quantity).toBe(''); expect(page.importWarning).toContain('chưa nhận diện');
  });
  it('fills bilingual PDF rows immediately, without waiting for a catalog mapping', async () => {
    vi.mocked(readTaxPdf).mockResolvedValue(`CÔNG TY MẪU
Số (No.) : QA-123
Ngày (Date) 07 Tháng (Month) 05 Năm (Year) 2026
Thuế suất GTGT (VAT Rate) : 8 % Tiền thuế GTGT (VAT Amount) :
Cộng tiền hàng (Total) :
Tổng tiền thanh toán (Grand Total) :
1   Hàng giấy mẫu   Thùng   10   287.963,000   2.879.630,00
2.879.630,00
230.370,00
3.110.000,00`);
    await page.importFile(eventFor('bilingual.pdf'));
    expect(page.editor.invoice_no).toBe('QA-123');
    expect(page.editorLines[0]).toMatchObject({ source_name: 'Hàng giấy mẫu', unit: 'Thùng', quantity: '10', unit_price: '287963.000', product_id: '' });
    expect(page.importTotal).toBe('3110000.00'); expect(page.importVat).toBe('230370.00');
    expect(page.lineName(page.editorLines[0])).toBe('Hàng giấy mẫu');
    expect(page.lineAmount(page.editorLines[0])).toBe(2879630);
    expect(rpc).not.toHaveBeenCalled(); // Selecting a PDF never writes catalogs or stock.
  });
  it('preserves the source unit after assigning an internal product', () => {
    page.state.update((s) => ({ ...s, catalog: [{ id: 'p1', kind: 'product', name: 'Hàng giấy', data: { base_unit: 'cái', conversions: { Thùng: 100 } } }] }));
    const imported = { source_name: 'Tên trên PDF', product_id: 'p1', unit: 'Thùng' };
    page.selectProduct(imported); expect(imported.unit).toBe('Thùng');
  });
  it('invalidates review after editing a field without blocking the review checkbox itself', () => {
    page.invalidateImportReview({ target: { type: 'number' } } as unknown as Event); expect(page.confirmedImport).toBe(false);
    page.confirmedImport = true;
    page.invalidateImportReview({ target: { type: 'checkbox' } } as unknown as Event); expect(page.confirmedImport).toBe(true);
  });
  it('blocks an invoice mismatch before creating suppliers or saving drafts', async () => {
    page.editor.source_type = 'pdf'; page.editor.invoice_no = 'QA-1'; page.importSupplier = 'CÔNG TY MẪU'; page.editor.partner_id = '';
    page.editorLines = [{ source_name: 'A', unit: 'Hộp', quantity: '2', unit_price: '100', discount: '0', vat_rate: '0.08', source_amount: '100' }];
    page.importSubtotal = '100'; page.importVat = '8'; page.importTotal = '108'; page.confirmedImport = true;
    await page.saveDocument(false); expect(rpc).not.toHaveBeenCalled(); expect(page.importIssues.join(' ')).toContain('thành tiền trên PDF');
  });
  it('blocks a PDF containing distinct invoice numbers', () => {
    page.importText = 'Số hóa đơn: QA-1\nSố hóa đơn: QA-2'; page.parseText();
    expect(page.importError).toContain('nhiều hóa đơn');
  });
});
