-- Registered TEST only. A callback can advance a pending GET once, never change the result.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema payment_wake;
revoke all on schema payment_wake from public;
create table payment_wake.received(intent_id uuid primary key);
revoke all on payment_wake.received from public;

create function payment_wake.schedule(shop text, provider uuid) returns text
 language plpgsql strict security definer set search_path=pg_catalog,pg_temp as $$
declare payment uuid;
begin
 select i.id into payment
 from app.payment_provider_links l
 join app.payment_checkout_intents i on i.id=l.intent_id
 join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id
 join app.registered_test_payment_policy p on p.shop_id=i.merchant_shop_id
 where l.provider_payment_id=provider and i.is_test and i.merchant_shop_id=shop
 and ((i.target_type in ('listing','vacancy','workRequest') and i.request_body::jsonb#>>'{metadata,publicationMode}'='account-test-v1')
  or (i.target_type='specialist' and i.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1'
      and exists(select from app.specialist_checkout_terms t where t.intent_id=i.id))
  or (i.target_type='application' and i.tariff_id='job-response' and i.duration_days is null
      and exists(select from app_response.admissions a where a.intent_id=i.id and a.applicant_id=i.owner_id and a.shop_id=i.merchant_shop_id))
  or (i.target_type='ad_marquee' and i.tariff_id='ad-marquee' and i.duration_days is not null
      and exists(select from app.marquee_test_admissions a where a.intent_id=i.id)));
 if not found then return null; end if;
 if exists(select from app.payment_fulfillments where intent_id=payment)
  or not exists(select from app.payment_orders where id=payment and status in ('created','pending','succeeded')) then
  return 'already_present';
 end if;
 insert into app.payment_reconciliation_jobs(intent_id) values(payment) on conflict do nothing;
 if found then return 'queued'; end if;
 -- Never steal a lease, reset attempts, or reopen a terminal job.
 -- A hint during a GET advances the next retry only if the worker releases
 -- this lease without a final result. The current claim remains exclusive.
 perform 1 from app.payment_reconciliation_jobs where intent_id=payment and attempts<12
  and ((state='queued' and next_attempt_at>clock_timestamp()
        and last_code in ('provider_pending','capture_required','processing_unavailable'))
       or (state='processing' and lease_until>clock_timestamp())) for update;
 if found then
  insert into payment_wake.received(intent_id) values(payment) on conflict do nothing;
  if found then
   update app.payment_reconciliation_jobs set next_attempt_at=clock_timestamp() where intent_id=payment;
  end if;
 end if;
 return 'already_present';
end $$;
revoke all on function payment_wake.schedule(text,uuid) from public;
grant usage on schema payment_wake to blizhniy_runtime;
grant execute on function payment_wake.schedule(text,uuid) to blizhniy_runtime;
commit;
