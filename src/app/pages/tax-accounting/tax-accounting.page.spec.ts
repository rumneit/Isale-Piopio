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
    expect(page.editorLines[0].unit_price).toBe('0'); expect(page.importTotal).toBe('');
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
    expect(page.confirmedImport).toBe(false); expect(page.importError).toContain('chưa hỗ trợ');
  });
});
