import { taxPdfTextRows } from './tax-pdf-layout';

/** Read locally only. Loading failures and page failures must both release the worker. */
export async function readTaxPdf(bytes: Uint8Array, loadPdfJs = () => import('pdfjs-dist')): Promise<string> {
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') throw new Error('File không phải PDF hợp lệ');
  let pdfjs: typeof import('pdfjs-dist');
  try { pdfjs = await loadPdfJs(); }
  catch { throw new Error('Không tải được thư viện PDF. Hãy kiểm tra mạng và tải lại trang trước khi chọn lại file.'); }
  pdfjs.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: bytes, enableXfa: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 30) throw new Error('Chỉ hỗ trợ PDF tối đa 30 trang');
    const pages: string[] = [];
    let length = 0;
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      try {
        const content = await page.getTextContent();
        const text = taxPdfTextRows(content.items).join('\n');
        length += text.length;
        if (length > 500_000) throw new Error('PDF có quá nhiều nội dung. Hãy tách thành file nhỏ hơn.');
        pages.push(text);
      } finally { page.cleanup(); }
    }
    return pages.some((p) => p.trim()) ? pages.map((p, i) => p || `[Trang ${i + 1} không có lớp chữ]`).join('\n\f\n') : '';
  } catch (e: any) {
    if (e?.name === 'PasswordException') throw new Error('PDF có mật khẩu. Hãy chọn bản PDF không khóa để đọc nội dung.');
    if (e?.name === 'InvalidPDFException') throw new Error('PDF bị hỏng hoặc không hợp lệ. Hãy kiểm tra lại file gốc.');
    throw e;
  } finally { await task.destroy(); }
}
