import { Component, ElementRef, InjectionToken, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent } from '@ionic/angular';
import { AuthService } from '../../core/services/auth.service';
import { TaxAccountingService, TaxRow, TaxSnapshot } from '../../core/services/tax-accounting.service';
import { formatTaxError, normalizeTaxName, parseTaxInvoiceText, taxInvoiceHtml } from './tax-utils';
import { readTaxPdf } from './tax-pdf';
import { reviewTaxImport } from './tax-import-review';

export const TAX_PDF_READER = new InjectionToken('TAX_PDF_READER', { providedIn: 'root', factory: () => readTaxPdf });

@Component({
  selector: 'app-tax-accounting',
  imports: [CommonModule, FormsModule, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent],
  templateUrl: './tax-accounting.page.html', styleUrls: ['./tax-accounting.page.scss'],
})
export class TaxAccountingPage implements OnInit {
  readonly api = inject(TaxAccountingService);
  readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly readPdf = inject(TAX_PDF_READER);
  @ViewChild('invoiceFrame') invoiceFrame?: ElementRef<HTMLIFrameElement>;
  @ViewChild('editorPanel') editorPanel?: ElementRef<HTMLElement>;
  @ViewChild('importRows') importRows?: ElementRef<HTMLElement>;
  invoicePreview: SafeHtml | null = null;
  readonly books = signal<TaxRow[]>([]);
  readonly bookId = signal('');
  readonly state = signal<TaxSnapshot>({ catalog: [], mappings: [], documents: [], lines: [], lots: [], allocations: [], audit: [], members: [] });
  readonly book = computed(() => this.books().find((b) => b.id === this.bookId()));
  readonly owner = computed(() => this.book()?.['owner_id'] === this.auth.session()?.user?.id);
  readonly writable = computed(() => this.owner() || this.state().members.some((m) => m['user_id'] === this.auth.session()?.user?.id && m['role'] === 'accountant'));
  readonly busy = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly section = signal('overview');
  readonly tabs = [['overview', 'Tổng quan'], ['purchase', 'Hóa đơn mua'], ['sale', 'Hóa đơn bán'], ['stock', 'Tồn theo hóa đơn'], ['catalog', 'Danh mục'], ['reports', 'Nhập – xuất – tồn'], ['settings', 'Cài đặt']];
  readonly catalogKinds = [['product', 'Hàng hóa'], ['supplier', 'Nhà cung cấp'], ['customer', 'Khách hàng'], ['warehouse', 'Kho']];
  bookName = '';
  search = '';
  fromDate = '';
  toDate = '';
  catalogKind = 'product';
  catalogForm: any = this.newCatalog();
  editor: any = null;
  editorId: string | null = null;
  editorLines: any[] = [];
  confirmedImport = false;
  importText = '';
  importTotal = '';
  importWarning = '';
  importFileName = '';
  importError = '';
  importSupplier = '';
  importTaxCode = '';
  importSubtotal = '';
  importVat = '';
  importIssues: string[] = [];
  importNumberStyle: 'auto' | 'vi' | 'en' = 'auto';
  detectedNumberStyle = 'vi';
  mapping: any = { supplier: '', source: '', product: '' };
  company: any = {};
  includeVat = false;
  memberEmail = '';
  memberRole = 'viewer';
  payment: any = null;
  readonly inPeriod = (d: TaxRow) => (!this.fromDate || d['document_date'] >= this.fromDate) && (!this.toDate || d['document_date'] <= this.toDate);
  money(value: unknown) { return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(Number(value ?? 0)); }
  today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catalog(kind: string) { return this.state().catalog.filter((c) => c['kind'] === kind); }
  name(id: string) { return this.state().catalog.find((c) => c.id === id)?.['name'] ?? '—'; }
  product(id: string) { return this.state().catalog.find((c) => c.id === id); }
  documents(kind?: string) {
    return this.state().documents.filter((d) => (!kind || d['kind'] === kind) && this.inPeriod(d) &&
      `${d['code']} ${d['invoice_no'] ?? ''} ${this.name(d['partner_id'])}`.toLocaleLowerCase('vi').includes(this.search.toLocaleLowerCase('vi')))
      .sort((a, b) => b['document_date'].localeCompare(a['document_date']));
  }
  posted(kind?: string) { return this.documents(kind).filter((d) => d['status'] === 'posted'); }
  sum(field: string, kind?: string) { return this.posted(kind).reduce((sum, d) => sum + Number(d[field] ?? 0), 0); }
  stock(product: string) { return this.state().lots.filter((l) => l['product_id'] === product).reduce((s, l) => s + Number(l['remaining_quantity']), 0); }
  stockValue() { return this.state().lots.reduce((s, l) => s + Number(l['remaining_quantity']) * Number(l['unit_cost']), 0); }
  lineName(line: any) { return line.source_name || line.internal_name || this.product(line.product_id)?.['name'] || 'Chưa nhập tên sản phẩm'; }
  lineAmount(line: any) { return Math.round((Number(line.quantity || 0) * Number(line.unit_price || 0) - Number(line.discount || 0)) * 100) / 100; }
  stockedProducts() { return this.catalog('product').filter((p) => this.stock(p.id) > 0).length; }
  conversionLabels(c: TaxRow) { return Object.entries(c['data']?.conversions ?? {}).map(([unit, quantity]) => `1 ${unit} = ${this.money(quantity)} ${c['data']?.base_unit || 'cái'}`); }
  invalidateImportReview(event: Event) { if ((event.target as HTMLInputElement)?.type !== 'checkbox') this.confirmedImport = false; }
  private reveal(target: 'editor' | 'items') { setTimeout(() => (target === 'items' ? this.importRows : this.editorPanel)?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' })); }
  inventoryPeriod() {
    return this.catalog('product').map((p) => {
      let opening = 0, incoming = 0, outgoing = 0;
      for (const l of this.state().lines.filter((l) => l['product_id'] === p.id)) {
        const d = this.state().documents.find((d) => d.id === l['document_id']);
        if (!d || d['status'] !== 'posted' || (this.toDate && d['document_date'] > this.toDate)) continue;
        const q = Number(l['base_quantity']); const sign = d['kind'] === 'purchase' ? 1 : -1;
        if (this.fromDate && d['document_date'] < this.fromDate) opening += q * sign;
        else if (sign > 0) incoming += q; else outgoing += q;
      }
      return { id: p.id, code: p['code'], name: p['name'], opening, incoming, outgoing, ending: opening + incoming - outgoing };
    });
  }
  documentLines(id: string) { return this.state().lines.filter((l) => l['document_id'] === id).sort((a, b) => a['sort_order'] - b['sort_order']); }
  allocations(line: string) { return this.state().allocations.filter((a) => a['line_id'] === line); }
  async ngOnInit() { await this.run(async () => { this.books.set(await this.api.books()); const initial = this.books().find((b) => !b['is_demo']) ?? this.books()[0]; if (initial) await this.loadBook(initial.id); }); }
  async run(action: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(''); this.message.set('');
    try { await action(); } catch (e: any) { this.error.set(formatTaxError(e?.message ?? 'Thao tác thất bại')); } finally { this.busy.set(false); }
  }
  async loadBook(id: string) {
    this.editor = null;
    const snapshot = await this.api.load(id);
    this.bookId.set(id); this.state.set(snapshot);
    this.company = { ...(this.book()?.['company'] ?? {}) }; this.includeVat = !!this.book()?.['include_vat_in_cost'];
  }
  chooseBook(id: string) { return this.run(() => this.loadBook(id)); }
  async createBook(demo = false) {
    await this.run(async () => {
      const id = await this.api.rpc<string>('tax_create_book', { p_name: demo ? 'Sổ mẫu — không phải dữ liệu thật' : this.bookName.trim(), p_demo: demo });
      this.books.set(await this.api.books()); await this.loadBook(id);
      if (demo) await this.seedDemo();
      this.message.set(demo ? 'Đã tạo sổ mẫu riêng: HG1000 còn 500 cái.' : 'Đã tạo sổ trống riêng biệt.');
    });
  }
  newCatalog() { return { id: null, code: '', name: '', base_unit: 'cái', group: '', conversions: '{}', temporary: false, tax_code: '', address: '', phone: '' }; }
  editCatalog(c: TaxRow) { this.catalogForm = { ...this.newCatalog(), id: c.id, code: c['code'], name: c['name'], ...c['data'], conversions: JSON.stringify(c['data']?.conversions ?? {}) }; }
  async saveCatalog() {
    await this.run(async () => {
      const f = this.catalogForm;
      const conversions = JSON.parse(f.conversions);
      if (Object.values(conversions).some((v) => !Number.isFinite(Number(v)) || Number(v) <= 0)) throw new Error('Quy đổi phải lớn hơn 0');
      await this.api.rpc('tax_save_catalog', { p_book: this.bookId(), p_kind: this.catalogKind, p_id: f.id, p_code: f.code, p_name: f.name,
        p_data: { base_unit: f.base_unit, group: f.group, conversions, temporary: f.temporary, tax_code: f.tax_code, address: f.address, phone: f.phone } });
      this.catalogForm = this.newCatalog(); await this.loadBook(this.bookId()); this.message.set('Đã lưu danh mục riêng của sổ.');
    });
  }
  saveMapping() { return this.run(async () => {
    await this.api.rpc('tax_save_mapping', { p_book: this.bookId(), p_supplier: this.mapping.supplier, p_source: this.mapping.source, p_product: this.mapping.product });
    await this.loadBook(this.bookId()); this.message.set('Đã ghi nhớ tên nguồn. Các chứng từ cũ giữ nguyên ảnh chụp dữ liệu.');
  }); }
  blankLine() { return { product_id: '', source_name: '', unit: 'cái', quantity: '1', unit_price: '0', discount: '0', vat_rate: '0.08', manual_lots: [], manualText: '' }; }
  emptyImportLine() { return { ...this.blankLine(), unit: '', quantity: '', unit_price: '', vat_rate: '', source_amount: '' }; }
  customVat(line: any) { return !['', '0', '0.05', '0.08', '0.1'].includes(String(line.vat_rate)); }
  vatPercent(line: any) { return this.money(Number(line.vat_rate) * 100); }
  newDocument(kind: string) {
    this.editorId = null; this.editorLines = [this.blankLine()]; this.resetImport();
    this.editor = { kind, code: `${kind === 'purchase' ? 'MH' : 'BH'}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, partner_id: '', warehouse_id: this.catalog('warehouse')[0]?.id ?? '',
      document_date: this.today(), invoice_no: '', note: '', source_type: 'manual', paid_total: '0',
      posting_notes: '' };
    this.reveal('editor');
  }
  editDocument(d: TaxRow) {
    this.resetImport(); this.editorId = d.id; this.editor = { ...d }; this.confirmedImport = true;
    this.importTotal = d['source_type'] === 'manual' ? '' : String(d['total'] ?? '');
    if (d['source_type'] !== 'manual') { this.importSubtotal = String(d['subtotal'] ?? ''); this.importVat = String(d['vat_total'] ?? ''); }
    this.editorLines = this.documentLines(d.id).map((l) => ({ ...l, product_id: l['product_id'] ?? '', ...(d['source_type'] !== 'manual' ? { source_amount: String(l['subtotal']) } : {}), manualText: l['manual_lots']?.length ? JSON.stringify(l['manual_lots']) : '' }));
    this.reveal('editor');
  }
  selectProduct(line: any) { const p = this.product(line.product_id); if (p && !line.source_name) { line.unit = p['data']?.base_unit ?? 'cái'; } }
  matchNames() {
    if (!this.editor) return;
    for (const line of this.editorLines) {
      const mapping = this.state().mappings.find((m) => m['supplier_id'] === this.editor.partner_id && m['normalized_name'] === normalizeTaxName(line.source_name));
      line.product_id = mapping?.['product_id'] ?? '';
    }
  }
  async saveDocument(post: boolean) {
    await this.run(async () => {
      if (this.importError) throw new Error('File chưa đọc thành công. Chọn lại file hợp lệ trước khi cất chứng từ.');
      if (this.editor.source_type !== 'manual' && !this.confirmedImport) throw new Error('Cần xác nhận đã đối chiếu dữ liệu nhập với chứng từ gốc');
      if (this.editor.source_type !== 'manual' && !/^\d+(?:\.\d{1,2})?$/.test(String(this.importTotal))) throw new Error('Nhập tổng thanh toán trên hóa đơn gốc để đối chiếu trước khi cất.');
      if (this.editor.kind === 'purchase' && this.editor.source_type !== 'manual') {
        const checks = reviewTaxImport(this.editorLines, { subtotal: this.importSubtotal, vat: this.importVat, total: this.importTotal });
        if (!this.editor.invoice_no?.trim()) checks.unshift('Nhập số hóa đơn theo file gốc.');
        if (!this.editor.document_date || Number.isNaN(Date.parse(this.editor.document_date))) checks.unshift('Nhập ngày hóa đơn hợp lệ.');
        if (!this.editor.partner_id && !this.importSupplier) checks.unshift('Chọn nhà cung cấp theo hóa đơn gốc.');
        if (checks.length) { this.importIssues = checks; throw new Error(checks[0]); }
      }
      if (this.editor.kind === 'purchase' && this.editorLines.some((l) => !String(l.source_name ?? '').trim() || Number(l.quantity) <= 0)) throw new Error('Điền tên sản phẩm và số lượng cho từng dòng trước khi lưu.');
      if (this.editor.kind === 'purchase') await this.prepareImportCatalog();
      const lines = this.editorLines.map((l) => ({ ...l, manual_lots: l.manualText?.trim() ? JSON.parse(l.manualText) : [] }));
      if (this.editor.kind === 'purchase' && post) {
        for (const line of lines) {
          if (!line.product_id || !line.source_name.trim()) throw new Error('Chọn mã nội bộ và tên nguồn cho tất cả dòng mua');
          const mapping = this.state().mappings.find((m) => m['supplier_id'] === this.editor.partner_id && m['normalized_name'] === normalizeTaxName(line.source_name));
          if (!mapping || mapping['product_id'] !== line.product_id) throw new Error('Tên mua chưa gán. Hãy lưu bảng gán tên ở Danh mục trước.');
        }
      }
      const totals = this.importSubtotal !== '' && this.importVat !== '' && this.importTotal !== '' ? { subtotal: String(this.importSubtotal), vat: String(this.importVat), total: String(this.importTotal) } : null;
      const imported = this.editor.kind === 'purchase' && this.editor.source_type !== 'manual' && totals;
      const id = await this.api.rpc<string>(imported ? 'tax_save_import_document' : 'tax_save_document', {
        p_book: this.bookId(), p_header: { ...this.editor, source_total: this.importTotal }, p_lines: lines, p_id: this.editorId,
        ...(imported ? { p_totals: totals } : {}),
      });
      this.editorId = id; // If posting fails, retry updates this draft instead of creating another.
      if (post) await this.api.rpc('tax_post_document', { p_book: this.bookId(), p_id: id, p_post: true });
      await this.loadBook(this.bookId()); this.message.set(post ? 'Đã ghi sổ và cập nhật lô.' : 'Đã cất nháp. Tồn và báo cáo chính thức chưa thay đổi.');
    });
  }
  post(d: TaxRow, posted: boolean) { return this.run(async () => {
    await this.api.rpc('tax_post_document', { p_book: this.bookId(), p_id: d.id, p_post: posted });
    await this.loadBook(this.bookId()); this.message.set(posted ? 'Đã ghi sổ.' : 'Đã bỏ ghi và đảo đúng các lô.');
  }); }
  recordPayment() { return this.run(async () => {
    await this.api.rpc('tax_record_payment', { p_book: this.bookId(), p_id: this.payment.id, p_amount: this.payment.amount, p_date: this.payment.date, p_nonce: this.payment.nonce });
    this.payment = null; await this.loadBook(this.bookId()); this.message.set('Đã ghi thu/chi riêng của sổ thuế, cập nhật công nợ chứng từ.');
  }); }
  newPayment(d: TaxRow) { this.payment = { id: d.id, code: d['code'], amount: '', date: this.today(), nonce: crypto.randomUUID() }; }
  async invoice(d: TaxRow) {
    await this.run(async () => {
      const payload = await this.api.rpc('tax_issue_invoice', { p_book: this.bookId(), p_id: d.id });
      // Only our fixed, escaped customer whitelist renderer is trusted. No imported HTML.
      this.invoicePreview = this.sanitizer.bypassSecurityTrustHtml(taxInvoiceHtml(payload));
      this.state.update((s) => ({ ...s, documents: s.documents.map((v) => v.id === d.id ? { ...v, invoice_status: 'issued' } : v) }));
    });
  }
  printInvoice() { this.invoiceFrame?.nativeElement.contentWindow?.print(); }
  private async prepareImportCatalog() {
    if (this.editor.source_type === 'manual') return;
    if (!this.editor.partner_id && this.importSupplier) {
      const existing = this.catalog('supplier').find((c) => normalizeTaxName(c['name']) === normalizeTaxName(this.importSupplier));
      if (existing) this.editor.partner_id = existing.id;
      else {
        const code = `NCC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        const id = await this.api.rpc<string>('tax_save_catalog', { p_book: this.bookId(), p_kind: 'supplier', p_code: code, p_name: this.importSupplier, p_data: { tax_code: this.importTaxCode } });
        this.state.update((s) => ({ ...s, catalog: [...s.catalog, { id, kind: 'supplier', name: this.importSupplier, code, data: { tax_code: this.importTaxCode } }] }));
        this.editor.partner_id = id;
      }
      this.matchNames();
    }
    if (!this.editor.warehouse_id && !this.catalog('warehouse').length) {
      const id = await this.api.rpc<string>('tax_save_catalog', { p_book: this.bookId(), p_kind: 'warehouse', p_code: 'KHO-HOA-DON', p_name: 'Kho hóa đơn', p_data: {} });
      this.state.update((s) => ({ ...s, catalog: [...s.catalog, { id, kind: 'warehouse', code: 'KHO-HOA-DON', name: 'Kho hóa đơn', data: {} }] }));
      this.editor.warehouse_id = id;
    }
  }
  resetImport() {
    this.confirmedImport = false; this.importText = ''; this.importTotal = '';
    this.importWarning = ''; this.importFileName = ''; this.importError = '';
    this.importSupplier = ''; this.importTaxCode = ''; this.importSubtotal = ''; this.importVat = '';
    this.importIssues = []; this.importNumberStyle = 'auto'; this.detectedNumberStyle = 'vi';
  }
  parseText() {
    this.confirmedImport = false;
    try {
    const parsed = parseTaxInvoiceText(this.importText, this.importNumberStyle === 'auto' ? undefined : this.importNumberStyle);
    this.importWarning = parsed.warning; this.importTotal = parsed.total;
    this.importSupplier = parsed.supplier; this.importTaxCode = parsed.taxCode;
    this.importSubtotal = parsed.subtotal; this.importVat = parsed.vat;
    this.importIssues = parsed.issues; this.detectedNumberStyle = parsed.numberStyle;
    this.editor.invoice_no = parsed.invoice;
    this.editor.document_date = parsed.date;
    const supplier = this.catalog('supplier').find((s) => normalizeTaxName(s['name']) === normalizeTaxName(parsed.supplier));
    this.editor.partner_id = supplier?.id ?? ''; this.editor.source_type = 'pdf'; this.editorLines = parsed.lines.length ? parsed.lines : [this.emptyImportLine()];
    this.importError = parsed.multipleInvoices ? 'PDF có nhiều hóa đơn. Hãy tách từng hóa đơn trước khi lưu để tránh gộp nhầm.' : parsed.currency && parsed.currency !== 'VND' ? `Hóa đơn ghi ${parsed.currency}; chưa thể tự quy đổi sang sổ VND. Không lưu số ngoại tệ như tiền đồng.` : ''; this.matchNames();
    if (parsed.lines.length) this.reveal('items');
    } catch (e: any) { this.importError = e?.message ?? 'Không đọc được nội dung'; }
  }
  async importFile(event: Event) {
    const input = event.target as HTMLInputElement; const file = input.files?.[0]; input.value = '';
    if (!file) return;
    await this.run(async () => {
      // A replacement file must never retain the preceding invoice's lines or confirmation.
      this.resetImport(); this.importFileName = file.name;
      this.editorLines = [this.emptyImportLine()];
      Object.assign(this.editor, { invoice_no: '', partner_id: '', document_date: this.today(), paid_total: '0', source_type: 'pdf' });
      try {
      if (file.size > 10 * 1024 * 1024) throw new Error('Chỉ nhận file tối đa 10 MB');
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (ext === 'txt') { this.importText = await file.text(); this.parseText(); }
      else if (ext === 'pdf') {
        this.importText = await this.readPdf(new Uint8Array(await file.arrayBuffer()));
        if (!this.importText.trim()) this.importWarning = 'PDF scan không có text. Chưa hỗ trợ OCR; hãy nhập/sửa tay và đối chiếu bản gốc.';
        else this.parseText();
      } else if (ext === 'xlsx' || ext === 'csv') {
        const XLSX = await import('xlsx'); const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellFormula: false, cellHTML: false });
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[wb.SheetNames[0]], { raw: false });
        if (!rows.length || rows.length > 500) throw new Error('File cần có 1–500 dòng');
        this.editorLines = rows.map((r) => ({ ...this.blankLine(), source_name: String(r['Tên nguồn'] ?? ''), product_id: '',
          unit: String(r['Đơn vị'] ?? 'cái'), quantity: String(r['Số lượng'] ?? ''), unit_price: String(r['Đơn giá'] ?? ''), vat_rate: String(r['Thuế suất'] ?? '') }));
        this.editor.source_type = 'excel'; this.confirmedImport = false; this.matchNames();
        this.importWarning = 'Mẫu cột: Tên nguồn | Đơn vị | Số lượng | Đơn giá | Thuế suất (0.08). Kiểm tra từng dòng; nhập số máy, không dùng dấu phân cách hàng nghìn.';
      } else throw new Error('Chỉ nhận PDF, TXT, CSV hoặc XLSX');
      } catch (e: any) {
        this.importError = e?.message ?? 'Không đọc được file';
        throw e;
      }
    });
  }
  async settings() { await this.run(async () => {
    await this.api.rpc('tax_configure_book', { p_book: this.bookId(), p_company: this.company, p_include_vat: this.includeVat });
    this.books.set(await this.api.books()); this.message.set('Đã lưu cấu hình sổ riêng.');
  }); }
  invite() { return this.run(async () => { await this.api.rpc('tax_set_member', { p_book: this.bookId(), p_email: this.memberEmail, p_role: this.memberRole }); await this.loadBook(this.bookId()); this.message.set('Đã cập nhật quyền theo sổ.'); }); }
  clearDemo() { if (!confirm('Xóa toàn bộ dữ liệu trong sổ MẪU này? Thao tác không phục hồi.')) return; return this.run(async () => {
    await this.api.rpc('tax_clear_demo', { p_book: this.bookId() }); await this.loadBook(this.bookId()); this.message.set('Đã dọn dữ liệu mẫu trong sổ này.');
  }); }
  exportReport() {
    const rows = [['Loại', 'Số hóa đơn', 'Ngày', 'Đối tác', 'Sản phẩm', 'Đơn vị', 'Số lượng', 'Đơn giá', 'Tiền hàng', 'Thuế', 'Thành tiền'],
      ...this.posted().flatMap((d) => this.documentLines(d.id).map((l) => [d['kind'] === 'sale' ? 'Bán' : 'Mua', d['invoice_no'] || d['code'], d['document_date'], this.name(d['partner_id']), this.lineName(l), l['unit'], l['quantity'], l['unit_price'], l['subtotal'], l['vat'], l['total']]))];
    const csv = '\ufeff' + rows.map((r) => r.map((v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/^[=+@-]/, "'$&") + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'bao-cao-ke-toan-thue.csv'; link.click(); URL.revokeObjectURL(url);
  }
  private async seedDemo() {
    const ids: Record<string, string> = {};
    for (const [kind, code, name, data] of [
      ['warehouse', 'KHO-CHINH', 'Kho chính', {}], ['supplier', 'NCC-A', 'Công ty A', {}], ['supplier', 'NCC-B', 'Công ty B', {}],
      ['customer', 'KH-C', 'Công ty C', {}], ['customer', 'KH-D', 'Công ty D', {}],
      ['product', 'HG1000', 'Hộp Giấy 1000ml', { base_unit: 'cái', group: 'Hộp Giấy', conversions: {} }],
      ['product', 'HT04', 'Hộp Nhựa HT04', { base_unit: 'cái', group: 'Hộp Nhựa', conversions: { cây: 50, thùng: 500 }, temporary: true }],
      ['product', 'HT05', 'Hộp Nhựa HT05', { base_unit: 'cái', group: 'Hộp Nhựa', conversions: { cây: 100, thùng: 1000 }, temporary: true }],
    ] as const) ids[code] = await this.api.rpc<string>('tax_save_catalog', { p_book: this.bookId(), p_kind: kind, p_code: code, p_name: name, p_data: data });
    const sources = ['hộp giấy 1000 ml có chống nước', 'hộp giấy cao cấp 1000ml'];
    for (const [i, supplier] of ['NCC-A', 'NCC-B'].entries()) {
      await this.api.rpc('tax_save_mapping', { p_book: this.bookId(), p_supplier: ids[supplier], p_source: sources[i], p_product: ids['HG1000'] });
      const id = await this.api.rpc<string>('tax_save_document', { p_book: this.bookId(), p_header: { kind: 'purchase', code: `MH-${i ? 'B' : 'A'}-001`, partner_id: ids[supplier], warehouse_id: ids['KHO-CHINH'], document_date: `2026-12-0${i + 1}` },
        p_lines: [{ product_id: ids['HG1000'], source_name: sources[i], unit: 'cái', quantity: '1000', unit_price: i ? '2500' : '2000', vat_rate: '0' }] });
      await this.api.rpc('tax_post_document', { p_book: this.bookId(), p_id: id });
    }
    const id = await this.api.rpc<string>('tax_save_document', { p_book: this.bookId(), p_header: { kind: 'sale', code: 'BH-C-001', partner_id: ids['KH-C'], warehouse_id: ids['KHO-CHINH'], document_date: '2026-12-03' },
      p_lines: [{ product_id: ids['HG1000'], unit: 'cái', quantity: '1500', unit_price: '3500', vat_rate: '0.08' }] });
    await this.api.rpc('tax_post_document', { p_book: this.bookId(), p_id: id }); await this.loadBook(this.bookId());
  }
}
