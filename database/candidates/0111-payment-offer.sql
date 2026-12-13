-- Optional. Install before enabling BLIZHNIY_PAYMENT_OFFER=required.
-- First dispatch only. The existing immutable anchor supplies authorized_at.
-- No reconstruction of earlier agreements and no change to payment state.
create schema app_payment_terms;
revoke all on schema app_payment_terms from public;

create table app_payment_terms.dispatch_offers (
  intent_id uuid primary key references app.payment_dispatch_anchors(intent_id) on delete restrict,
  offer_sha256 text not null check (offer_sha256 ~ '^[0-9a-f]{64}$')
);
revoke all on app_payment_terms.dispatch_offers from public;
create trigger preserve_dispatch_offer before update or delete on app_payment_terms.dispatch_offers
  for each row execute function app.reject_payment_intent_mutation();

grant usage on schema app_payment_terms to blizhniy_runtime;
grant insert (intent_id, offer_sha256) on app_payment_terms.dispatch_offers to blizhniy_runtime;
