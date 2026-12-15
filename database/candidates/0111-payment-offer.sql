-- Optional. Install before enabling BLIZHNIY_PAYMENT_OFFER=required.
-- First dispatch only. The existing immutable anchor supplies authorized_at.
-- No reconstruction of earlier agreements and no change to payment state.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema app_payment_terms;
revoke all on schema app_payment_terms from public;

create table app_payment_terms.dispatch_offers (
  intent_id uuid primary key,
  offer_sha256 text not null check (offer_sha256 ~ '^[0-9a-f]{64}$')
);
revoke all on app_payment_terms.dispatch_offers from public;
-- The financial catalog pins all incoming FKs. Anchors are already immutable.
-- Require an existing anchor under the caller's own privileges without adding
-- any triggers or constraints to the financial schema.
create function app_payment_terms.require_anchor() returns trigger
 language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
 if not exists(select 1 from app.payment_dispatch_anchors where intent_id=new.intent_id) then
  raise exception 'Missing dispatch anchor' using errcode='23503';
 end if;
 return new;
end $$;
revoke all on function app_payment_terms.require_anchor() from public;
create trigger require_dispatch_anchor before insert on app_payment_terms.dispatch_offers
  for each row execute function app_payment_terms.require_anchor();
create trigger preserve_dispatch_offer before update or delete on app_payment_terms.dispatch_offers
  for each row execute function app.reject_payment_intent_mutation();

grant usage on schema app_payment_terms to blizhniy_runtime;
grant insert (intent_id, offer_sha256) on app_payment_terms.dispatch_offers to blizhniy_runtime;
commit;
