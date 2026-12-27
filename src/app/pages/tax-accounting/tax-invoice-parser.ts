import { InvoiceNumberStyle, invoiceNumber, invoiceNumberStyle, parseInvoiceRows } from './tax-invoice-table';
export function parseVietnameseNumber(text: string): string { return invoiceNumber(text, 'vi'); }

/** Reads explicit columns/labels only. Unknown layouts stay available for manual review. */
export function parseTaxInvoiceText(text: string, selectedStyle?: InvoiceNumberStyle) {
  text = text.normalize('NFC').replace(/\u00a0/g, ' ').replace(/[\u200b\ufeff]/g, '');
  const rows = text.split(/\r?\n|\f/).map((v) => v.trim()).filter(Boolean);
  const style = selectedStyle ?? invoiceNumberStyle(text);
  const invoiceNumbers = [...text.matchAll(/(?:^|\n|\t)(?:Số (?:hóa|hoá) đơn(?:\s*\([^)]*\))?|Số\s*\(\s*No\.?\s*\)|Số(?=\s*:)|Invoice\s*(?:No\.?|Number))\s*:?\s*([A-Z0-9/_.-]*\d[A-Z0-9/_.-]*)/gim)].map((m) => m[1]);
  const uniqueInvoices = [...new Set(invoiceNumbers)];
  const invoice = uniqueInvoices[0] ?? '';
  const currency = text.match(/(?:Đơn vị tiền tệ|Loại tiền|Currency)\s*(?:\([^)]*\))?\s*[:\t]\s*([A-ZĐ]{3})/i)?.[1]?.toUpperCase().replace('VNĐ', 'VND') ?? '';
  const serial = text.match(/Ký hiệu\s*(?:\([^)]*\))?\s*:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
  const simpleDate = text.match(/(?:Ngày(?: (?:hóa|hoá) đơn| lập)?|Invoice\s*Date)\s*(?:\([^)]*\))?\s*:?\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})/i);
  const bilingualDate = text.match(/Ngày\s*(?:\(Date\))?\s*:?[ \t]*(\d{1,2})\s+Tháng\s*(?:\(Month\))?\s*:?[ \t]*(\d{1,2})\s+Năm\s*(?:\(Year\))?\s*:?[ \t]*(\d{4})/i);
  const isoDate = text.match(/(?:Ngày hóa đơn|Ngày lập|Invoice\s*Date)\s*(?:\([^)]*\))?\s*:?\s*(\d{4})-(\d{2})-(\d{2})/i);
  const dateMatch = simpleDate ?? bilingualDate ?? (isoDate ? [isoDate[0], isoDate[3], isoDate[2], isoDate[1]] : null);
  let date = dateMatch ? `${dateMatch[3]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}` : '';
  if (date && (Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) date = '';
  const rates = [...new Set([...text.matchAll(/(?:Thuế suất(?: GTGT)?|VAT\s*Rate|Tax\s*Rate)\s*(?:\([^)]*\))?\s*[:\t]\s*(\d+(?:[,.]\d+)?)\s*%/gi)].map((m) => String(Number(m[1].replace(',', '.')))))];
  const rate = rates.length === 1 ? String(Number(rates[0].replace(',', '.')) / 100) : '';
  const { lines, lastItem, issues } = parseInvoiceRows(rows, rate, style);
  const labeled = (labels: string): string => {
    const match = text.match(new RegExp(`(?:${labels})(?:\\s*\\([^)]*\\))?\\s*[:\\t]\\s*([\\d][\\d., ]*)(?=\\s*(?:VND|₫|đ)?[ \\t]*(?:\\r?\\n|$))`, 'im'));
    if (!match) return '';
    try { return invoiceNumber(match[1], style); } catch { issues.push('Một số tiền tổng chưa rõ dấu phân cách thập phân.'); return ''; }
  };
  let subtotal = labeled('Cộng tiền hàng|Tổng tiền hàng|Subtotal|Total before tax|Total excluding VAT');
  let vat = labeled('Tiền thuế GTGT|Tổng tiền thuế|VAT Amount|Tax Amount|VAT total');
  let total = labeled('Tổng tiền thanh toán|Tổng cộng tiền thanh toán|Tổng thanh toán|Grand Total|Total payment|Total including VAT');
  // Some issuers place total labels before the table in PDF object order, then
  // all three numeric cells after the last item. Accept only reconciled triples.
  if (lastItem >= 0 && /Cộng tiền hàng/i.test(text) && /Tiền thuế GTGT/i.test(text) && /Tổng tiền thanh toán/i.test(text)) {
    const trailing = rows.slice(lastItem + 1).filter((v) => /^[\d.,]+$/.test(v)).slice(0, 3).map((v) => invoiceNumber(v, style));
    const itemTotal = lines.reduce((sum, l) => sum + Number(l.source_amount), 0);
    if (trailing.length === 3 && Math.abs(Number(trailing[0]) - itemTotal) < 0.011 && Math.abs(Number(trailing[0]) + Number(trailing[1]) - Number(trailing[2])) < 0.011) {
      subtotal ||= trailing[0]; vat ||= trailing[1]; total ||= trailing[2];
    }
  }
  const taxCode = text.match(/Mã số thuế\s*(?:\([^)]*\))?\s*:[ \t]*([\d -]+)/i)?.[1]?.replace(/[ -]/g, '') ?? '';
  const buyerIndex = rows.findIndex((r) => /Họ tên người mua|Tên người mua|Khách hàng|Buyer\s*:|Purchaser/i.test(r));
  const sellerRows = buyerIndex < 0 ? rows : rows.slice(0, buyerIndex);
  const supplier = sellerRows.find((r) => /^(?:CÔNG TY|CONG TY|DOANH NGHIỆP|HỘ KINH DOANH)/i.test(r))?.split('\t')[0] ??
    sellerRows.map((r) => r.match(/^(?:Đơn vị bán hàng|Người bán(?: hàng)?|Seller|Supplier)\s*:\s*(.+)$/i)?.[1]).find(Boolean) ?? '';
  if (uniqueInvoices.length > 1) issues.push('PDF có nhiều số hóa đơn khác nhau. Tách từng hóa đơn để tránh gộp nhầm hàng.');
  if (currency && currency !== 'VND') issues.push(`Hóa đơn ghi ${currency}; sổ hiện dùng VND, cần xử lý loại tiền trước khi lưu.`);
  if (/\[Trang \d+ không có lớp chữ\]/.test(text)) issues.push('Có trang không có lớp chữ; cần kiểm tra trang scan trước khi lưu.');
  if (lines.length && !invoice) issues.push('Chưa xác định số hóa đơn.');
  if (lines.length && !date) issues.push('Chưa xác định ngày hóa đơn hợp lệ.');
  if (lines.length && !supplier) issues.push('Chưa xác định chắc chắn nhà cung cấp.');
  if (lines.length && (!subtotal || !vat || !total)) issues.push('Chưa đọc đủ tiền hàng, tiền thuế và tổng thanh toán.');
  if (subtotal && Math.abs(lines.reduce((sum, l) => sum + Number(l.source_amount), 0) - Number(subtotal)) > 0.011) issues.push('Tổng thành tiền các dòng không khớp tiền hàng trên hóa đơn; có thể thiếu dòng.');
  if (subtotal && vat && total && Math.abs(Number(subtotal) + Number(vat) - Number(total)) > 0.011) issues.push('Tiền hàng cộng thuế không khớp tổng thanh toán.');
  const distinctIssues = [...new Set(issues)];
  return { supplier, taxCode, invoice, serial, date, subtotal, vat, total, lines, currency, issues: distinctIssues, multipleInvoices: uniqueInvoices.length > 1, numberStyle: style,
    warning: !lines.length ? 'Đã đọc được chữ nhưng chưa nhận diện được dòng hàng. Nhập các dòng bên dưới hoặc kiểm tra lại nội dung PDF.' :
      distinctIssues.length ? `Đã đọc ${lines.length} dòng hàng. Còn thông tin chưa chắc chắn; xem các mục cần kiểm tra bên dưới.` :
        `Đã đọc ${lines.length} dòng hàng. Đối chiếu với hóa đơn gốc trước khi lưu.` };
}
