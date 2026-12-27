-- Additive import-only RPC. All writes stay within the existing tax_* book.
-- Retain issuer VAT rounding without changing quantity, price or discount.
begin;
create or replace function public.tax_save_import_document(
  p_book uuid, p_header jsonb, p_lines jsonb, p_totals jsonb, p_id uuid default null
) returns uuid language plpgsql security definer set search_path=public as $$
declare d uuid; doc tax_documents; net numeric; tax numeric; gross numeric; paid numeric;
  delta numeric; line_id uuid; whole_invoice numeric; whole_lines numeric;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền sửa sổ này'; end if;
  if p_header->>'kind'<>'purchase' or coalesce(p_header->>'source_type','') not in ('pdf','excel') then
    raise exception 'Chỉ dùng cho hóa đơn mua nhập từ file'; end if;
  if coalesce(jsonb_typeof(p_lines),'')<>'array' or jsonb_array_length(p_lines) not between 1 and 500 then
    raise exception 'Hóa đơn cần có 1–500 dòng hàng'; end if;
  if coalesce(p_totals->>'subtotal','') !~ '^\d+(\.\d{1,2})?$'
    or coalesce(p_totals->>'vat','') !~ '^\d+(\.\d{1,2})?$'
    or coalesce(p_totals->>'total','') !~ '^\d+(\.\d{1,2})?$'
    or coalesce(p_header->>'paid_total','0') !~ '^\d+(\.\d{1,2})?$' then
    raise exception 'Nhập đúng tiền hàng, tiền thuế, tổng thanh toán trên hóa đơn'; end if;
  net:=(p_totals->>'subtotal')::numeric; tax:=(p_totals->>'vat')::numeric;
  gross:=(p_totals->>'total')::numeric; paid:=coalesce((p_header->>'paid_total')::numeric,0);
  if net+tax<>gross or paid>gross then raise exception 'Tổng thanh toán hoặc số đã thanh toán không khớp hóa đơn gốc'; end if;
  -- The existing RPC checks membership, locks this book and validates every line/FK.
  d:=tax_save_document(p_book,p_header||jsonb_build_object('source_total',null,'paid_total',0),p_lines,p_id);
  select * into doc from tax_documents where id=d and book_id=p_book;
  if doc.subtotal<>net then raise exception 'Tổng tiền hàng không khớp các dòng. Kiểm tra số lượng, đơn giá và chiết khấu'; end if;
  delta:=tax-doc.vat_total;
  if delta<>0 then
    select round(sum(l.subtotal*l.vat_rate),0),sum(round(l.subtotal*l.vat_rate,0))
      into whole_invoice,whole_lines from tax_lines l where l.document_id=d and l.book_id=p_book;
    if tax<>whole_invoice and tax<>whole_lines then
      raise exception 'Tiền thuế không khớp thuế suất hoặc cách làm tròn đến đồng trên hóa đơn'; end if;
    select id into line_id from tax_lines where document_id=d and book_id=p_book and vat_rate>0 and vat+delta>=0
      order by vat desc,sort_order desc,id limit 1;
    if line_id is null then raise exception 'Không thể đối chiếu làm tròn thuế cho các dòng hàng'; end if;
    update tax_lines set vat=vat+delta,total=subtotal+vat+delta where id=line_id and book_id=p_book;
  end if;
  update tax_documents set vat_total=tax,total=gross,paid_total=paid,source_type=p_header->>'source_type' where id=d and book_id=p_book;
  insert into tax_audit(book_id,action,entity_id,detail)
    values(p_book,'import_invoice_totals',d,p_totals||jsonb_build_object('vat_rounding_adjustment',delta));
  return d;
end $$;
revoke all on function public.tax_save_import_document(uuid,jsonb,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.tax_save_import_document(uuid,jsonb,jsonb,jsonb,uuid) to authenticated;
commit;
