// Read-only local regression against user-selected PDFs. No upload or business writes.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const cache = new Map();
function localModule(path) {
  const file = path.endsWith('.ts') ? path : path + '.ts';
  if (cache.has(file)) return cache.get(file);
  const output = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {}; cache.set(file, exports);
  new Function('exports', 'require', output.outputText)(exports, (name) => {
    if (!name.startsWith('./')) throw new Error('Only local parser modules are permitted');
    return localModule(resolve(dirname(file), name));
  });
  return exports;
}
const { taxPdfTextRows } = localModule(resolve('src/app/pages/tax-accounting/tax-pdf-layout.ts'));
const { parseTaxInvoiceText } = localModule(resolve('src/app/pages/tax-accounting/tax-invoice-parser.ts'));
if (!process.argv[2]) throw new Error('Pass a PDF path');
const task = getDocument({ data: new Uint8Array(readFileSync(process.argv[2])) });
try {
  const pdf = await task.promise; const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) pages.push(taxPdfTextRows((await (await pdf.getPage(p)).getTextContent()).items).join('\n'));
  const parsed = parseTaxInvoiceText(pages.join('\n\f\n'));
  if (process.argv.includes('--text')) console.log(pages.join('\n\f\n'));
  console.log(JSON.stringify({ pages: pdf.numPages, invoice: parsed.invoice, date: parsed.date, lines: parsed.lines.map((l) => ({ name: l.source_name, unit: l.unit, quantity: l.quantity, price: l.unit_price, amount: l.source_amount, rate: l.vat_rate })), subtotal: parsed.subtotal, vat: parsed.vat, total: parsed.total, issues: parsed.issues }, null, 2));
  if (!parsed.lines.length || !parsed.total || parsed.multipleInvoices || parsed.issues.length) process.exitCode = 1;
} finally { await task.destroy(); }
