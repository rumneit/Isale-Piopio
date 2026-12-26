-- Isolated tax-accounting books. No references/triggers to POS business tables.
begin;
create table public.tax_books (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
  name text not null check(length(trim(name))>0), is_demo boolean not null default false,
  company jsonb not null default '{}', include_vat_in_cost boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.tax_members (
  book_id uuid not null references public.tax_books(id), user_id uuid not null references auth.users(id),
  role text not null check(role in ('accountant','viewer')), primary key(book_id,user_id)
);
create table public.tax_catalog (
  id uuid primary key default gen_random_uuid(), book_id uuid not null references public.tax_books(id),
  kind text not null check(kind in ('product','supplier','customer','warehouse')),
  code text not null check(length(trim(code))>0), name text not null check(length(trim(name))>0),
  data jsonb not null default '{}', unique(book_id,kind,code), unique(id,book_id)
);
create table public.tax_mappings (
  id uuid primary key default gen_random_uuid(), book_id uuid not null references public.tax_books(id),
  supplier_id uuid not null, product_id uuid not null, source_name text not null, normalized_name text not null,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
  foreign key(supplier_id,book_id) references public.tax_catalog(id,book_id),
  foreign key(product_id,book_id) references public.tax_catalog(id,book_id), unique(book_id,supplier_id,normalized_name)
);
create table public.tax_documents (
  id uuid primary key default gen_random_uuid(), book_id uuid not null references public.tax_books(id),
  kind text not null check(kind in ('purchase','sale')), code text not null, partner_id uuid not null,
  warehouse_id uuid not null, document_date date not null, invoice_no text, note text,
  status text not null default 'draft' check(status in ('draft','posted')),
  subtotal numeric(18,2) not null default 0, vat_total numeric(18,2) not null default 0,
  total numeric(18,2) not null default 0, cost_total numeric(18,2) not null default 0,
  paid_total numeric(18,2) not null default 0 check(paid_total>=0),
  invoice_status text not null default 'not_issued', posting_notes text not null default '',
  source_type text not null default 'manual', created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(), posted_at timestamptz,
  unique(book_id,kind,code), unique(id,book_id),
  foreign key(partner_id,book_id) references public.tax_catalog(id,book_id),
  foreign key(warehouse_id,book_id) references public.tax_catalog(id,book_id)
);
create unique index tax_purchase_invoice_unique on public.tax_documents(book_id,partner_id,invoice_no)
  where kind='purchase' and nullif(trim(invoice_no),'') is not null;
create table public.tax_lines (
  id uuid primary key default gen_random_uuid(), book_id uuid not null, document_id uuid not null,
  product_id uuid, internal_name text not null default '', source_name text not null default '', unit text not null,
  quantity numeric(18,3) not null check(quantity>0), conversion numeric(18,3) not null check(conversion>0),
  base_quantity numeric(18,3) not null check(base_quantity>0), unit_price numeric(18,2) not null check(unit_price>=0),
  discount numeric(18,2) not null default 0 check(discount>=0), vat_rate numeric(7,4) not null check(vat_rate between 0 and 1),
  subtotal numeric(18,2) not null, vat numeric(18,2) not null, total numeric(18,2) not null,
  manual_lots jsonb not null default '[]', sort_order int not null, unique(id,book_id),
  foreign key(document_id,book_id) references public.tax_documents(id,book_id) on delete cascade,
  foreign key(product_id,book_id) references public.tax_catalog(id,book_id)
);
create table public.tax_lots (
  id uuid primary key default gen_random_uuid(), book_id uuid not null, line_id uuid not null unique,
  product_id uuid not null, warehouse_id uuid not null, supplier_id uuid not null,
  received_date date not null, posted_sequence bigint generated always as identity,
  initial_quantity numeric(18,3) not null, remaining_quantity numeric(18,3) not null,
  unit_cost numeric(24,8) not null check(unit_cost>=0), unique(id,book_id),
  check(remaining_quantity between 0 and initial_quantity),
  foreign key(line_id,book_id) references public.tax_lines(id,book_id),
  foreign key(product_id,book_id) references public.tax_catalog(id,book_id),
  foreign key(warehouse_id,book_id) references public.tax_catalog(id,book_id),
  foreign key(supplier_id,book_id) references public.tax_catalog(id,book_id)
);
create index tax_fifo_idx on public.tax_lots(book_id,product_id,warehouse_id,received_date,posted_sequence);
create table public.tax_allocations (
  id uuid primary key default gen_random_uuid(), book_id uuid not null, line_id uuid not null, lot_id uuid not null,
  quantity numeric(18,3) not null check(quantity>0), unit_cost numeric(24,8) not null,
  method text not null check(method in ('FIFO','MANUAL')),
  foreign key(line_id,book_id) references public.tax_lines(id,book_id),
  foreign key(lot_id,book_id) references public.tax_lots(id,book_id), unique(line_id,lot_id)
);
create table public.tax_audit (
  id bigint generated always as identity primary key, book_id uuid not null references public.tax_books(id),
  actor_id uuid not null default auth.uid(), action text not null, entity_id uuid,
  detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.tax_payments (
  id uuid primary key default gen_random_uuid(), book_id uuid not null, document_id uuid not null,
  amount numeric(18,2) not null check(amount>0), payment_date date not null, nonce uuid not null,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now(),
  foreign key(document_id,book_id) references public.tax_documents(id,book_id), unique(book_id,nonce)
);
create function public.tax_can(p_book uuid, p_write boolean default false) returns boolean
language sql stable security definer set search_path=public as $$
  select auth.uid() is not null and exists(select 1 from tax_books b where b.id=p_book and
    (b.owner_id=auth.uid() or exists(select 1 from tax_members m where m.book_id=b.id and m.user_id=auth.uid()
      and (not p_write or m.role='accountant'))))
$$;
do $$ declare t text; begin
  foreach t in array array['tax_books','tax_members','tax_catalog','tax_mappings','tax_documents','tax_lines','tax_lots','tax_allocations','tax_audit','tax_payments'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy tax_read on public.%I for select to authenticated using(public.tax_can(%I,false))',t,case when t='tax_books' then 'id' else 'book_id' end);
  end loop;
end $$;
create function public.tax_create_book(p_name text,p_demo boolean default false) returns uuid
language plpgsql security definer set search_path=public as $$
declare b uuid;
begin
  if auth.uid() is null then raise exception 'Vui lòng đăng nhập'; end if;
  insert into tax_books(owner_id,name,is_demo) values(auth.uid(),p_name,p_demo) returning id into b;
  insert into tax_audit(book_id,action,entity_id) values(b,'create_book',b); return b;
end $$;
create function public.tax_save_catalog(p_book uuid,p_kind text,p_code text,p_name text,p_data jsonb default '{}',p_id uuid default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare v_id uuid;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền sửa sổ này'; end if;
  if p_kind='product' and (jsonb_typeof(coalesce(p_data->'conversions','{}'))<>'object') then raise exception 'Quy đổi phải là bảng đơn vị và số lượng'; end if;
  if p_kind='product' and exists(select 1 from jsonb_each_text(coalesce(p_data->'conversions','{}')) x where x.value !~ '^\d+(\.\d+)?$' or case when x.value ~ '^\d+(\.\d+)?$' then x.value::numeric<=0 else true end) then raise exception 'Quy đổi phải là số dương hữu hạn'; end if;
  if p_id is null then
    insert into tax_catalog(book_id,kind,code,name,data) values(p_book,p_kind,trim(p_code),trim(p_name),p_data) returning id into v_id;
  else
    update tax_catalog set code=trim(p_code),name=trim(p_name),data=p_data where id=p_id and book_id=p_book and kind=p_kind returning id into v_id;
    if v_id is null then raise exception 'Không tìm thấy danh mục'; end if;
  end if;
  insert into tax_audit(book_id,action,entity_id) values(p_book,'save_catalog',v_id); return v_id;
end $$;
create function public.tax_save_mapping(p_book uuid,p_supplier uuid,p_source text,p_product uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền sửa'; end if;
  if not exists(select 1 from tax_catalog where id=p_supplier and book_id=p_book and kind='supplier')
    or not exists(select 1 from tax_catalog where id=p_product and book_id=p_book and kind='product') or length(trim(p_source))=0 then
    raise exception 'Nhà cung cấp, tên nguồn hoặc mã hàng không hợp lệ'; end if;
  insert into tax_mappings(book_id,supplier_id,source_name,normalized_name,product_id)
  values(p_book,p_supplier,trim(p_source),lower(regexp_replace(trim(p_source),'\s+',' ','g')),p_product)
  on conflict(book_id,supplier_id,normalized_name) do update set product_id=excluded.product_id,source_name=excluded.source_name;
  insert into tax_audit(book_id,action,entity_id,detail) values(p_book,'map_name',p_product,jsonb_build_object('source',p_source));
end $$;
create function public.tax_save_document(p_book uuid,p_header jsonb,p_lines jsonb,p_id uuid default null) returns uuid
language plpgsql security definer set search_path=public as $$
declare d uuid; x jsonb; p tax_catalog; q numeric; conv numeric; price numeric; dis numeric; rate numeric; net numeric; vat numeric; i int:=0;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền sửa'; end if;
  -- Serialize writes/postings within a book; atomic and safe for multiple users.
  perform 1 from tax_books where id=p_book for update;
  if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Cần ít nhất một dòng hàng'; end if;
  if not exists(select 1 from tax_catalog where book_id=p_book and id=(p_header->>'partner_id')::uuid and kind=case when p_header->>'kind'='purchase' then 'supplier' else 'customer' end)
    or not exists(select 1 from tax_catalog where book_id=p_book and id=(p_header->>'warehouse_id')::uuid and kind='warehouse') then raise exception 'Đối tác hoặc kho không thuộc sổ'; end if;
  if p_id is not null then
    select id into d from tax_documents where id=p_id and book_id=p_book and status='draft' and kind=p_header->>'kind' for update;
    if d is null then raise exception 'Chỉ sửa được chứng từ nháp'; end if;
    if exists(select 1 from tax_payments where document_id=d) then raise exception 'Chứng từ có thu/chi đã ghi nhận; không sửa nháp trước khi đối soát'; end if;
    delete from tax_lines where document_id=d;
    update tax_documents set code=p_header->>'code',partner_id=(p_header->>'partner_id')::uuid,warehouse_id=(p_header->>'warehouse_id')::uuid,
      document_date=(p_header->>'document_date')::date,invoice_no=nullif(trim(p_header->>'invoice_no'),''),note=p_header->>'note',
      paid_total=coalesce((p_header->>'paid_total')::numeric,0),posting_notes=coalesce(p_header->>'posting_notes','') where id=d;
  else
    insert into tax_documents(book_id,kind,code,partner_id,warehouse_id,document_date,invoice_no,note,paid_total,source_type,posting_notes)
    values(p_book,p_header->>'kind',p_header->>'code',(p_header->>'partner_id')::uuid,(p_header->>'warehouse_id')::uuid,(p_header->>'document_date')::date,
      nullif(trim(p_header->>'invoice_no'),''),p_header->>'note',coalesce((p_header->>'paid_total')::numeric,0),coalesce(p_header->>'source_type','manual'),coalesce(p_header->>'posting_notes','')) returning id into d;
  end if;
  for x in select value from jsonb_array_elements(p_lines) loop
    p:=null;
    select * into p from tax_catalog where id=nullif(x->>'product_id','')::uuid and book_id=p_book and kind='product';
    if p.id is null and p_header->>'kind'='sale' then raise exception 'Chọn mã nội bộ cho dòng bán'; end if;
    if coalesce(x->>'quantity','') !~ '^\d+(\.\d+)?$' or coalesce(x->>'unit_price','') !~ '^\d+(\.\d+)?$'
      or coalesce(x->>'vat_rate','') !~ '^\d+(\.\d+)?$' or coalesce(x->>'discount','0') !~ '^\d+(\.\d+)?$' then raise exception 'Nhập số thập phân hợp lệ, không dùng dấu tách hàng nghìn'; end if;
    q:=round((x->>'quantity')::numeric,3); price:=round((x->>'unit_price')::numeric,2); dis:=round(coalesce((x->>'discount')::numeric,0),2); rate:=round((x->>'vat_rate')::numeric,4);
    conv:=case when x->>'unit'=coalesce(p.data->>'base_unit','cái') then 1 else (p.data->'conversions'->>(x->>'unit'))::numeric end;
    if p.id is null then conv:=1; end if;
    if conv is null or conv<=0 then raise exception 'Chưa có quy đổi đơn vị cho %',p.name; end if;
    net:=round(q*price-dis,2); vat:=round(net*rate,2);
    if q is null or price is null or rate is null or net<0 then raise exception 'Dòng hàng thiếu/sai số lượng, đơn giá, thuế'; end if;
    insert into tax_lines(book_id,document_id,product_id,internal_name,source_name,unit,quantity,conversion,base_quantity,unit_price,discount,vat_rate,subtotal,vat,total,manual_lots,sort_order)
      values(p_book,d,p.id,coalesce(p.name,''),coalesce(x->>'source_name',''),x->>'unit',q,conv,round(q*conv,3),price,dis,rate,net,vat,net+vat,coalesce(x->'manual_lots','[]'),i);
    i:=i+1;
  end loop;
  update tax_documents set subtotal=(select sum(tl.subtotal) from tax_lines tl where tl.document_id=d),vat_total=(select sum(tl.vat) from tax_lines tl where tl.document_id=d),total=(select sum(tl.total) from tax_lines tl where tl.document_id=d) where id=d;
  if exists(select 1 from tax_documents where id=d and paid_total>total) then raise exception 'Đã thanh toán vượt tổng chứng từ'; end if;
  if nullif(p_header->>'source_total','') is not null and exists(select 1 from tax_documents where id=d and total<>(p_header->>'source_total')::numeric) then raise exception 'Tổng các dòng không khớp tổng hóa đơn gốc. Hãy đối chiếu/sửa trước khi cất.'; end if;
  insert into tax_audit(book_id,action,entity_id) values(p_book,'save_draft',d); return d;
end $$;
create function public.tax_post_document(p_book uuid,p_id uuid,p_post boolean default true) returns void
language plpgsql security definer set search_path=public as $$
declare d tax_documents; l tax_lines; lot tax_lots; need numeric; take_qty numeric; a record; x jsonb; tax_in_cost boolean;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền ghi sổ'; end if;
  perform 1 from tax_books where id=p_book for update;
  select * into d from tax_documents where id=p_id and book_id=p_book for update;
  if d.id is null then raise exception 'Không tìm thấy chứng từ'; end if;
  if (p_post and d.status='posted') or (not p_post and d.status='draft') then return; end if;
  if not p_post then
    if exists(select 1 from tax_payments where document_id=d.id) then raise exception 'Chứng từ đã có phiếu thu/chi; cần đối soát trước khi bỏ ghi'; end if;
    if d.kind='purchase' then
      if exists(select 1 from tax_lots t join tax_lines ln on ln.id=t.line_id where ln.document_id=d.id and (t.remaining_quantity<>t.initial_quantity or exists(select 1 from tax_allocations al where al.lot_id=t.id))) then raise exception 'Lô đã xuất dùng; hãy bỏ ghi chứng từ bán liên quan trước'; end if;
      delete from tax_lots where line_id in(select id from tax_lines where document_id=d.id);
    else
      for a in select al.* from tax_allocations al join tax_lines ln on ln.id=al.line_id where ln.document_id=d.id loop
        update tax_lots set remaining_quantity=remaining_quantity+a.quantity where id=a.lot_id;
      end loop;
      delete from tax_allocations where line_id in(select id from tax_lines where document_id=d.id);
    end if;
    update tax_documents set status='draft',posted_at=null,cost_total=0,invoice_status=case when invoice_status='issued' then 'needs_review' else invoice_status end where id=d.id;
  else
    select include_vat_in_cost into tax_in_cost from tax_books where id=p_book;
    for l in select * from tax_lines where document_id=d.id order by sort_order,id loop
      if l.product_id is null then raise exception 'Tên hàng chưa gán mã nội bộ: %',l.source_name; end if;
      if d.kind='purchase' then
        if not exists(select 1 from tax_mappings where book_id=p_book and supplier_id=d.partner_id and product_id=l.product_id and normalized_name=lower(regexp_replace(trim(l.source_name),'\s+',' ','g'))) then raise exception 'Tên mua chưa được gán/xác nhận: %',l.source_name; end if;
        insert into tax_lots(book_id,line_id,product_id,warehouse_id,supplier_id,received_date,initial_quantity,remaining_quantity,unit_cost)
          values(p_book,l.id,l.product_id,d.warehouse_id,d.partner_id,d.document_date,l.base_quantity,l.base_quantity,(l.subtotal+case when tax_in_cost then l.vat else 0 end)/l.base_quantity);
      else
        need:=l.base_quantity;
        if jsonb_array_length(l.manual_lots)>0 then
          for x in select value from jsonb_array_elements(l.manual_lots) loop
            select * into lot from tax_lots where id=(x->>'lot_id')::uuid and book_id=p_book and product_id=l.product_id and warehouse_id=d.warehouse_id and received_date<=d.document_date for update;
            take_qty:=(x->>'quantity')::numeric;
            if lot.id is null or take_qty is null or take_qty<=0 or take_qty>lot.remaining_quantity then raise exception 'Phân bổ lô không hợp lệ/vượt tồn'; end if;
            insert into tax_allocations(book_id,line_id,lot_id,quantity,unit_cost,method) values(p_book,l.id,lot.id,take_qty,lot.unit_cost,'MANUAL');
            update tax_lots set remaining_quantity=remaining_quantity-take_qty where id=lot.id; need:=need-take_qty;
          end loop;
        else
          for lot in select * from tax_lots where book_id=p_book and product_id=l.product_id and warehouse_id=d.warehouse_id and remaining_quantity>0 and received_date<=d.document_date order by received_date,posted_sequence for update loop
            exit when need<=0; take_qty:=least(need,lot.remaining_quantity);
            insert into tax_allocations(book_id,line_id,lot_id,quantity,unit_cost,method) values(p_book,l.id,lot.id,take_qty,lot.unit_cost,'FIFO');
            update tax_lots set remaining_quantity=remaining_quantity-take_qty where id=lot.id; need:=need-take_qty;
          end loop;
        end if;
        if need<>0 then raise exception 'Không đủ tồn hoặc phân bổ chưa đủ cho % (thiếu % đơn vị gốc)',l.internal_name,need; end if;
      end if;
    end loop;
    update tax_documents set status='posted',posted_at=now(),cost_total=coalesce((select sum(al.quantity*al.unit_cost) from tax_allocations al join tax_lines ln on ln.id=al.line_id where ln.document_id=d.id),0) where id=d.id;
  end if;
  insert into tax_audit(book_id,action,entity_id) values(p_book,case when p_post then 'post' else 'unpost' end,d.id);
end $$;
create function public.tax_issue_invoice(p_book uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare result jsonb;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền xuất hóa đơn'; end if;
  select jsonb_build_object('code',d.code,'date',d.document_date,'customer',c.name,'customer_data',c.data,'company',b.company,
    'subtotal',d.subtotal,'vat',d.vat_total,'total',d.total,'note',d.note,'lines',(select jsonb_agg(jsonb_build_object('code',p.code,'name',l.internal_name,'unit',l.unit,'quantity',l.quantity,'price',l.unit_price,'discount',l.discount,'vat',l.vat,'total',l.total) order by l.sort_order) from tax_lines l join tax_catalog p on p.id=l.product_id where l.document_id=d.id)) into result
    from tax_documents d join tax_catalog c on c.id=d.partner_id join tax_books b on b.id=d.book_id where d.id=p_id and d.book_id=p_book and d.kind='sale' and d.status='posted';
  if result is null then raise exception 'Chỉ xuất bản in từ chứng từ bán đã ghi sổ'; end if;
  update tax_documents set invoice_status='issued' where id=p_id;
  insert into tax_audit(book_id,action,entity_id) values(p_book,'issue_print_invoice',p_id); return result;
end $$;
create function public.tax_configure_book(p_book uuid,p_company jsonb,p_include_vat boolean) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform 1 from tax_books where id=p_book and owner_id=auth.uid() for update;
  if not found then raise exception 'Chỉ chủ sổ được cấu hình'; end if;
  if exists(select 1 from tax_books where id=p_book and include_vat_in_cost<>p_include_vat)
    and exists(select 1 from tax_documents where book_id=p_book and status='posted') then raise exception 'Không đổi cách tính giá vốn khi còn chứng từ đã ghi sổ'; end if;
  update tax_books set company=p_company,include_vat_in_cost=p_include_vat where id=p_book;
  insert into tax_audit(book_id,action,entity_id) values(p_book,'configure_book',p_book);
end $$;
create function public.tax_record_payment(p_book uuid,p_id uuid,p_amount numeric,p_date date,p_nonce uuid) returns void
language plpgsql security definer set search_path=public as $$
declare d tax_documents;
begin
  if not tax_can(p_book,true) then raise exception 'Không có quyền ghi thu/chi'; end if;
  perform 1 from tax_books where id=p_book for update;
  if exists(select 1 from tax_payments where book_id=p_book and nonce=p_nonce) then return; end if;
  select * into d from tax_documents where id=p_id and book_id=p_book and status='posted' for update;
  if d.id is null or p_amount is null or p_amount<=0 or p_amount::text in ('NaN','Infinity','-Infinity') or round(p_amount,2)+d.paid_total>d.total then raise exception 'Số tiền phải dương, không vượt dư nợ chứng từ đã ghi sổ'; end if;
  insert into tax_payments(book_id,document_id,amount,payment_date,nonce) values(p_book,p_id,round(p_amount,2),p_date,p_nonce);
  update tax_documents set paid_total=paid_total+round(p_amount,2) where id=p_id;
  insert into tax_audit(book_id,action,entity_id,detail) values(p_book,'record_payment',p_id,jsonb_build_object('amount',round(p_amount,2)));
end $$;
create function public.tax_set_member(p_book uuid,p_email text,p_role text) returns void
language plpgsql security definer set search_path=public as $$
declare u uuid;
begin
  if not exists(select 1 from tax_books where id=p_book and owner_id=auth.uid()) then raise exception 'Chỉ chủ sổ được phân quyền'; end if;
  select id into u from auth.users where lower(email)=lower(trim(p_email));
  if u is null then raise exception 'Người dùng chưa có tài khoản đăng nhập'; end if;
  if exists(select 1 from tax_books where id=p_book and owner_id=u) then raise exception 'Không thay đổi quyền chủ sổ'; end if;
  if p_role='remove' then delete from tax_members where book_id=p_book and user_id=u;
  else insert into tax_members(book_id,user_id,role) values(p_book,u,p_role) on conflict(book_id,user_id) do update set role=excluded.role; end if;
  insert into tax_audit(book_id,action,entity_id,detail) values(p_book,'set_member',u,jsonb_build_object('role',p_role));
end $$;
create function public.tax_clear_demo(p_book uuid) returns void
language plpgsql security definer set search_path=public as $$
begin
  perform 1 from tax_books where id=p_book and owner_id=auth.uid() and is_demo for update;
  if not found then raise exception 'Chỉ chủ sổ được dọn sổ MẪU'; end if;
  delete from tax_payments where book_id=p_book;
  delete from tax_allocations where book_id=p_book;
  delete from tax_lots where book_id=p_book;
  delete from tax_lines where book_id=p_book;
  delete from tax_documents where book_id=p_book;
  delete from tax_mappings where book_id=p_book;
  delete from tax_catalog where book_id=p_book;
  insert into tax_audit(book_id,action,entity_id) values(p_book,'clear_demo',p_book);
end $$;
-- All write RPCs are explicit, closed to anonymous callers; tables are read-only via RLS.
do $$ declare r record; begin
  for r in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'tax\_%' escape '\' loop
    execute format('revoke all on function %s from public, anon',r.signature);
    execute format('grant execute on function %s to authenticated',r.signature);
  end loop;
end $$;
commit;
