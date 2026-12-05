begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

alter table app.payment_reconciliation_jobs add column placement_return_at timestamptz;

-- A return is a scheduling hint. Only the worker assigns financial state after provider GET.
create function app.prioritize_test_placement_return(owner uuid, payment uuid) returns void
 language sql security definer set search_path=pg_catalog as $$
 update app.payment_reconciliation_jobs q
 set placement_return_at=clock_timestamp(),next_attempt_at=clock_timestamp()
 from app.payment_checkout_intents i
 join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id
 join app.registered_test_payment_policy p on p.shop_id=i.merchant_shop_id
 where i.id=$2 and i.owner_id=$1 and q.intent_id=i.id and i.is_test and
   ((i.target_type in ('listing','vacancy','workRequest') and i.request_body::jsonb#>>'{metadata,publicationMode}'='account-test-v1')
     or (i.target_type='specialist' and i.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1'
      and exists(select 1 from app.specialist_checkout_terms t where t.intent_id=i.id)))
   and o.status in ('created','pending','succeeded')
   and not exists(select 1 from app.payment_fulfillments f where f.intent_id=i.id)
   and q.state='queued' and q.last_code in ('provider_pending','capture_required')
   and q.attempts<12 and q.next_attempt_at>clock_timestamp() and q.placement_return_at is null
 $$;
revoke all on function app.prioritize_test_placement_return(uuid,uuid) from public;
grant execute on function app.prioritize_test_placement_return(uuid,uuid) to blizhniy_runtime;

commit;
