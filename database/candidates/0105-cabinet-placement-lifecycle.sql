-- Owner lifecycle is separate from the financial catalog and its signed journal.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';

create schema app_owner_lifecycle;
revoke all on schema app_owner_lifecycle from public;

create table app_owner_lifecycle.archived_listing_removals (
 listing_id uuid primary key,
 revision bigint not null check (revision>0),
 removed_at timestamptz not null default clock_timestamp()
);

create table app_owner_lifecycle.order_events (
 publication_id uuid not null,
 application_id uuid not null,
 revision integer not null check (revision>0),
 action text not null check (action in ('submit','accept','revise')),
 occurred_at timestamptz not null default clock_timestamp(),
 primary key (publication_id,revision)
);

create function app_owner_lifecycle.require_actor(session_hash text, expected_owner uuid) returns void
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare auth_revision bigint;
begin
 if session_hash is null or session_hash !~ '^[a-f0-9]{64}$' then
  raise exception using errcode='PDR04',message='Owner session required';
 end if;
 select u.auth_version into auth_revision from app.users u
  where u.id=expected_owner and u.id=(select s.user_id from app.sessions s where s.token_hash=session_hash)
   and not u.is_blocked and u.email_verified_at is not null for update;
 if not found then
  raise exception using errcode='PDR04',message='Owner session required';
 end if;
 update app.sessions s set last_seen_at=least(clock_timestamp(),s.expires_at)
  where s.token_hash=session_hash and s.user_id=expected_owner and s.auth_version=auth_revision
  and s.scope='app' and s.expires_at>clock_timestamp() and s.last_seen_at>clock_timestamp()-interval '30 minutes';
 if not found then raise exception using errcode='PDR04',message='Owner session required'; end if;
end $$;

create function app_owner_lifecycle.listing_removed(id uuid) returns boolean
 language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select exists(select 1 from app_owner_lifecycle.archived_listing_removals r where r.listing_id=id)
$$;

create function app_owner_lifecycle.remove_archived_listing(session_hash text,expected_owner uuid,listing_key uuid,
 expected_revision bigint,apply_removal boolean) returns boolean
 language plpgsql security definer strict set search_path=pg_catalog,pg_temp as $$
declare item record; removed_revision bigint;
begin
 perform app_owner_lifecycle.require_actor(session_hash,expected_owner);
 select l.revision,l.status,l.expires_at into item from app.listings l where l.id=listing_key and l.author_id=expected_owner for update;
 if not found then raise exception using errcode='PDR01',message='Own archived listing required'; end if;
 select r.revision into removed_revision from app_owner_lifecycle.archived_listing_removals r where r.listing_id=listing_key;
 if found then
  if removed_revision<>expected_revision then raise exception using errcode='PDR02',message='Listing revision changed'; end if;
  return true;
 end if;
 if item.revision<>expected_revision then raise exception using errcode='PDR02',message='Listing revision changed'; end if;
 if not (item.status in ('archived','expired','sold') or
   (item.status='published' and item.expires_at is not null and item.expires_at<=clock_timestamp())) then
  raise exception using errcode='PDR01',message='Own archived listing required';
 end if;
 if exists(select 1 from app.payment_orders o where o.owner_id=expected_owner and o.target_id=listing_key and o.target_type='listing'
  and (o.status in ('created','pending') or (o.status='succeeded' and
    not exists(select 1 from app.payment_fulfillments f where f.intent_id=o.id)))) then
  raise exception using errcode='PDR03',message='Resolve checkout first';
 end if;
 if exists(select 1 from app.booking_requests b where b.listing_id=listing_key
  and coalesce(b.end_date,b.start_date)>=(clock_timestamp() at time zone 'Europe/Moscow')::date
  and (b.status='accepted' or (b.status='pending' and b.expires_at>clock_timestamp()))) then
  raise exception using errcode='PBL01',message='Resolve booking first';
 end if;
 if apply_removal then
  insert into app_owner_lifecycle.archived_listing_removals(listing_id,revision) values(listing_key,expected_revision);
 end if;
 return apply_removal;
end $$;

create function app_owner_lifecycle.order_state(id uuid) returns text
 language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select case e.action when 'submit' then 'review' when 'accept' then 'completed' when 'revise' then 'revision_requested' end
 from app_owner_lifecycle.order_events e where e.publication_id=id order by e.revision desc limit 1
$$;

create function app_owner_lifecycle.complete_order(session_hash text,actor_id uuid,selected_id uuid,
 expected_revision integer,command text) returns table(state text,revision integer,peer_id uuid)
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare target_id uuid; customer uuid; executor uuid; deleted timestamptz; previous_action text; previous_revision integer;
begin
 perform app_owner_lifecycle.require_actor(session_hash,actor_id);
 select w.id,w.author_id,w.deleted_at into target_id,customer,deleted
  from app.work_publications w join app.applications a on a.work_publication_id=w.id
  where a.id=selected_id and w.kind='workRequest' and actor_id in (w.author_id,a.applicant_id) for update of w;
 if not found then raise exception using errcode='PWA01',message='Selected order required'; end if;
 select a.applicant_id into executor from app.applications a where a.id=selected_id and a.work_publication_id=target_id
  and a.status='selected' and a.is_paid and a.sent_at is not null;
 if not found then raise exception using errcode='PWA01',message='Selected order required'; end if;
 select e.action,e.revision into previous_action,previous_revision from app_owner_lifecycle.order_events e
  where e.publication_id=target_id and e.application_id=selected_id order by e.revision desc limit 1;
 previous_revision:=coalesce(previous_revision,0);
 if command is not null then
  if not ((command='submit' and actor_id=executor) or (command in ('accept','revise') and actor_id=customer)) then
   raise exception using errcode='PWA01',message='Order participant required';
  end if;
  if expected_revision between 0 and 2147483645 and previous_revision=expected_revision+1 and previous_action=command then
   return query select app_owner_lifecycle.order_state(target_id),previous_revision,null::uuid;
   return;
  end if;
  if deleted is not null or expected_revision is distinct from previous_revision or previous_revision>=2147483646
   or not ((command='submit' and (previous_action is null or previous_action='revise')) or
    (command in ('accept','revise') and previous_action is not distinct from 'submit')) then
   raise exception using errcode='PWA02',message='Order stage changed';
  end if;
  peer_id:=case when actor_id=executor then customer else executor end;
  perform 1 from app.users u where u.id=peer_id for key share nowait;
  if not found then raise exception using errcode='PWA02',message='Order participant changed'; end if;
  previous_revision:=previous_revision+1;
  insert into app_owner_lifecycle.order_events(publication_id,application_id,revision,action)
   values(target_id,selected_id,previous_revision,command);
 end if;
 return query select coalesce(app_owner_lifecycle.order_state(target_id),'in_progress'),previous_revision,peer_id;
end $$;

revoke all on all functions in schema app_owner_lifecycle from public;
grant usage on schema app_owner_lifecycle to blizhniy_runtime;
grant execute on function app_owner_lifecycle.listing_removed(uuid),
 app_owner_lifecycle.remove_archived_listing(text,uuid,uuid,bigint,boolean),
 app_owner_lifecycle.order_state(uuid),
 app_owner_lifecycle.complete_order(text,uuid,uuid,integer,text) to blizhniy_runtime;
commit;
