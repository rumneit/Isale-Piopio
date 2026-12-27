const number = (v: unknown) => /^\d+(?:\.\d+)?$/.test(String(v)) && Number.isFinite(Number(v));
const cents = (v: unknown) => Math.round(Number(v) * 100);
/** Client checks are for clear feedback; the existing tax RPC validates again. */
export function reviewTaxImport(lines: any[], totals: { subtotal: unknown; vat: unknown; total: unknown }): string[] {
  const issues: string[] = [];
  if (!lines.length) issues.push('Hóa đơn chưa có dòng hàng.');
  let net = 0;
  lines.forEach((line, index) => {
    const prefix = `Dòng ${index + 1}: `;
    if (!String(line.source_name ?? '').trim()) issues.push(prefix + 'chưa có tên sản phẩm.');
    if (!String(line.unit ?? '').trim()) issues.push(prefix + 'chưa có đơn vị.');
    if (!number(line.quantity) || Number(line.quantity) <= 0) issues.push(prefix + 'kiểm tra số lượng lớn hơn 0.');
    if (!number(line.unit_price)) issues.push(prefix + 'kiểm tra đơn giá.');
    if (!number(line.discount ?? '0')) issues.push(prefix + 'kiểm tra chiết khấu.');
    if (String(line.quantity).split('.')[1]?.slice(3).replace(/0/g, '')) issues.push(prefix + 'số lượng có hơn 3 chữ số thập phân; cần kiểm tra trước khi lưu.');
    if (String(line.unit_price).split('.')[1]?.slice(2).replace(/0/g, '')) issues.push(prefix + 'đơn giá có hơn 2 chữ số thập phân; chưa thể lưu nguyên độ chính xác của mẫu này.');
    if (String(line.discount ?? '').split('.')[1]?.slice(2).replace(/0/g, '')) issues.push(prefix + 'chiết khấu có hơn 2 chữ số thập phân; cần kiểm tra độ chính xác.');
    if (String(line.vat_rate).split('.')[1]?.slice(4).replace(/0/g, '')) issues.push(prefix + 'thuế suất có quá nhiều chữ số thập phân; cần kiểm tra độ chính xác.');
    if (!number(line.vat_rate) || Number(line.vat_rate) > 1) issues.push(prefix + 'chưa xác định thuế suất hợp lệ.');
    const amount = cents(Number(line.quantity) * Number(line.unit_price) - Number(line.discount ?? 0));
    if (!Number.isSafeInteger(amount) || amount < 0) issues.push(prefix + 'thành tiền không hợp lệ.');
    else {
      net += amount;
      if (line.source_amount === '') issues.push(prefix + 'điền thành tiền trên PDF để đối chiếu.');
      else if (line.source_amount !== undefined && (!number(line.source_amount) || amount !== cents(line.source_amount))) issues.push(prefix + 'số lượng × đơn giá − chiết khấu không khớp thành tiền trên PDF.');
    }
  });
  if (![totals.subtotal, totals.vat, totals.total].every(number)) issues.push('Điền đủ tiền hàng, tiền thuế và tổng thanh toán trên hóa đơn gốc.');
  else {
    if (net !== cents(totals.subtotal)) issues.push('Tổng các dòng không khớp tiền hàng trên hóa đơn; kiểm tra thiếu dòng hoặc sai số.');
    if (cents(totals.subtotal) + cents(totals.vat) !== cents(totals.total)) issues.push('Tiền hàng cộng thuế không bằng tổng thanh toán.');
  }
  return [...new Set(issues)];
}
