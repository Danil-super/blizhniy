begin;
set local lock_timeout='3s';
set local statement_timeout='10s';

create schema app_complimentary;
revoke all on schema app_complimentary from public;
create table app_complimentary.publishers (
 owner_id uuid primary key references app.users(id) on delete cascade
);
create table app_complimentary.placements (
 kind text not null check(kind in ('listing','vacancy','workRequest')),
 target_id uuid not null,
 owner_id uuid not null references app.users(id) on delete cascade,
 source_revision bigint not null check(source_revision>0),
 published_at timestamptz not null check(isfinite(published_at)),
 expires_at timestamptz not null check(isfinite(expires_at) and expires_at>published_at),
 primary key(kind,target_id)
);

create function app_complimentary.admitted(p_owner uuid) returns boolean
 language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select exists(select 1 from app_complimentary.publishers p join app.users u on u.id=p.owner_id
  where p.owner_id=p_owner and u.role='admin' and u.email_verified_at is not null and not u.is_blocked)
$$;

create function app_complimentary.source_revision(p_kind text,p_target uuid,p_owner uuid,p_start timestamptz,p_end timestamptz) returns bigint
 language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select p.source_revision from app_complimentary.placements p
 where p.kind=p_kind and p.target_id=p_target and p.owner_id=p_owner and p.published_at=p_start and p.expires_at=p_end
$$;

create function app_complimentary.publish(p_session text,p_owner uuid,p_kind text,p_target uuid,p_revision bigint,p_end timestamptz) returns boolean
 language plpgsql security definer strict set search_path=pg_catalog,pg_temp as $$
declare item record; starts timestamptz; prior app_complimentary.placements%rowtype;
begin
 perform app_owner_lifecycle.require_actor(p_session,p_owner);
 if not app_complimentary.admitted(p_owner) or current_setting('transaction_isolation')<>'read committed' then
  raise exception using errcode='PCP01',message='Complimentary publication unavailable';
 end if;
 if p_kind='listing' then
  select l.status,l.revision,l.is_paid,l.published_at,l.expires_at into item from app.listings l
   where l.id=p_target and l.author_id=p_owner for update;
 elsif p_kind in ('vacancy','workRequest') then
  select w.status,w.revision,w.is_paid,w.published_at,w.expires_at into item from app.work_publications w
   where w.id=p_target and w.author_id=p_owner and w.kind=p_kind and w.deleted_at is null for update;
 else
  raise exception using errcode='PCP02',message='Placement kind unavailable';
 end if;
 if not found then raise exception using errcode='PCP02',message='Own placement required';end if;
 starts:=clock_timestamp();
 select * into prior from app_complimentary.placements p where p.kind=p_kind and p.target_id=p_target and p.owner_id=p_owner;
 if found and prior.source_revision=p_revision and prior.expires_at=p_end and item.status='published' and item.expires_at>starts
  and item.published_at=prior.published_at and item.expires_at=prior.expires_at then return true;end if;
 if not isfinite(p_end) or p_end<=starts or p_end>='10000-01-01 00:00:00+00'::timestamptz then
  raise exception using errcode='PCP03',message='Choose a future expiry';
 end if;
 if item.status<>'draft' or item.is_paid or item.published_at is not null or item.expires_at is not null
  or item.revision<>p_revision or p_revision>=9223372036854775807
  or exists(select 1 from app.payment_orders o where o.owner_id=p_owner and o.target_id=p_target and o.target_type=p_kind) then
  raise exception using errcode='PCP02',message='New placement without payment required';
 end if;
 if (p_kind='listing' and exists(select 1 from app.listing_blocks b where b.listing_id=p_target))
  or exists(select 1 from app_publication_restriction.restrictions r where r.kind=p_kind and r.publication_id=p_target) then
  raise exception using errcode='PCP02',message='Placement restricted';
 end if;
 insert into app_complimentary.placements(kind,target_id,owner_id,source_revision,published_at,expires_at)
  values(p_kind,p_target,p_owner,p_revision,starts,p_end);
 -- is_paid is the legacy active-period marker. Orders and fulfillment remain financial records only.
 if p_kind='listing' then
  update app.listings set status='published',is_paid=true,published_at=starts,expires_at=p_end,updated_at=starts
   where id=p_target;
 else
  update app.work_publications set status='published',is_paid=true,published_at=starts,expires_at=p_end,updated_at=starts
   where id=p_target;
 end if;
 return true;
end $$;

create function app_complimentary.listing_visibility(p_session text,p_owner uuid,p_target uuid,p_revision bigint,p_status text)
 returns table(id uuid,revision bigint,status text)
 language plpgsql security definer strict set search_path=pg_catalog,pg_temp as $$
declare item app.listings%rowtype;
begin
 perform app_owner_lifecycle.require_actor(p_session,p_owner);
 select l.* into item from app.listings l join app_complimentary.placements p
  on p.kind='listing' and p.target_id=l.id and p.owner_id=l.author_id and p.published_at=l.published_at and p.expires_at=l.expires_at
  where l.id=p_target and l.author_id=p_owner for update of l;
 if not found then return;end if;
 if p_status not in ('published','archived') or item.status not in ('published','archived') or not item.is_paid
  or item.expires_at<=clock_timestamp() or app_owner_lifecycle.listing_removed(p_target)
  or exists(select 1 from app.listing_blocks b where b.listing_id=p_target)
  or exists(select 1 from app.payment_orders o where o.owner_id=p_owner and o.target_id=p_target and o.target_type='listing'
   and (o.status in ('created','pending') or (o.status='succeeded' and not exists(select 1 from app.payment_fulfillments f where f.intent_id=o.id)))) then
  raise exception using errcode='PCP01',message='Current complimentary placement required';
 end if;
 if item.revision<>p_revision or p_revision>=9223372036854775807 then
  raise exception using errcode='PCP02',message='Placement changed';
 end if;
 if item.status=p_status then return query select item.id,item.revision,item.status;return;end if;
 return query update app.listings l set status=p_status,revision=l.revision+1,updated_at=clock_timestamp()
  where l.id=p_target and l.expires_at>clock_timestamp() returning l.id,l.revision,l.status;
end $$;

create or replace function app.guard_phone_publication() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
 begin
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status)
   and new.is_paid and new.expires_at>clock_timestamp()
   and app_complimentary.source_revision(case when tg_table_name='listings' then 'listing' else to_jsonb(new)->>'kind' end,
    new.id,new.author_id,new.published_at,new.expires_at) is not null then return new;end if;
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
  if new.status='published' and (tg_op='INSERT' or old.status is distinct from new.status)
   and new.is_paid and new.expires_at>clock_timestamp()
   and app_complimentary.source_revision(case when tg_table_name='listings' then 'listing' else to_jsonb(new)->>'kind' end,
    new.id,new.author_id,new.published_at,new.expires_at) is not null then return new;end if;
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

create or replace function app.apply_work_owner_action() returns trigger
 language plpgsql security definer set search_path='' as $$
declare session_hash text;actor uuid;version bigint;target app.work_publications;initial app.work_publications;payment record;original uuid;matches integer:=0;latest text;next_status text;complimentary_revision bigint;
begin
 if tg_op<>'INSERT' then raise exception 'Owner action history is immutable' using errcode='42501';end if;
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' then raise exception 'Owner action requires read committed' using errcode='23514';end if;
 session_hash:=pg_catalog.current_setting('blizhniy.work_owner_session',true);
 if session_hash is null or session_hash !~ '^[a-f0-9]{64}$' then raise exception 'Owner session required' using errcode='42501';end if;
 select user_id into actor from app.sessions where token_hash=session_hash;
 select auth_version into version from app.users where id=actor and not is_blocked and email_verified_at is not null for update;
 if not found then raise exception 'Owner session required' using errcode='42501';end if;
 perform token_hash from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
  and expires_at>pg_catalog.clock_timestamp() and last_seen_at>pg_catalog.clock_timestamp()-interval '30 minutes' for update;
 if not found then raise exception 'Owner session required' using errcode='42501';end if;
 if new.action not in ('withdraw','restore','remove') or new.action is null or new.expected_revision is null or new.expected_revision not between 1 and 9223372036854775806 then
  raise exception 'Invalid owner action' using errcode='23514';end if;
 if new.action='restore' then
  if new.reason is not null then raise exception 'Invalid restore reason' using errcode='23514';end if;
 elsif new.reason is null or char_length(new.reason) not between 1 and 500 or
  new.reason<>pg_catalog.btrim(new.reason,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') or
  new.reason ~ '[[:cntrl:]]' or new.reason ~ U&'[\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069]' or
  (select coalesce(sum(case when pg_catalog.ascii(ch)>65535 then 2 else 1 end),0) from pg_catalog.regexp_split_to_table(new.reason,'') ch)>500 or
  new.reason ~* '<[[:space:]]*(/?[a-z][^<>]*|![^<>]*|[?][^<>]*)>' then
  raise exception 'Owner closure reason required' using errcode='23514';
 end if;
 select * into initial from app.work_publications where id=new.publication_id and author_id=actor;
 if not found then raise exception 'Own publication required' using errcode='PWA01';end if;
 -- Actor is locked. Match financial writers before locking the target, never wait across owners.
 for payment in select i.id,o.status,f.published_at,f.expires_at from app.payment_checkout_intents i
  join app.payment_orders o on o.id=i.id left join app.payment_fulfillments f on f.intent_id=i.id
  where i.owner_id=actor and i.target_id=initial.id and i.target_type=initial.kind and
   (o.status in ('created','pending') or (o.status='succeeded' and (f.intent_id is null or (f.published_at=initial.published_at and f.expires_at=initial.expires_at))))
  order by i.id for update of i,o nowait loop
  if payment.status in ('created','pending') or (payment.status='succeeded' and payment.published_at is null) then
   raise exception 'Resolve publication checkout first' using errcode='PWA02';end if;
  if payment.published_at=initial.published_at and payment.expires_at=initial.expires_at and payment.status='succeeded' then original:=payment.id;matches:=matches+1;end if;
 end loop;
 select * into target from app.work_publications where id=initial.id and author_id=actor for update nowait;
 if not found or target.deleted_at is not null then raise exception 'Own publication required' using errcode='PWA01';end if;
 if target.revision<>new.expected_revision or target.published_at is distinct from initial.published_at or target.expires_at is distinct from initial.expires_at then
  raise exception 'Publication changed' using errcode='PWA02';end if;
 -- Delivery/checkout writers serialize on the same work row. Do not strand a paid response.
 if exists(select 1 from app.applications a join app.payment_orders o on o.target_type='application' and o.target_id=a.id
  where a.work_publication_id=target.id and (o.status in ('created','pending') or
   (o.status='succeeded' and (not a.is_paid or a.sent_at is null or a.status not in ('sent','viewed','selected','rejected'))))) then
  raise exception 'Resolve response checkout before changing visibility' using errcode='PWA03';end if;
 if new.action='withdraw' then
  if target.status<>'published' or not target.is_paid or target.published_at>pg_catalog.clock_timestamp() or target.expires_at<=pg_catalog.clock_timestamp() then
   raise exception 'Publication cannot be withdrawn' using errcode='PWA02';end if;
 elsif new.action='restore' then
  select action into latest from app.work_owner_actions where publication_id=target.id and owner_id=actor order by resulting_revision desc limit 1;
  complimentary_revision:=app_complimentary.source_revision(target.kind,target.id,actor,target.published_at,target.expires_at);
  if latest is distinct from 'withdraw' or target.status<>'archived' or not target.is_paid or (complimentary_revision is null and (matches<>1 or original is null)) or
   target.published_at is null or target.published_at>pg_catalog.clock_timestamp() or target.expires_at<=pg_catalog.clock_timestamp() or
   exists(select 1 from app.work_moderation m where m.publication_id=target.id and m.state='rejected' and m.revision>=coalesce(complimentary_revision,(select target_revision from app.payment_checkout_intents where id=original))) or
   (target.kind='workRequest' and exists(select 1 from app.applications a where a.work_publication_id=target.id and a.status='selected' and a.is_paid and a.sent_at is not null)) then
   raise exception 'Current paid placement required to restore' using errcode='PWA02';end if;
  perform id from app.cities where id=target.city_id and name=target.form->>'cityName' for share nowait;
  if not found then raise exception 'Current city required' using errcode='PWA02';end if;
  perform id from app.specialist_categories where id=target.profession_id and active and
   (not(target.form ? 'professionId') or target.form->>'professionId'=id::text) for share nowait;
  if not found then raise exception 'Current profession required' using errcode='PWA02';end if;
  if exists(select 1 from app.work_publication_photos p join app.media_objects m on m.id=p.media_id where p.publication_id=target.id and (m.owner_id<>actor or m.state<>'ready')) then
   raise exception 'Current photos required' using errcode='PWA02';end if;
 end if;
 -- The financial/reference locks above never authorize an expired browser session.
 perform token_hash from app.sessions where token_hash=session_hash and user_id=actor and auth_version=version and scope='app'
  and expires_at>pg_catalog.clock_timestamp() and last_seen_at>pg_catalog.clock_timestamp()-interval '30 minutes';
 if not found then raise exception 'Owner session expired' using errcode='42501';end if;
 next_status:=case when new.action='restore' then 'published' else 'archived' end;
 new.owner_id:=actor;new.kind:=target.kind;new.resulting_revision:=new.expected_revision+1;new.status:=next_status;new.occurred_at:=pg_catalog.clock_timestamp();return new;
end $$;

revoke all on all tables in schema app_complimentary from public;
revoke all on all functions in schema app_complimentary from public;
grant usage on schema app_complimentary to blizhniy_runtime;
grant execute on function app_complimentary.admitted(uuid),
 app_complimentary.source_revision(text,uuid,uuid,timestamptz,timestamptz),
 app_complimentary.publish(text,uuid,text,uuid,bigint,timestamptz),
 app_complimentary.listing_visibility(text,uuid,uuid,bigint,text) to blizhniy_runtime;
-- The existing publication triggers run as the owner of the app schema.
do $$
declare trigger_owner name;
begin
 select pg_get_userbyid(nspowner) into strict trigger_owner from pg_namespace where nspname='app';
 execute format('grant usage on schema app_complimentary to %I',trigger_owner);
 execute format('grant execute on function app_complimentary.source_revision(text,uuid,uuid,timestamptz,timestamptz) to %I',trigger_owner);
end $$;
commit;
