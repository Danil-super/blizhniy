-- A separate installation step pins one TEST merchant before registered accounts are enabled.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

create table app.registered_test_payment_policy (
 singleton boolean primary key check(singleton),
 shop_id text not null check(shop_id ~ '^[1-9][0-9]{0,63}$'),
 vat_code integer not null check(vat_code between 1 and 12)
);
revoke all on app.registered_test_payment_policy from public;

create or replace function app_response.admit(p_intent uuid,p_session text) returns boolean
 language sql volatile security definer set search_path=pg_catalog as $$
 with eligible as (
 select i.id,i.owner_id,i.merchant_shop_id from app.payment_checkout_intents i
 join app.users u on u.id=i.owner_id and u.email_verified_at is not null and not u.is_blocked
 join app.sessions s on s.user_id=u.id and s.auth_version=u.auth_version and s.token_hash=p_session
 join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id and o.target_id=i.target_id
   and o.target_revision=i.target_revision and o.target_type=i.target_type
 join app.applications a on a.id=i.target_id and a.applicant_id=i.owner_id and a.revision=i.target_revision
 join app.tariffs t on t.id=i.tariff_id and t.action='job_response' and t.active and t.price=i.amount and t.duration_days is null
 where i.id=p_intent and i.is_test and i.target_type='application' and i.tariff_id='job-response' and i.duration_days is null
   and o.status='created' and s.scope='app' and s.expires_at>clock_timestamp() and s.last_seen_at>clock_timestamp()-interval '30 minutes'
   and a.status='pending_payment' and not a.is_paid and a.sent_at is null and app.phone_is_confirmed(u.id)
   and i.request_body::jsonb #>> '{receipt,customer,email}'=u.email::text
   and (
     exists(select 1 from app_response.enrollment e where e.owner_id=i.owner_id and e.shop_id=i.merchant_shop_id
       and i.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(e.vat_code) for share)
     or exists(select 1 from app.registered_test_payment_policy p where p.shop_id=i.merchant_shop_id
       and i.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(p.vat_code) for share)
   )
   and i.request_body::jsonb #>> '{confirmation,return_url}'='https://xn----9sbphbgks4a4a.xn--p1ai/oplata/'||i.id::text||'?type=application'
 for share of t
 ), recorded as (
 insert into app_response.admissions(intent_id,applicant_id,shop_id) select * from eligible returning intent_id
 )
 select exists(select 1 from recorded);
$$;

create or replace function app_response.authorized_for_dispatch(p_intent uuid,p_session text) returns boolean
 language sql volatile security definer set search_path=pg_catalog as $$
 select exists(select 1 from app_response.admissions a
   join app.payment_checkout_intents i on i.id=a.intent_id and i.owner_id=a.applicant_id and i.merchant_shop_id=a.shop_id
   join app.users u on u.id=a.applicant_id and u.email_verified_at is not null and not u.is_blocked
   join app.sessions s on s.user_id=u.id and s.auth_version=u.auth_version and s.token_hash=p_session
   where a.intent_id=p_intent and s.scope='app' and s.expires_at>clock_timestamp()
   and s.last_seen_at>clock_timestamp()-interval '30 minutes' and app.phone_is_confirmed(u.id)
   and i.is_test and i.target_type='application'
   and (
     exists(select 1 from app_response.enrollment e where e.owner_id=a.applicant_id and e.shop_id=a.shop_id for share)
     or exists(select 1 from app.registered_test_payment_policy p where p.shop_id=a.shop_id
       and i.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(p.vat_code) for share)
   ));
$$;

create or replace function app_response.can_prepare(p_owner uuid,p_session text,p_shop text,p_vat integer) returns boolean
 language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from app.users u
   join app.sessions s on s.user_id=u.id and s.auth_version=u.auth_version
   where u.id=p_owner and s.token_hash=p_session
   and s.scope='app' and s.expires_at>statement_timestamp() and s.last_seen_at>statement_timestamp()-interval '30 minutes'
   and u.email_verified_at is not null and not u.is_blocked and app.phone_is_confirmed(u.id)
   and (
     exists(select 1 from app_response.enrollment e where e.owner_id=p_owner and e.shop_id=p_shop and e.vat_code=p_vat)
     or exists(select 1 from app.registered_test_payment_policy p where p.shop_id=p_shop and p.vat_code=p_vat)
   ));
$$;

create or replace function app.guard_specialist_checkout_terms() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
 declare purchase app.payment_checkout_intents; session_hash text; actor uuid; version bigint;
 begin
  if tg_op<>'INSERT' then raise exception using errcode='23514',message='Specialist checkout terms are immutable';end if;
  if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='PSP01',message='Specialist checkout requires read committed';end if;
  session_hash:=current_setting('blizhniy.specialist_checkout_session',true);
  if session_hash is null or session_hash !~ '^[a-f0-9]{64}$' then raise exception using errcode='PSP01',message='Specialist owner session required';end if;
  select user_id into actor from app.sessions where token_hash=session_hash;
  select auth_version into version from app.users where id=actor and not is_blocked and email_verified_at is not null for update;
  if not found then raise exception using errcode='PSP01',message='Specialist owner session required';end if;
  perform token_hash from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
   and expires_at>clock_timestamp() and last_seen_at>clock_timestamp()-interval '30 minutes' for update;
  if not found then raise exception using errcode='PSP01',message='Specialist owner session required';end if;
  select * into purchase from app.payment_checkout_intents where id=new.intent_id for update;
  if not found or purchase.owner_id<>actor or purchase.target_type<>'specialist' or not purchase.is_test
   or purchase.tariff_id<>'specialist-publication' or purchase.duration_days is null then
   raise exception using errcode='PSP01',message='Specialist TEST purchase required';end if;
  if purchase.merchant_shop_id='local-fixture-shop' then
   if purchase.request_body::jsonb->'metadata' ? 'publicationMode' then
    raise exception using errcode='PSP01',message='Unexpected simulator purchase mode';
   end if;
  else
   if purchase.request_body::jsonb#>>'{metadata,publicationMode}' is distinct from 'specialist-account-test-v1'
    or jsonb_typeof(purchase.request_body::jsonb->'receipt') is distinct from 'object' then
    raise exception using errcode='PSP01',message='Specialist TEST marker required';
   end if;
   perform owner_id from app.specialist_test_enrollment where owner_id=actor and shop_id=purchase.merchant_shop_id
    and enabled_at<=purchase.created_at for share;
   if not found and not exists(select 1 from app.registered_test_payment_policy p where p.shop_id=purchase.merchant_shop_id
    and purchase.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(p.vat_code) for share) then raise exception using errcode='PSP01',message='Specialist TEST enrollment required';end if;
  end if;
  perform id from app.payment_orders where id=purchase.id and status='created' for update;
  if not found then raise exception using errcode='PSP01',message='Unstarted specialist order required';end if;
  perform id from app.service_publications where id=purchase.target_id for update;
  perform id from app.cities where id=(select city_id from app.service_publications where id=purchase.target_id) for share;
  perform id from app.specialist_categories where id=(select profession_id from app.service_publications where id=purchase.target_id) for share;
  perform user_id from app.cabinet_profiles where user_id=actor for share;
  perform id from app.service_moderation where publication_id=purchase.target_id and revision=purchase.target_revision for share;
  if not app.specialist_checkout_ready(purchase.target_id,actor,purchase.target_revision) or
   not exists(select 1 from app.tariffs where id=purchase.tariff_id and action='specialist_publication' and active and price>0
    and price=purchase.amount and duration_days=purchase.duration_days and duration_days between 1 and 3650) or
   exists(select 1 from app.payment_dispatch_anchors where intent_id=purchase.id) or exists(select 1 from app.payment_provider_links where intent_id=purchase.id) then
   raise exception using errcode='PSP01',message='Specialist purchase terms changed';end if;
  if exists(select 1 from app.service_publications where id=purchase.target_id and is_paid) and
   not app.specialist_repeat_basis(purchase.target_id,actor,purchase.target_revision,purchase.merchant_shop_id) then
   raise exception using errcode='PSP01',message='Specialist repeat requires the expired TEST period';end if;
  -- The admission may have waited on enrollment, the target or a reference after locking the session.
  if not exists(select 1 from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
   and expires_at>clock_timestamp() and last_seen_at>clock_timestamp()-interval '30 minutes') then
   raise exception using errcode='PSP01',message='Specialist owner session expired';
  end if;
  new.created_at:=clock_timestamp();return new;
 end $$;

create or replace function app.check_specialist_test_dispatch() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
 declare purchase app.payment_checkout_intents;
 begin
  select * into purchase from app.payment_checkout_intents where id=new.intent_id;
  if purchase.request_body::jsonb#>>'{metadata,publicationMode}'='specialist-account-test-v1' then
   if current_setting('transaction_isolation')<>'read committed' or not purchase.is_test or purchase.target_type<>'specialist'
    or not exists(select 1 from app.specialist_checkout_terms where intent_id=purchase.id) then
    raise exception using errcode='PSP01',message='Specialist TEST dispatch requires admitted terms';
   end if;
   -- An earlier authorization may have reached the provider. authorize() also verifies the key, bytes and deadline.
   if exists(select 1 from app.payment_dispatch_anchors where intent_id=purchase.id
    and authorized_at+interval '23 hours 55 minutes'>clock_timestamp()) then return new;end if;
   perform owner_id from app.specialist_test_enrollment where owner_id=purchase.owner_id and shop_id=purchase.merchant_shop_id for share;
   if not found and not exists(select 1 from app.registered_test_payment_policy p where p.shop_id=purchase.merchant_shop_id
    and purchase.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(p.vat_code) for share) then raise exception using errcode='PSP01',message='Specialist TEST dispatch is closed';end if;
  end if;
  return new;
 end $$;

create or replace function app.guard_marquee_test_admission() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
declare session_hash text; actor uuid; version bigint; purchase app.payment_checkout_intents;
begin
 if tg_op<>'INSERT' then
  raise exception using errcode='23514',message='Marquee TEST admission is immutable';
 end if;
 if current_setting('transaction_isolation')<>'read committed' then
  raise exception using errcode='PSM01',message='Marquee TEST admission requires read committed';
 end if;
 session_hash:=current_setting('blizhniy.marquee_checkout_session',true);
 if session_hash is null or session_hash !~ '^[a-f0-9]{64}$' then
  raise exception using errcode='PSM01',message='Marquee owner session required';
 end if;
 select user_id into actor from app.sessions where token_hash=session_hash;
 select auth_version into version from app.users where id=actor and not is_blocked and email_verified_at is not null for update;
 if not found then raise exception using errcode='PSM01',message='Marquee owner session required';end if;
 perform token_hash from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
  and expires_at>clock_timestamp() and last_seen_at>clock_timestamp()-interval '30 minutes' for update;
 if not found then raise exception using errcode='PSM01',message='Marquee owner session required';end if;
 select * into purchase from app.payment_checkout_intents where id=new.intent_id for update;
 if not found or purchase.owner_id<>actor or purchase.target_type<>'ad_marquee' or not purchase.is_test or
  purchase.tariff_id<>'ad-marquee' or coalesce(purchase.duration_days,0) not between 1 and 3650 or
  purchase.merchant_shop_id !~ '^[1-9][0-9]{0,63}$' or
  purchase.request_body::jsonb#>>'{confirmation,return_url}' is distinct from
   'https://xn----9sbphbgks4a4a.xn--p1ai/oplata/uslugi/'||purchase.id::text||'?type=marquee' or
  purchase.request_body::jsonb->'metadata' ? 'publicationMode' then
  raise exception using errcode='PSM01',message='Marquee TEST purchase required';
 end if;
 if app.placement_refund_fiscal_mode(purchase) is distinct from 'provider-automatic-full' then
  raise exception using errcode='PSM01',message='Marquee original receipt required';
 end if;
 perform owner_id from app.marquee_test_enrollment where owner_id=actor and shop_id=purchase.merchant_shop_id
  and enabled_at<=purchase.created_at for share;
 if not found and not exists(select 1 from app.registered_test_payment_policy p where p.shop_id=purchase.merchant_shop_id
    and purchase.request_body::jsonb #> '{receipt,items,0,vat_code}'=to_jsonb(p.vat_code) for share) then raise exception using errcode='PSM01',message='Marquee TEST enrollment required';end if;
 perform id from app.payment_orders where id=purchase.id and status='created' for update;
 if not found or exists(select 1 from app.payment_dispatch_anchors where intent_id=purchase.id) or
  exists(select 1 from app.payment_provider_links where intent_id=purchase.id) then
  raise exception using errcode='PSM01',message='Unstarted marquee TEST order required';
 end if;
 if not exists(select 1 from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
  and expires_at>clock_timestamp() and last_seen_at>clock_timestamp()-interval '30 minutes') then
  raise exception using errcode='PSM01',message='Marquee owner session expired';
 end if;
 return new;
end $$;

create or replace function app.checkout_cancellation_admitted(purchase app.payment_checkout_intents) returns boolean
 language plpgsql volatile set search_path='' as $$
declare body jsonb; publication_mode text; return_url text;
begin
 if not purchase.is_test then return false;end if;
 if purchase.merchant_shop_id='local-fixture-shop' then
  if purchase.target_type in ('listing','vacancy','workRequest','application') then return true;end if;
  if purchase.target_type in ('fair_application','ad_marquee') and pg_catalog.to_regclass('app.service_payment_terms') is not null then
   return exists(select 1 from app.service_payment_terms where intent_id=purchase.id);
  end if;
  return false;
 end if;

 if purchase.target_type='ad_marquee' then
  perform target_type from app.checkout_cancellation_test_enrollment where owner_id=purchase.owner_id
   and shop_id=purchase.merchant_shop_id and target_type='ad_marquee' for share nowait;
  if not found and not exists(select 1 from app.registered_test_payment_policy p where p.shop_id=purchase.merchant_shop_id
    and purchase.request_body::jsonb #> '{receipt,items,0,vat_code}'=pg_catalog.to_jsonb(p.vat_code) for share nowait) then return false;end if;
  return exists(select 1 from app.marquee_test_admissions a join app.service_payment_terms terms on terms.intent_id=a.intent_id
   where a.intent_id=purchase.id);
 end if;

 perform target_type from app.checkout_cancellation_test_enrollment
  where owner_id=purchase.owner_id and shop_id=purchase.merchant_shop_id and target_type=purchase.target_type for share nowait;
 if not found and not exists(select 1 from app.registered_test_payment_policy p where p.shop_id=purchase.merchant_shop_id
    and purchase.request_body::jsonb #> '{receipt,items,0,vat_code}'=pg_catalog.to_jsonb(p.vat_code) for share nowait) then return false;end if;
 body:=purchase.request_body::jsonb;
 publication_mode:=body#>>'{metadata,publicationMode}';
 return_url:='https://xn----9sbphbgks4a4a.xn--p1ai/oplata/'||purchase.id::text
  ||case when purchase.target_type='listing' then '' else '?type='||purchase.target_type end;
 if body#>>'{confirmation,return_url}' is distinct from return_url
  or pg_catalog.jsonb_typeof(body->'receipt') is distinct from 'object' then return false;end if;
 case purchase.target_type
  when 'listing' then return publication_mode is null or publication_mode='account-test-v1';
  when 'vacancy','workRequest' then return publication_mode is not distinct from 'account-test-v1';
  when 'specialist' then
   if publication_mode is distinct from 'specialist-account-test-v1'
    or pg_catalog.to_regclass('app.specialist_checkout_terms') is null then return false;end if;
   return exists(select 1 from app.specialist_checkout_terms where intent_id=purchase.id);
  when 'application' then
   if publication_mode is not null or pg_catalog.to_regclass('app_response.admissions') is null then return false;end if;
   return exists(select 1 from app_response.admissions
    where intent_id=purchase.id and applicant_id=purchase.owner_id and shop_id=purchase.merchant_shop_id);
  else return false;
 end case;
end $$;

commit;
