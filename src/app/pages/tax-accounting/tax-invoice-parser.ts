export function parseVietnameseNumber(text: string): string {
  const value = text.trim().replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error(`Số không hợp lệ: ${text}`);
  return value;
}

/** Reads explicit columns/labels only. Unknown layouts stay available for manual review. */
export function parseTaxInvoiceText(text: string) {
  const rows = text.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  const invoice = text.match(/(?:Số hóa đơn|Số\s*\(\s*No\.?\s*\))\s*:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
  const serial = text.match(/Ký hiệu\s*(?:\([^)]*\))?\s*:\s*([^\r\n]+)/i)?.[1]?.trim() ?? '';
  const simpleDate = text.match(/Ngày hóa đơn:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i);
  const bilingualDate = text.match(/Ngày\s*(?:\(Date\))?\s*:?[ \t]*(\d{1,2})\s+Tháng\s*(?:\(Month\))?\s*:?[ \t]*(\d{1,2})\s+Năm\s*(?:\(Year\))?\s*:?[ \t]*(\d{4})/i);
  const dateMatch = simpleDate ?? bilingualDate;
  let date = dateMatch ? `${dateMatch[3]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}` : '';
  if (date && (Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) date = '';
  const rateText = text.match(/Thuế suất GTGT\s*(?:\([^)]*\))?\s*:\s*(\d+(?:[,.]\d+)?)\s*%/i)?.[1] ?? '';
  const rate = rateText ? String(Number(rateText.replace(',', '.')) / 100) : '';
  const lines: any[] = [];
  let lastItem = -1;
  let uncertain = false;
  rows.forEach((row, index) => {
    let cells: string[] | null = null;
    if (/^\d+\s*\|/.test(row)) {
      cells = row.split('|').map((c) => c.trim());
      if (cells.length !== 6) throw new Error('Định dạng dòng PDF chưa hỗ trợ; vui lòng nhập tay');
    } else {
      // PDF text layers often separate table cells with multiple spaces, not pipes.
      const match = row.match(/^(\d+)\s+(.+?)\s{2,}(\d[\d.,]*)\s+(\d[\d.,]*)\s+(\d[\d.,]*)$/);
      if (match) {
        const description = match[2].split(/\s{2,}|\t+/).map((v) => v.trim()).filter(Boolean);
        if (description.length >= 2) cells = [match[1], description.slice(0, -1).join(' '), description.at(-1)!, match[3], match[4], match[5]];
      }
    }
    if (!cells) {
      if (/^\d+\s+\p{L}.*\d$/u.test(row)) uncertain = true;
      return;
    }
    const quantity = parseVietnameseNumber(cells[3]);
    const price = parseVietnameseNumber(cells[4]);
    const amount = parseVietnameseNumber(cells[5]);
    if (Math.abs(Number(quantity) * Number(price) - Number(amount)) > 0.011) uncertain = true;
    lines.push({ source_name: cells[1], unit: cells[2], quantity, unit_price: price, source_amount: amount,
      discount: '0', vat_rate: rate, product_id: '', manual_lots: [] });
    lastItem = index;
  });
  const labeled = (pattern: RegExp): string => {
    const row = rows.find((v) => pattern.test(v));
    if (!row) return '';
    const value = row.slice(row.indexOf(':') + 1).trim();
    return /^[\d.,\s]+$/.test(value) ? parseVietnameseNumber(value) : '';
  };
  let subtotal = labeled(/^Cộng tiền hàng\s*(?:\([^)]*\))?\s*:/i);
  let vat = labeled(/^Tiền thuế GTGT\s*(?:\([^)]*\))?\s*:/i);
  let total = labeled(/^Tổng tiền thanh toán\s*(?:\([^)]*\))?\s*:/i);
  // Some issuers place total labels before the table in PDF object order, then
  // all three numeric cells after the last item. Accept only reconciled triples.
  if (lastItem >= 0 && /Cộng tiền hàng/i.test(text) && /Tiền thuế GTGT/i.test(text) && /Tổng tiền thanh toán/i.test(text)) {
    const trailing = rows.slice(lastItem + 1).filter((v) => /^[\d.,]+$/.test(v)).slice(0, 3).map(parseVietnameseNumber);
    const itemTotal = lines.reduce((sum, l) => sum + Number(l.source_amount), 0);
    if (trailing.length === 3 && Math.abs(Number(trailing[0]) - itemTotal) < 0.011 && Math.abs(Number(trailing[0]) + Number(trailing[1]) - Number(trailing[2])) < 0.011) {
      subtotal ||= trailing[0]; vat ||= trailing[1]; total ||= trailing[2];
    }
  }
  const taxCode = text.match(/Mã số thuế\s*(?:\([^)]*\))?\s*:[ \t]*([\d -]+)/i)?.[1]?.replace(/[ -]/g, '') ?? '';
  return { supplier: rows[0] ?? '', taxCode, invoice, serial, date, subtotal, vat, total, lines,
    warning: !lines.length ? 'Đã đọc được chữ nhưng chưa nhận diện được dòng hàng. Nhập các dòng bên dưới hoặc kiểm tra lại nội dung PDF.' :
      uncertain || !invoice || !date || !rate || !total ? `Đã đọc ${lines.length} dòng hàng. Còn thông tin chưa chắc chắn; kiểm tra tên hàng, số lượng, đơn giá, thuế và tổng trước khi lưu.` :
        `Đã đọc ${lines.length} dòng hàng. Đối chiếu với hóa đơn gốc trước khi lưu.` };
}
