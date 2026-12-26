import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

export interface TaxRow { [key: string]: any; id: string; }
export interface TaxSnapshot {
  catalog: TaxRow[]; mappings: TaxRow[]; documents: TaxRow[]; lines: TaxRow[];
  lots: TaxRow[]; allocations: TaxRow[]; audit: TaxRow[]; members: TaxRow[];
}
/** Deliberately has no dependency on Products/Orders/Customers/Inventory services. */
@Injectable({ providedIn: 'root' })
export class TaxAccountingService {
  private readonly sb = inject(SupabaseService);
  async rpc<T = any>(name: string, args: Record<string, unknown>): Promise<T> {
    if (!name.startsWith('tax_')) throw new Error('Thao tác ngoài phân hệ kế toán');
    const { data, error } = await this.sb.client.rpc(name, args);
    if (error) throw new Error(error.message);
    return data as T;
  }
  async books(): Promise<TaxRow[]> {
    const { data, error } = await this.sb.from('tax_books').select('*').order('created_at');
    if (error) throw new Error(SupabaseService.isMissingTable(error)
      ? 'Phân hệ chưa được khởi tạo trên Supabase. Cần chạy migration 202612260051_tax_accounting.sql.' : error.message);
    return data ?? [];
  }
  private async rows(table: string, book: string): Promise<TaxRow[]> {
    const result: TaxRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await this.sb.from(`tax_${table}`).select('*').eq('book_id', book).order('id').range(offset, offset + 499);
      if (error) throw new Error(error.message);
      result.push(...(data ?? []));
      if (!data || data.length < 500) return result;
    }
  }
  async load(book: string): Promise<TaxSnapshot> {
    const tables = ['catalog', 'mappings', 'documents', 'lines', 'lots', 'allocations', 'audit'] as const;
    const data = await Promise.all(tables.map((t) => this.rows(t, book)));
    const { data: members, error } = await this.sb.from('tax_members').select('*').eq('book_id', book);
    if (error) throw new Error(error.message);
    return { ...Object.fromEntries(tables.map((t, i) => [t, data[i]])), members: members ?? [] } as TaxSnapshot;
  }
}
