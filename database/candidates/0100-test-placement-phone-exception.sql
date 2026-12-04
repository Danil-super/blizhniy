begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

create schema app_test_placement;
revoke all on schema app_test_placement from public;
create table app_test_placement.phone_exceptions (
 user_id uuid primary key references app.users(id) on delete cascade,
 shop_id text not null check(shop_id ~ '^[1-9][0-9]{0,63}$'),
 granted_at timestamptz not null default clock_timestamp(),
 reason text not null check(reason = btrim(reason) and char_length(reason) between 4 and 240)
);
revoke all on app_test_placement.phone_exceptions from public;

create function app_test_placement.has_phone_exception(owner uuid) returns boolean
 language sql stable security definer set search_path=pg_catalog as $$
 select exists(
  select 1 from app_test_placement.phone_exceptions g
  join app.registered_test_payment_policy p on p.shop_id=g.shop_id
  join app.users u on u.id=g.user_id
  where g.user_id=owner and u.email_verified_at is not null and not u.is_blocked);
$$;

create function app_test_placement.matches_checkout(owner uuid, kind text, shop text, test boolean, mode text) returns boolean
 language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(test and (
  (kind in ('listing','vacancy','workRequest') and mode='account-test-v1') or
  (kind='specialist' and mode='specialist-account-test-v1')
 ) and exists(
  select 1 from app_test_placement.phone_exceptions g
  where g.user_id=owner and g.shop_id=shop
 ) and app_test_placement.has_phone_exception(owner),false);
$$;

create function app_test_placement.has_captured_checkout(owner uuid, target uuid, kind text, revision bigint) returns boolean
 language sql stable security definer set search_path=pg_catalog as $$
 select exists(
  select 1 from app.payment_checkout_intents i
  join app.payment_orders o on o.id=i.id and o.status='succeeded'
  join app.payment_provider_links l on l.intent_id=i.id
  join app.payment_verifications v on v.intent_id=i.id and v.provider_payment_id=l.provider_payment_id
  where i.owner_id=owner and i.target_id=target and i.target_type=kind and i.target_revision=revision
    and v.status='succeeded' and v.captured_at is not null
    and app_test_placement.matches_checkout(i.owner_id,i.target_type,i.merchant_shop_id,i.is_test,
      i.request_body::jsonb#>>'{metadata,publicationMode}'));
$$;

revoke all on all functions in schema app_test_placement from public;
grant usage on schema app_test_placement to blizhniy_runtime;
grant execute on function app_test_placement.has_phone_exception(uuid) to blizhniy_runtime;

create or replace function app.guard_phone_checkout() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 begin
  if new.target_type<>'application' and (select required from app.phone_verification_policy where singleton) then
   perform 1 from app.users where id=new.owner_id for update;
   if not app.phone_is_confirmed(new.owner_id) and not (
    app_test_placement.matches_checkout(new.owner_id,new.target_type,new.merchant_shop_id,new.is_test,
      new.request_body::jsonb#>>'{metadata,publicationMode}') and (
     (new.target_type='listing' and exists(select 1 from app.listings s
       where s.id=new.target_id and s.author_id=new.owner_id and s.revision=new.target_revision and s.status='draft' and not s.is_paid))
     or (new.target_type in ('vacancy','workRequest') and exists(select 1 from app.work_publications s
       where s.id=new.target_id and s.author_id=new.owner_id and s.revision=new.target_revision and s.kind=new.target_type and s.status='draft' and not s.is_paid))
     or (new.target_type='specialist' and exists(select 1 from app.service_publications s
       where s.id=new.target_id and s.author_id=new.owner_id and s.revision=new.target_revision and s.kind='specialist' and s.status='draft' and not s.is_paid))
    )
   ) then raise exception using errcode='P7601',message='Phone confirmation required';end if;
  end if;
  return new;
 end $$;

create or replace function app.guard_phone_publication() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 begin
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status)
   and (select required from app.phone_verification_policy where singleton) then
   perform 1 from app.users where id=new.author_id for update;
   if not app.phone_is_confirmed(new.author_id) and not (
     new.is_paid and app_test_placement.has_captured_checkout(new.author_id,new.id,
       case when tg_table_name='listings' then 'listing' else to_jsonb(new)->>'kind' end,new.revision)
    ) then
    raise exception using errcode='P7601',message='Phone confirmation required';
   end if;
  end if;
  return new;
 end $$;

create or replace function app.guard_phone_payment_window() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 declare shift interval;
 begin
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status) then
   if (select required from app.phone_verification_policy where singleton) then
    perform 1 from app.users where id=new.author_id for update;
    if not app.phone_is_confirmed(new.author_id) and not (
     new.is_paid and app_test_placement.has_captured_checkout(new.author_id,new.id,
       case when tg_table_name='listings' then 'listing' else to_jsonb(new)->>'kind' end,new.revision)
    ) then raise exception using errcode='P7601',message='Verified phone required';end if;
   end if;
   if (select required from app.phone_verification_policy where singleton) or exists(select 1 from app.payment_reconciliation_jobs q join app.payment_checkout_intents i on i.id=q.intent_id where i.target_id=new.id and q.last_code='phone_required') then
    -- The first paid placement starts when it actually becomes available.
    -- Restores and existing receipts cannot renew the purchased window.
    if tg_op='UPDATE' and old.status='draft' and not old.is_paid and old.published_at is null and old.expires_at is null and new.is_paid then
     shift:=clock_timestamp()-new.published_at;new.published_at:=new.published_at+shift;new.expires_at:=new.expires_at+shift;
    end if;
   end if;
   if new.expires_at<=clock_timestamp() then raise exception using errcode='P7602',message='Publication period unavailable';end if;
  end if;
  return new;
 end $$;

create or replace function app.specialist_checkout_ready(publication uuid,owner uuid,revision bigint) returns boolean
 language sql volatile security definer set search_path=pg_catalog as $$
 select exists(select 1 from app.service_publications s
  join app.users u on u.id=s.author_id and not u.is_blocked and u.email_verified_at is not null
  join app.cabinet_profiles profile on profile.user_id=u.id and profile.profile->>'name'=s.form->>'title'
  join app.cities c on c.id=s.city_id and c.name=s.form->>'cityName'
  join app.specialist_categories p on p.id=s.profession_id and p.active
  join app.service_moderation m on m.publication_id=s.id and m.revision=s.revision and m.state='approved'
  where s.id=$1 and s.author_id=$2 and s.revision=$3 and s.kind='specialist'
   and s.deleted_at is null and (
    s.status='draft' and not s.is_paid and s.published_at is null and s.expires_at is null or
    s.status='published' and s.is_paid and s.published_at is not null and s.expires_at<=clock_timestamp())
   and (app.phone_is_confirmed($2) or (s.status='draft' and not s.is_paid and app_test_placement.has_phone_exception($2)))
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

commit;
