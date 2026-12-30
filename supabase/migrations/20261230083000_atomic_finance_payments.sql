-- Only identifiers are retained for deleted operations: a late add retry must
-- not recreate a payment intentionally removed after the original response.
-- Operational metadata, not a business table in the logical backup registry.
create table private.finance_deleted_payment_operations (
  kind text not null check (kind in ('act','waybill')),
  payment_id uuid not null,
  primary key (kind,payment_id)
);
alter table private.finance_deleted_payment_operations enable row level security;
revoke all on private.finance_deleted_payment_operations from public, anon, authenticated;
grant select, insert on private.finance_deleted_payment_operations to service_role;

-- UPDATE already holds the document row lock. The VOLATILE trigger's SUM sees
-- committed payments even if the outer UPDATE had to wait behind another writer.
create function private.finance_document_payment_status()
returns trigger language plpgsql volatile security invoker set search_path = '' as $$
declare
  paid numeric;
  fallback text;
begin
  if tg_table_name = 'finance_acts' then
    select coalesce(sum(p.amount),0) into paid from public.finance_act_payments p where p.act_id=new.id;
    fallback := 'signed';
  else
    if new.status='closed' then return new; end if;
    select coalesce(sum(p.amount),0) into paid from public.finance_waybill_payments p where p.waybill_id=new.id;
    fallback := 'sent';
  end if;
  new.status := case
    when new.amount>0 and paid>=new.amount then 'paid'
    when paid>0 then 'partially_paid'
    -- Metadata-only saves (including an unchanged amount in the payload)
    -- must not erase a manually maintained legacy payment status.
    when new.amount is distinct from old.amount and new.status in ('paid','partially_paid') then fallback
    else new.status end;
  return new;
end;
$$;
revoke all on function private.finance_document_payment_status() from public, anon, authenticated;
grant execute on function private.finance_document_payment_status() to service_role;

create trigger finance_acts_recalculate_status before update of amount,status on public.finance_acts
for each row execute function private.finance_document_payment_status();
create trigger finance_waybills_recalculate_status before update of amount,status on public.finance_waybills
for each row execute function private.finance_document_payment_status();

-- Reconcile demonstrably stale historical statuses. An absent ledger does not
-- prove a manually recorded historical status was wrong; leave those untouched.
-- Never infer duplicate payments from a matching date or amount.
with totals as (
  select act_id as id,sum(amount) as paid from public.finance_act_payments group by act_id
)
update public.finance_acts d set status=d.status,updated_at=now()
from totals t where t.id=d.id and d.status is distinct from
  (case when d.amount>0 and t.paid>=d.amount then 'paid' else 'partially_paid' end);

with totals as (
  select waybill_id as id,sum(amount) as paid from public.finance_waybill_payments group by waybill_id
)
update public.finance_waybills d set status=d.status,updated_at=now()
from totals t where t.id=d.id and d.status<>'closed' and d.status is distinct from
  (case when d.amount>0 and t.paid>=d.amount then 'paid' else 'partially_paid' end);

-- The optional operation UUID is also the new payment PK. If omitted the DB
-- generates one, preserving old clients' independent-add semantics. Serialize
-- identical operation IDs first and all operations on a given parent second.
create function public.finance_add_payment(
  p_kind text, p_document_id uuid, p_date date, p_amount numeric, p_comment text,
  p_actor_id uuid, p_operation_id uuid default null
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  key uuid := coalesce(p_operation_id,gen_random_uuid());
  item jsonb;
  doc_status text;
begin
  if p_kind is null or p_kind not in ('act','waybill') then raise exception 'invalid_payment_kind'; end if;
  if p_date is null or p_actor_id is null or p_amount is null or p_amount<=0
     or p_amount>999999999999.99 or p_amount<>round(p_amount,2) then raise exception 'invalid_payment'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_kind||':'||key::text,0));
  if exists(select 1 from private.finance_deleted_payment_operations where kind=p_kind and payment_id=key) then
    raise exception 'operation_deleted';
  end if;
  if p_kind='act' then
    select d.status into doc_status from public.finance_acts d where d.id=p_document_id for update;
    if not found then raise exception 'document_not_found'; end if;
    select to_jsonb(p) into item from public.finance_act_payments p where p.id=key;
  else
    select d.status into doc_status from public.finance_waybills d where d.id=p_document_id for update;
    if not found then raise exception 'document_not_found'; end if;
    select to_jsonb(p) into item from public.finance_waybill_payments p where p.id=key;
  end if;
  if item is not null then
    if (item->>(p_kind||'_id'))::uuid is distinct from p_document_id
       or (item->>'created_by')::uuid is distinct from p_actor_id
       or (item->>'payment_date')::date is distinct from p_date
       or (item->>'amount')::numeric is distinct from p_amount
       or item->>'comment' is distinct from p_comment then raise exception 'operation_conflict'; end if;
  elsif p_kind='act' then
    insert into public.finance_act_payments as p(id,act_id,payment_date,amount,comment,created_by)
      values(key,p_document_id,p_date,p_amount,p_comment,p_actor_id) returning to_jsonb(p) into item;
    update public.finance_acts set status=status, updated_at=now() where id=p_document_id returning status into doc_status;
  else
    insert into public.finance_waybill_payments as p(id,waybill_id,payment_date,amount,comment,created_by)
      values(key,p_document_id,p_date,p_amount,p_comment,p_actor_id) returning to_jsonb(p) into item;
    update public.finance_waybills set status=status, updated_at=now() where id=p_document_id returning status into doc_status;
  end if;
  return jsonb_build_object('item',item,'status',doc_status);
end;
$$;

create function public.finance_delete_payment(p_kind text,p_payment_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  doc uuid;
  doc_status text;
begin
  if p_kind is null or p_kind not in ('act','waybill') then raise exception 'invalid_payment_kind'; end if;
  if p_payment_id is null then raise exception 'invalid_id'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_kind||':'||p_payment_id::text,0));
  if p_kind='act' then
    select p.act_id into doc from public.finance_act_payments p where p.id=p_payment_id;
    if found then
      perform 1 from public.finance_acts where id=doc for update;
      delete from public.finance_act_payments where id=p_payment_id;
      update public.finance_acts set status=case when status in ('paid','partially_paid') then 'signed' else status end,
        updated_at=now() where id=doc returning status into doc_status;
    end if;
  else
    select p.waybill_id into doc from public.finance_waybill_payments p where p.id=p_payment_id;
    if found then
      perform 1 from public.finance_waybills where id=doc for update;
      delete from public.finance_waybill_payments where id=p_payment_id;
      update public.finance_waybills set status=case when status in ('paid','partially_paid') then 'sent' else status end,
        updated_at=now() where id=doc returning status into doc_status;
    end if;
  end if;
  if doc is not null then
    insert into private.finance_deleted_payment_operations(kind,payment_id) values(p_kind,p_payment_id) on conflict do nothing;
  end if;
  return jsonb_build_object('status',doc_status);
end;
$$;

revoke all on function public.finance_add_payment(text,uuid,date,numeric,text,uuid,uuid),
  public.finance_delete_payment(text,uuid) from public, anon, authenticated;
grant execute on function public.finance_add_payment(text,uuid,date,numeric,text,uuid,uuid),
  public.finance_delete_payment(text,uuid) to service_role;
