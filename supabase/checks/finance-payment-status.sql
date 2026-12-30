-- Read-only operator report. Requires authorized SELECT on the finance tables.
-- A row is not an instruction to edit or delete a payment. Review supporting
-- documents for legacy/manual statuses and possible duplicates. No customers,
-- users, comments or individual transactions are included in the result.
with ledger as (
  select 'act' as kind, d.id, d.number, d.amount, d.status,
         count(p.id) as payment_count, coalesce(sum(p.amount),0) as paid
  from public.finance_acts d left join public.finance_act_payments p on p.act_id=d.id
  group by d.id
  union all
  select 'waybill', d.id, d.number, d.amount, d.status,
         count(p.id), coalesce(sum(p.amount),0)
  from public.finance_waybills d left join public.finance_waybill_payments p on p.waybill_id=d.id
  group by d.id
), checked as (
  select ledger.*,
    case when status='closed' then 'closed'
         when payment_count=0 then null
         when amount>0 and paid>=amount then 'paid'
         else 'partially_paid' end as expected_status
  from ledger
)
select kind,id,number,amount,paid,amount-paid as balance,payment_count,status,expected_status,
  case when payment_count=0 then 'manual_status_without_recorded_payments'
       when status is distinct from expected_status then 'status_disagrees_with_ledger'
       else 'payments_exceed_document_amount' end as reason
from checked
where (payment_count=0 and status in ('paid','partially_paid'))
   or (payment_count>0 and status is distinct from expected_status)
   or paid>amount
order by kind,number,id;
