-- Optional scheduling add-on for the deployed 0103 TEST queue.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';

create schema app_test_payment_return;
revoke all on schema app_test_payment_return from public;

-- The claim is inserted only for a locked job. Keep the financial schema fingerprint intact.
create table app_test_payment_return.followups (
 intent_id uuid primary key
);
revoke all on table app_test_payment_return.followups from public;

create function app_test_payment_return.prioritize(owner uuid, payment uuid) returns void
 language plpgsql security definer set search_path=pg_catalog as $$
declare hint_time timestamptz;
begin
 perform app.prioritize_test_placement_return($1,$2);
 hint_time:=clock_timestamp();
 -- A browser can request just one more wake-up while the provider catches up.
 with candidate as materialized (
  select q.intent_id
  from app.payment_reconciliation_jobs q
  join app.payment_checkout_intents i on i.id=q.intent_id
  join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id
  join app.registered_test_payment_policy p on p.shop_id=i.merchant_shop_id
  where i.id=$2 and i.owner_id=$1 and i.is_test and
   ((i.target_type in ('listing','vacancy','workRequest') and i.request_body::jsonb#>>'{metadata,publicationMode}'='account-test-v1')
     or (i.target_type='specialist' and i.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1'
      and exists(select from app.specialist_checkout_terms t where t.intent_id=i.id)))
   and o.status in ('created','pending','succeeded')
   and not exists(select from app.payment_fulfillments f where f.intent_id=i.id)
   and q.state='queued' and q.last_code in ('provider_pending','capture_required')
   and q.attempts<12 and q.next_attempt_at>hint_time
   and q.placement_return_at between hint_time-interval '2 minutes' and hint_time-interval '15 seconds'
   and not exists(select from app_test_payment_return.followups f where f.intent_id=i.id)
  for update of q skip locked
 ), claimed as (
  insert into app_test_payment_return.followups(intent_id)
  select intent_id from candidate on conflict do nothing returning intent_id
 )
 update app.payment_reconciliation_jobs q set next_attempt_at=hint_time
 from claimed where q.intent_id=claimed.intent_id;
end
$$;
revoke all on function app_test_payment_return.prioritize(uuid,uuid) from public;
grant usage on schema app_test_payment_return to blizhniy_runtime;
grant execute on function app_test_payment_return.prioritize(uuid,uuid) to blizhniy_runtime;
commit;
