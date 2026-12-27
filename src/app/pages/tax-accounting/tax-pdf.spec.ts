import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readTaxPdf } from './tax-pdf';

const mocks = { getDocument: vi.fn(), options: { workerSrc: '' } };
const read = (data: Uint8Array) => readTaxPdf(data, async () => ({ getDocument: mocks.getDocument, GlobalWorkerOptions: mocks.options }) as any);
const bytes = () => new TextEncoder().encode('%PDF-1.4 fixture');
const destroy = vi.fn();
const page = (items: any[]) => ({ getTextContent: vi.fn().mockResolvedValue({ items }), cleanup: vi.fn() });

describe('Local tax PDF reader', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it('keeps text rows and pages in order, ignores marked-content objects, releases resources', async () => {
    const pages = [page([{ str: 'Công ty A', hasEOL: true }, { type: 'beginMarkedContent' }, { str: '1 | Hộp | cái', hasEOL: false }]), page([{ str: 'Tổng: 100', hasEOL: true }])];
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage: (p: number) => pages[p - 1] }), destroy });
    expect(await read(bytes())).toBe('Công ty A\n1 | Hộp | cái\n\f\nTổng: 100');
    expect(mocks.options.workerSrc).toBe('/assets/pdf.worker.min.mjs');
    expect(destroy).toHaveBeenCalledOnce();
    pages.forEach((p) => expect(p.cleanup).toHaveBeenCalledOnce());
  });
  it('returns empty text for scanned pages rather than guessing invoice data', async () => {
    const scan = page([]);
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: () => scan }), destroy });
    expect(await read(bytes())).toBe(''); expect(destroy).toHaveBeenCalledOnce();
  });
  it('marks an unreadable page inside a mixed PDF rather than silently dropping it', async () => {
    const pages = [page([{ str: 'Hóa đơn', hasEOL: true }]), page([])];
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 2, getPage: (p: number) => pages[p - 1] }), destroy });
    expect(await read(bytes())).toContain('[Trang 2 không có lớp chữ]');
  });
  it('destroys failed loads and explains password protected files', async () => {
    mocks.getDocument.mockReturnValue({ promise: Promise.reject(Object.assign(new Error('Password required'), { name: 'PasswordException' })), destroy });
    await expect(read(bytes())).rejects.toThrow('mật khẩu'); expect(destroy).toHaveBeenCalledOnce();
  });
  it('rejects invalid signatures before creating a worker', async () => {
    await expect(read(new TextEncoder().encode('not PDF'))).rejects.toThrow('không phải PDF'); expect(mocks.getDocument).not.toHaveBeenCalled();
  });
  it('limits page count and cleans up', async () => {
    const getPage = vi.fn();
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 31, getPage }), destroy });
    await expect(read(bytes())).rejects.toThrow('30 trang'); expect(getPage).not.toHaveBeenCalled(); expect(destroy).toHaveBeenCalledOnce();
  });
  it('cleans the current page and worker on extraction failure', async () => {
    const broken = { getTextContent: vi.fn().mockRejectedValue(new Error('Broken page')), cleanup: vi.fn() };
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: () => broken }), destroy });
    await expect(read(bytes())).rejects.toThrow('Broken page'); expect(broken.cleanup).toHaveBeenCalledOnce(); expect(destroy).toHaveBeenCalledOnce();
  });
  it('limits extracted text size', async () => {
    const huge = page([{ str: 'x'.repeat(500_001), hasEOL: true }]);
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage: () => huge }), destroy });
    await expect(read(bytes())).rejects.toThrow('quá nhiều nội dung'); expect(huge.cleanup).toHaveBeenCalledOnce(); expect(destroy).toHaveBeenCalledOnce();
  });
  it('explains stale or unavailable lazy chunks without losing the draft to an automatic reload', async () => {
    await expect(readTaxPdf(bytes(), async () => { throw new Error('Failed to fetch dynamically imported module'); })).rejects.toThrow('tải lại trang');
  });
});
