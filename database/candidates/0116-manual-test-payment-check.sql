-- Opt-in registered TEST only. A customer's request gives no financial authority.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema payment_manual_check;
revoke all on schema payment_manual_check from public;
create table payment_manual_check.requests (
 -- Admission joins the immutable intent under the queue lock; no cross-schema FK
 -- or new trigger is added to the existing protected financial catalog.
 intent_id uuid primary key,
 requested_at timestamptz not null,
 request_count smallint not null check(request_count between 1 and 2),
 waiting boolean not null,
 claim_id uuid unique,
 check(not waiting or claim_id is null)
);
revoke all on payment_manual_check.requests from public;

create function payment_manual_check.request(owner uuid, payment uuid, shop text) returns boolean
 language plpgsql strict security definer set search_path=pg_catalog,pg_temp as $$
declare stamp timestamptz:=clock_timestamp();
begin
 -- Purchaser, registered TEST shop, correct type, exact known link, active job.
 perform 1 from app.payment_reconciliation_jobs q
 join app.payment_checkout_intents i on i.id=q.intent_id
 join app.payment_provider_links l on l.intent_id=i.id
 join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id and o.target_type=i.target_type
 join app.registered_test_payment_policy p on p.shop_id=i.merchant_shop_id
 where i.id=$2 and i.owner_id=$1 and i.merchant_shop_id=$3 and i.is_test
 and i.target_type in ('listing','vacancy','workRequest')
 and i.request_body::jsonb#>>'{metadata,publicationMode}'='account-test-v1'
 and o.status='pending' and not exists(select from app.payment_fulfillments where intent_id=i.id)
 and q.state='queued' and q.attempts between 1 and 11 and q.next_attempt_at>stamp+interval '5 seconds'
 and q.last_code in ('provider_pending','capture_required','processing_unavailable')
 for update of q skip locked;
 if not found then return false; end if;
 insert into payment_manual_check.requests as r(intent_id,requested_at,request_count,waiting)
 values($2,stamp,1,true)
 on conflict(intent_id) do update set requested_at=excluded.requested_at,request_count=r.request_count+1,waiting=true
 where r.claim_id is null and r.request_count<2 and r.requested_at<=stamp-interval '60 seconds';
 return found;
end $$;

create function payment_manual_check.claim(shop text, token uuid)
 returns table("intentId" uuid,"claimId" uuid,attempts smallint,"targetType" text)
 language plpgsql strict security definer set search_path=pg_catalog,pg_temp as $$
declare item record;
begin
 select q.intent_id,q.attempts,i.target_type into item
 from app.payment_reconciliation_jobs q join payment_manual_check.requests r using(intent_id)
 join app.payment_checkout_intents i on i.id=q.intent_id
 join app.payment_orders o on o.id=i.id
 join app.registered_test_payment_policy p on p.shop_id=i.merchant_shop_id
 where i.is_test and i.merchant_shop_id=$1 and o.status='pending'
 and q.state='queued' and q.attempts between 1 and 11 and q.next_attempt_at>clock_timestamp()+interval '5 seconds'
 and q.last_code in ('provider_pending','capture_required','processing_unavailable')
 and r.waiting and r.claim_id is null and r.requested_at>clock_timestamp()-interval '30 seconds'
 order by r.requested_at,q.intent_id limit 1 for update of q skip locked;
 if not found then return; end if;
 update payment_manual_check.requests r set claim_id=$2,waiting=false where r.intent_id=item.intent_id;
 update app.payment_reconciliation_jobs q set state='processing',claim_id=$2,lease_until=clock_timestamp()+interval '120 seconds'
 where q.intent_id=item.intent_id;
 return query select item.intent_id,$2,item.attempts,item.target_type;
end $$;

create function payment_manual_check.reap(shop text) returns boolean
 language sql strict security definer set search_path=pg_catalog,pg_temp as $$
 with expired as materialized (
  select q.intent_id from app.payment_reconciliation_jobs q join payment_manual_check.requests r using(intent_id)
  join app.payment_checkout_intents i on i.id=q.intent_id
  where i.is_test and i.merchant_shop_id=$1 and r.claim_id is not null and q.claim_id=r.claim_id
  and q.state='processing' and q.lease_until<=transaction_timestamp()
  order by q.lease_until,q.intent_id limit 5 for update of q skip locked
 ), restored as (
  update app.payment_reconciliation_jobs q set state='queued',claim_id=null,lease_until=null
  from expired e where q.intent_id=e.intent_id returning q.intent_id
 ), cleared as (
  update payment_manual_check.requests r set claim_id=null from restored q where r.intent_id=q.intent_id returning r.intent_id
 )
 select count(*)>=5 from cleared
$$;

create function payment_manual_check.finish(shop text,payment uuid,token uuid,outcome text,code text) returns boolean
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if outcome is null or outcome not in ('completed','retry','blocked','waiting_phone')
 or (outcome='completed' and code is not null)
 or (outcome='retry' and (code is null or code not in ('provider_pending','capture_required','processing_unavailable')))
 or (outcome='blocked' and code is distinct from 'publication_blocked')
 or (outcome='waiting_phone' and code is distinct from 'phone_required') then return false; end if;
 update app.payment_reconciliation_jobs q set
 state=case when $4='retry' then 'queued' else $4 end,
 last_code=case when $4='retry' then q.last_code else $5 end,claim_id=null,lease_until=null
 from payment_manual_check.requests r,app.payment_checkout_intents i
 where i.is_test and i.merchant_shop_id=$1 and i.id=q.intent_id and r.intent_id=q.intent_id
 and q.intent_id=$2 and r.claim_id=$3 and q.claim_id=$3 and q.state='processing' and q.lease_until>clock_timestamp();
 if not found then return false; end if;
 update payment_manual_check.requests set claim_id=null where intent_id=$2 and claim_id=$3;
 return true;
end $$;

revoke all on function payment_manual_check.request(uuid,uuid,text) from public;
revoke all on function payment_manual_check.claim(text,uuid) from public;
revoke all on function payment_manual_check.reap(text) from public;
revoke all on function payment_manual_check.finish(text,uuid,uuid,text,text) from public;
grant usage on schema payment_manual_check to blizhniy_runtime,blizhniy_payment_reconciler;
grant execute on function payment_manual_check.request(uuid,uuid,text) to blizhniy_runtime;
grant execute on function payment_manual_check.claim(text,uuid),payment_manual_check.reap(text),
 payment_manual_check.finish(text,uuid,uuid,text,text) to blizhniy_payment_reconciler;
commit;
