begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

create or replace function app.specialist_checkout_ready(publication uuid,owner uuid,revision bigint) returns boolean
 language sql volatile security definer set search_path=pg_catalog as $$
 select exists(select 1 from app.service_publications s
  join app.users u on u.id=s.author_id and not u.is_blocked and u.email_verified_at is not null
  join app.cabinet_profiles profile on profile.user_id=u.id and profile.profile->>'name'=s.form->>'title'
  join app.cities c on c.id=s.city_id and c.name=s.form->>'cityName'
  join app.specialist_categories p on p.id=s.profession_id and p.active
  join app.service_moderation m on m.publication_id=s.id and m.revision=s.revision
   and (m.state='approved' or (m.state='pending' and s.status='draft' and not s.is_paid))
  where s.id=$1 and s.author_id=$2 and s.revision=$3 and s.kind='specialist'
   and s.deleted_at is null and (
    s.status='draft' and not s.is_paid and s.published_at is null and s.expires_at is null or
    s.status='published' and s.is_paid and s.published_at is not null and s.expires_at<=clock_timestamp())
   and (not (select required from app.phone_verification_policy where singleton) or app.phone_is_confirmed($2)
     or (s.status='draft' and not s.is_paid and app_test_placement.has_phone_exception($2)))
   and s.form->'placementRightConfirmed'='true'::jsonb
   and char_length(s.title) between 2 and 200 and char_length(btrim(s.form->>'description')) between 20 and 3000
   and s.form->>'price' ~ '^[0-9]+\.[0-9]{2}$' and (s.form->>'price')::numeric>=100
   and (coalesce(s.form->>'contactPhone','')<>'' or coalesce(s.form->>'email','')<>'' or coalesce(s.form->>'messengerUrl','')<>'')
   and s.form->'photoIds'='[]'::jsonb and s.form->'skills'='null'::jsonb and s.form->'experience'='null'::jsonb
   and coalesce(s.form->>'professionId',s.profession_id::text)=s.profession_id::text
   and not exists(select 1 from app.service_publication_photos where publication_id=s.id))
$$;

create or replace function app.guard_specialist_payment_fulfillment() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
 declare purchase app.payment_checkout_intents;
 begin
  select * into purchase from app.payment_checkout_intents where id=new.intent_id;
  if purchase.target_type is distinct from 'specialist' then return new;end if;
  if current_setting('transaction_isolation')<>'read committed' or new.published_at is not null or new.expires_at is not null then
   raise exception using errcode='PSP03',message='Specialist period is server assigned';end if;
  perform id from app.users where id=purchase.owner_id for update;
  select * into purchase from app.payment_checkout_intents where id=new.intent_id for update;
  perform id from app.payment_orders where id=purchase.id for update;
  perform id from app.service_publications where id=purchase.target_id for update;
  perform id from app.cities where id=(select city_id from app.service_publications where id=purchase.target_id) for share;
  perform id from app.specialist_categories where id=(select profession_id from app.service_publications where id=purchase.target_id) for share;
  perform user_id from app.cabinet_profiles where user_id=purchase.owner_id for share;
  perform id from app.service_moderation where publication_id=purchase.target_id and revision=purchase.target_revision for share;
  if not purchase.is_test or purchase.tariff_id<>'specialist-publication' or purchase.duration_days is null or
   not exists(select 1 from app.specialist_checkout_terms where intent_id=purchase.id) or
   not exists(select 1 from app.payment_orders where id=purchase.id and status='succeeded') or
   not exists(select 1 from app.payment_provider_links l join app.payment_verifications v on v.intent_id=l.intent_id and v.provider_payment_id=l.provider_payment_id
    where l.intent_id=purchase.id and v.status='succeeded' and v.captured_at is not null and v.captured_at::timestamptz>=purchase.created_at and v.captured_at::timestamptz<=clock_timestamp()) then
   raise exception using errcode='PSP03',message='Specialist capture or target unavailable';end if;
  if purchase.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1'
   and (select required from app.phone_verification_policy where singleton)
   and not app.phone_is_confirmed(purchase.owner_id)
   and not app_test_placement.matches_checkout(purchase.owner_id,purchase.target_type,purchase.merchant_shop_id,purchase.is_test,
     purchase.request_body::jsonb#>>'{metadata,publicationMode}') then
   raise exception using errcode='P7601',message='Verified phone required';end if;
  if not app.specialist_checkout_ready(purchase.target_id,purchase.owner_id,purchase.target_revision) then
   raise exception using errcode='PSP03',message='Specialist capture or target unavailable';end if;
  if exists(select 1 from app.service_publications where id=purchase.target_id and is_paid) and
   not app.specialist_repeat_basis(purchase.target_id,purchase.owner_id,purchase.target_revision,purchase.merchant_shop_id) then
   raise exception using errcode='PSP03',message='Specialist repeat basis changed';end if;
  new.published_at:=clock_timestamp();new.expires_at:=new.published_at+purchase.duration_days*interval '24 hours';return new;
 end $$;

create or replace function app.apply_hosted_placement_renewal(purchase_id uuid, previous_id uuid)
 returns table(published_at timestamptz, expires_at timestamptz)
 language plpgsql security definer set search_path=pg_catalog as $$
declare purchase app.payment_checkout_intents;
declare previous app.payment_checkout_intents;
begin
 select * into purchase from app.payment_checkout_intents where id=purchase_id;
 select * into previous from app.payment_checkout_intents where id=previous_id;
 if purchase.id is null or previous.id is null or previous.id=purchase.id or
  purchase.target_type not in ('listing','vacancy','workRequest') or
  row(previous.owner_id,previous.target_type,previous.target_id,previous.merchant_shop_id)
   is distinct from row(purchase.owner_id,purchase.target_type,purchase.target_id,purchase.merchant_shop_id) or
  not (purchase.is_test and previous.is_test) or purchase.merchant_shop_id !~ '^[1-9][0-9]{0,63}$' or
  purchase.request_body::jsonb#>>'{metadata,publicationMode}' is distinct from 'account-test-v1' or
  previous.request_body::jsonb#>>'{metadata,publicationMode}' is distinct from 'account-test-v1' then
  raise exception using errcode='PRN01',message='Hosted TEST renewal identities required';
 end if;
 if app.placement_refund_fiscal_mode(purchase) is distinct from 'provider-automatic-full' or
  app.placement_refund_fiscal_mode(previous) is distinct from 'provider-automatic-full' then
  raise exception using errcode='PRN01',message='Hosted TEST renewal receipts required';
 end if;
 -- The 0056 trigger acquires the payer and target locks and checks provider capture before writing.
 if (select required from app.phone_verification_policy where singleton) and not app.phone_is_confirmed(purchase.owner_id) then
  raise exception using errcode='P7601',message='Verified phone required';
 end if;
 return query insert into app.payment_renewals as renewal(intent_id,previous_intent_id)
  values(purchase_id,previous_id) returning renewal.published_at,renewal.expires_at;
end $$;

-- Public pending specialist content must match the fulfilled paid revision and period.
create function app.specialist_has_current_test_placement(publication uuid, revision bigint) returns boolean
 language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from app.service_publications s
  join app.payment_checkout_intents i on i.target_id=s.id and i.owner_id=s.author_id and i.target_revision=s.revision
   and i.target_type='specialist' and i.is_test and i.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1'
  join app.payment_fulfillments f on f.intent_id=i.id and f.published_at=s.published_at and f.expires_at=s.expires_at
  where s.id=$1 and s.revision=$2 and s.kind='specialist' and s.status='published' and s.is_paid and s.deleted_at is null)
 $$;
revoke all on function app.specialist_has_current_test_placement(uuid,bigint) from public;
grant execute on function app.specialist_has_current_test_placement(uuid,bigint) to blizhniy_runtime;

-- Existing phone-wait jobs are admitted again by the policy wake trigger.
update app.phone_verification_policy set required=false where singleton and required;

commit;
