export const normalizeTaxName = (name: string): string => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
export function formatTaxError(message: string): string {
  return message.replace(/thiếu (-?\d+(?:\.\d+)?) đơn vị gốc/g, (_, value: string) =>
    `thiếu ${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(value))} đơn vị gốc`);
}
export { parseVietnameseNumber, parseTaxInvoiceText } from './tax-invoice-parser';
export function escapeTaxHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (v) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[v]!);
}
/** Input is the server's whitelisted customer projection, never a raw document/lot. */
export function taxInvoiceHtml(invoice: any): string {
  const e = escapeTaxHtml;
  const money = (v: unknown) => new Intl.NumberFormat('vi-VN').format(Number(v ?? 0));
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Bản in hóa đơn ${e(invoice.code)}</title>
  <meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:14px Arial;color:#172b39;padding:28px;max-width:850px;margin:auto}h1,h2{text-align:center}.invoice-table{overflow-x:auto}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{border:1px solid #bbb;padding:10px}td:nth-child(3){white-space:nowrap}td:nth-child(4){text-align:center}td:nth-child(n+5){text-align:right}footer{margin-top:35px}@media screen and (max-width:600px){body{padding:14px}h1{font-size:22px}h2{font-size:18px}.invoice-table table{min-width:650px}footer span{float:none!important;display:block;margin-top:18px}}@media print{button{display:none}.invoice-table{overflow:visible}}</style></head><body>
  <h2>${e(invoice.company?.name || 'Đơn vị bán hàng — cần cấu hình')}</h2><p>MST: ${e(invoice.company?.tax_code)} · ${e(invoice.company?.address)}</p>
  <h1>HÓA ĐƠN BÁN HÀNG</h1><p>Số: ${e(invoice.code)} · Ngày: ${e(invoice.date)}</p>
  <p>Khách hàng: ${e(invoice.customer)}</p><p>MST: ${e(invoice.customer_data?.tax_code)} · Địa chỉ: ${e(invoice.customer_data?.address)}</p>
  <div class="invoice-table"><table><thead><tr><th>Mã</th><th>Tên hàng</th><th>Đơn vị</th><th>Số lượng</th><th>Đơn giá</th><th>Chiết khấu</th><th>Thuế</th><th>Thành tiền</th></tr></thead><tbody>
  ${(invoice.lines ?? []).map((l: any) => `<tr><td>${e(l.code)}</td><td>${e(l.name)}</td><td>${e(l.unit)}</td><td>${money(l.quantity)}</td><td>${money(l.price)}</td><td>${money(l.discount)}</td><td>${money(l.vat)}</td><td>${money(l.total)}</td></tr>`).join('')}</tbody></table></div>
  <p>Tiền hàng: ${money(invoice.subtotal)} ₫ · Thuế GTGT: ${money(invoice.vat)} ₫</p><h3>Tổng thanh toán: ${money(invoice.total)} ₫</h3>
  <footer>Khách hàng (ký, ghi rõ họ tên) <span style="float:right">Người bán hàng (ký, ghi rõ họ tên)</span></footer>
  <p style="margin-top:60px">Bản in/gửi khách, không phải hóa đơn điện tử có mã cơ quan thuế.</p></body></html>`;
}
