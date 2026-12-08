begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

create role blizhniy_placement_expiry login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$
begin
 execute format('grant connect on database %I to blizhniy_placement_expiry',current_database());
end $$;

create function app_owner_lifecycle.enqueue_expiry_notices() returns integer
language sql security definer set search_path=pg_catalog,pg_temp as $$
 with due as (
  select l.id,l.author_id,l.title,l.expires_at,'listing' as kind,'/cabinet/obyavleniya' as href
   from app.listings l where l.is_paid and l.status in ('published','archived')
    and l.expires_at>statement_timestamp() and l.expires_at<=statement_timestamp()+interval '24 hours'
    and l.published_at<=statement_timestamp()
    and not app_owner_lifecycle.listing_removed(l.id)
    and not exists(select 1 from app.listing_blocks b where b.listing_id=l.id)
    and not exists(select 1 from app.listing_owner_removals r where r.listing_id=l.id)
  union all
  select w.id,w.author_id,w.title,w.expires_at,w.kind::text,
    case w.kind when 'vacancy' then '/cabinet/vakansii' else '/cabinet/zakazy' end
   from app.work_publications w where w.is_paid and w.status in ('published','archived') and w.deleted_at is null
    and w.expires_at>statement_timestamp() and w.expires_at<=statement_timestamp()+interval '24 hours'
    and w.published_at<=statement_timestamp()
    and not exists(select 1 from app_publication_restriction.restrictions r where r.kind=w.kind::text and r.publication_id=w.id)
    and not exists(select 1 from app.applications a where a.work_publication_id=w.id and a.is_paid and a.sent_at is not null and a.status='selected')
 ), pending as (
  select due.*,'placement_expiry:'||due.kind||':'||due.id||':'||to_char(due.expires_at at time zone 'UTC','YYYYMMDDHH24MISSUS') as event_key
   from due join app.users u on u.id=due.author_id where not u.is_blocked and u.email_verified_at is not null
 ), inserted as (
  insert into app.notifications(user_id,event_key,category,tone,title,body,action_href)
  select p.author_id,p.event_key,'publication','warning','Скоро закончится размещение',
   format('Размещение «%s» закончится %s МСК. Продлите его до окончания срока, чтобы сохранить карточку.',
    p.title,to_char(p.expires_at at time zone 'Europe/Moscow','DD.MM.YYYY в HH24:MI')),p.href
  from pending p where not exists(select 1 from app.notifications n where n.user_id=p.author_id and n.event_key=p.event_key)
  order by p.expires_at,p.kind,p.id limit 500 on conflict(user_id,event_key) do nothing returning 1
 )
 select count(*)::integer from inserted;
$$;
revoke all on function app_owner_lifecycle.enqueue_expiry_notices() from public;
grant usage on schema app_owner_lifecycle to blizhniy_placement_expiry;
grant execute on function app_owner_lifecycle.enqueue_expiry_notices() to blizhniy_placement_expiry;
commit;
