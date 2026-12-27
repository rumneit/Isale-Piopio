export type InvoiceNumberStyle = 'vi' | 'en';
interface InvoiceHeader { [key: string]: number; name: number; quantity: number; }
interface InvoiceFields {
  [key: string]: string | undefined;
  name: string; quantity: string; price: string; amount: string;
  unit?: string; rate?: string; discount?: string; discount_percent?: string; vat?: string; index?: string;
}
const normalize = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
export function invoiceNumberStyle(text: string): InvoiceNumberStyle {
  const numbers = text.match(/\d[\d.,]*\d/g) ?? [];
  let vi = 0, en = 0;
  for (const n of numbers) {
    if (n.includes('.') && n.includes(',')) { if (n.lastIndexOf(',') > n.lastIndexOf('.')) vi++; else en++; }
    else if (/^\d{1,3}(,\d{3})+$/.test(n)) en++;
    else if (/^\d{1,3}(\.\d{3})+$/.test(n)) vi++;
  }
  return en > vi ? 'en' : 'vi';
}
export function invoiceNumber(text: string, style: InvoiceNumberStyle = 'vi'): string {
  let value = text.trim().replace(/\s/g, '').replace(/(?:VND|VNĐ|₫|đ)$/i, '');
  if (value.includes('.') && value.includes(',')) {
    const decimal = value.lastIndexOf(',') > value.lastIndexOf('.') ? ',' : '.';
    const grouping = decimal === ',' ? '.' : ',';
    const [whole, fraction, extra] = value.split(decimal);
    if (extra !== undefined || !/^\d+$/.test(fraction) || !(new RegExp(`^\\d{1,3}(?:\\${grouping}\\d{3})+$`)).test(whole)) throw new Error(`Số không rõ định dạng: ${text}`);
    value = whole.split(grouping).join('') + '.' + fraction;
  } else if (value.includes(',')) {
    value = style === 'en' && /^\d{1,3}(,\d{3})+$/.test(value) ? value.replace(/,/g, '') : value.replace(',', '.');
  } else if (value.includes('.') && style === 'vi' && /^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error(`Số không hợp lệ: ${text}`);
  return value;
}
export function invoiceCells(row: string): string[] {
  if (row.includes('|')) { const parts = row.split('|').map((v) => v.trim()); if (!parts[0]) parts.shift(); if (!parts.at(-1)) parts.pop(); return parts; }
  return row.includes('\t') ? row.split('\t').map((v) => v.trim()) : row.split(/ {2,}/).map((v) => v.trim());
}
function column(text: string): string {
  const v = normalize(text);
  if (/tien thue|vat amount|tax amount/.test(v)) return 'vat';
  if (/thue suat|vat rate|tax rate|^vat$|^gtgt$/.test(v)) return 'rate';
  if (/don gia|unit price|^price$/.test(v)) return 'price';
  if (/chiet khau|discount|^ck/.test(v)) return v.includes('%') ? 'discount_percent' : 'discount';
  if (/so luong|quantity|^qty$|^sl$/.test(v)) return 'quantity';
  if (/don vi|^dvt$|^unit$/.test(v)) return 'unit';
  if (/ten hang|ten san pham|hang hoa dich vu|description|item name|product name/.test(v)) return 'name';
  if (/ma hang|item code|product code/.test(v)) return 'code';
  if (/thanh tien|^amount$|^tien hang$|net amount/.test(v)) return 'amount';
  if (/^stt$|^no$|^no\b/.test(v)) return 'index';
  return '';
}
export function parseInvoiceRows(rows: string[], rate: string, style: InvoiceNumberStyle) {
  const lines: any[] = []; const issues: string[] = []; const indices: number[] = [];
  let lastItem = -1; let header: InvoiceHeader | null = null; let headerSize = 0;
  const recent: string[][] = [];
  rows.forEach((row, rowIndex) => {
    if (/^A\s+B\s+C\s+1\s+2\s+3\s*=/.test(row)) return;
    const cells = invoiceCells(row);
    const possible = Object.fromEntries(cells.map((v, i) => [column(v), i]).filter(([key]) => key));
    recent.push(cells); if (recent.length > 3) recent.shift();
    if (cells.length > 2 && Object.keys(possible).length >= 2) {
      const combined = cells.map((_, i) => recent.filter((r) => r.length === cells.length).map((r) => r[i]).join(' '));
      const combinedHeader = Object.fromEntries(combined.map((v, i) => [column(v), i]).filter(([key]) => key));
      const candidate = ['name', 'quantity', 'price', 'amount'].every((k) => k in possible) ? possible : combinedHeader;
      if (['name', 'quantity', 'price', 'amount'].every((k) => k in candidate)) { header = candidate as InvoiceHeader; headerSize = cells.length; return; }
    }
    let fields: InvoiceFields | null = null;
    if (header && cells.length === headerSize && cells[header.name] && /^\d/.test(cells[header.quantity] ?? '')) {
      fields = Object.fromEntries(Object.entries(header).map(([key, i]) => [key, cells[i]])) as InvoiceFields;
    } else if (cells.length === 6 && /^\d+[.)]?$/.test(cells[0])) {
      fields = { index: cells[0], name: cells[1], unit: cells[2], quantity: cells[3], price: cells[4], amount: cells[5] };
    }
    if (!fields) {
      if (/^\d+[.)]?\s+\p{L}.*\d$/u.test(row)) issues.push(`Dòng chữ ${rowIndex + 1}: có thể còn dòng hàng chưa đọc được.`);
      return;
    }
    try {
      const quantity = invoiceNumber(fields.quantity, style), price = invoiceNumber(fields.price, style), amount = invoiceNumber(fields.amount, style);
      const rateValue = fields.rate ? fields.rate.match(/^(\d+(?:[,.]\d+)?)\s*%?$/)?.[1] : '';
      const vatRate = fields.rate ? rateValue ? String(Number(rateValue.replace(',', '.')) / 100) : '' : rate;
      let discount = fields.discount ? invoiceNumber(fields.discount, style) : '0';
      if (fields.discount_percent) {
        const percent = Number(invoiceNumber(fields.discount_percent.replace('%', ''), style));
        if (percent > 100) throw new Error('Chiết khấu vượt 100%');
        discount = String(Math.round(Number(quantity) * Number(price) * percent) / 100);
      }
      const sourceVat = fields.vat ? invoiceNumber(fields.vat, style) : '';
      const lineIssues: string[] = [];
      if (!fields.unit) lineIssues.push('Chưa đọc được đơn vị.');
      if (!vatRate) lineIssues.push('Chưa xác định thuế suất.');
      if (Number(quantity) <= 0) lineIssues.push('Số lượng phải lớn hơn 0.');
      if (Math.abs(Number(quantity) * Number(price) - Number(discount) - Number(amount)) > 0.011) lineIssues.push('Số lượng × đơn giá − chiết khấu không khớp thành tiền trên PDF.');
      if (lineIssues.length) issues.push(...lineIssues.map((v) => `Dòng hàng ${lines.length + 1}: ${v}`));
      lines.push({ source_name: fields.name, unit: fields.unit || '', quantity, unit_price: price, source_amount: amount,
        source_vat: sourceVat, discount, vat_rate: vatRate, product_id: '', manual_lots: [], source_row: fields.index ?? '', review_issues: lineIssues });
      if (/^\d+[.)]?$/.test(fields.index ?? '')) indices.push(parseInt(fields.index!, 10));
      lastItem = rowIndex;
    } catch { issues.push(`Dòng chữ ${rowIndex + 1}: số lượng, đơn giá hoặc thành tiền chưa rõ định dạng; cần kiểm tra file gốc.`); }
  });
  for (let i = 1; i < indices.length; i++) {
    if (indices[i] !== indices[i - 1] + 1) { issues.push('Số thứ tự dòng hàng bị thiếu hoặc lặp; kiểm tra đủ các trang và dòng hàng.'); break; }
  }
  return { lines, issues, lastItem };
}
