// Synthetic local-only PDFs for manual browser QA. No business data or external service.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const directory = process.argv[2];
if (!directory) throw new Error('Pass an output directory');
mkdirSync(directory, { recursive: true });
function pdfFile(name, streams) {
  const kids = streams.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  const cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <0000> <FFFF> <0000> endbfrange endcmap CMapName currentdict /CMap defineresource pop end end';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${streams.length} >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /Arial /Encoding /Identity-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Arial /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 >>] /ToUnicode 4 0 R >>',
    `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`];
  streams.forEach((content, i) => objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(join(directory, name), pdf);
}
const text = `CÔNG TY A
HÓA ĐƠN BÁN HÀNG
Số hóa đơn: QA-PDF-001
Ngày hóa đơn: 26/12/2026
STT | Tên hàng hóa | Đơn vị tính | Số lượng | Đơn giá | Thành tiền
1 | hộp giấy 1000 ml có chống nước | cái | 500 | 2.000 | 1.000.000
Cộng tiền hàng: 1.000.000
Thuế suất GTGT: 8%
Tiền thuế GTGT: 80.000
Tổng tiền thanh toán: 1.080.000`;
const hex = (line) => [...line].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
pdfFile('invoice-text.pdf', ['BT /F1 10 Tf 30 790 Td 24 TL\n' + text.split('\n').map((line, i) => `${i ? 'T* ' : ''}<${hex(line)}> Tj`).join('\n') + '\nET']);
pdfFile('no-text.pdf', ['']);
pdfFile('too-many-pages.pdf', Array(31).fill(''));
writeFileSync(join(directory, 'not-a-pdf.pdf'), 'Not a valid PDF');
writeFileSync(join(directory, 'broken.pdf'), '%PDF-1.4\nbroken content');
console.log(`Created five synthetic PDF cases in ${directory}`);
