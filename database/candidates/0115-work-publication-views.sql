-- Only per-publication browser digests. No account IDs, IPs, timestamps or
-- foreign keys into the payment worker's independently verified schema.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema app_work_views;
revoke all on schema app_work_views from public;
create table app_work_views.visits (
 kind text not null check (kind in ('vacancy','workRequest','specialist')),
 publication_id uuid not null,
 viewer_digest bytea not null check (octet_length(viewer_digest)=32),
 primary key (kind,publication_id,viewer_digest)
);
revoke all on app_work_views.visits from public;

-- Public eligibility is checked by the same reader as the detail page.
-- Never return a total or whether this visit was a duplicate.
create function app_work_views.record_view(category text,target uuid,viewer bytea,actor uuid)
 returns void language sql security definer set search_path=pg_catalog,pg_temp as $$
 insert into app_work_views.visits(kind,publication_id,viewer_digest)
 select category,target,viewer
 where case when category='specialist' then exists(
   select 1 from app.service_publications s where s.id=target and s.kind='specialist'
   and s.author_id is distinct from actor and s.deleted_at is null and s.status='published'
   and s.published_at<=statement_timestamp() and s.expires_at>statement_timestamp())
 else exists(
   select 1 from app.work_publications w where w.id=target and w.kind::text=category
   and w.author_id is distinct from actor and w.deleted_at is null and w.status='published'
   and w.published_at<=statement_timestamp() and w.expires_at>statement_timestamp())
 end on conflict do nothing
$$;
create function app_work_views.owner_total(category text,target uuid,actor uuid)
 returns bigint language sql stable strict security definer set search_path=pg_catalog,pg_temp as $$
 select count(*) from app_work_views.visits v
 where v.kind=category and v.publication_id=target
 having case when category='specialist' then exists(
  select 1 from app.service_publications s where s.id=target and s.kind='specialist'
   and s.author_id=actor and s.deleted_at is null)
 else exists(
  select 1 from app.work_publications w where w.id=target and w.kind::text=category
   and w.author_id=actor and w.deleted_at is null)
 end
$$;
revoke all on all functions in schema app_work_views from public;
grant usage on schema app_work_views to blizhniy_runtime;
grant execute on function app_work_views.record_view(text,uuid,bytea,uuid),
 app_work_views.owner_total(text,uuid,uuid) to blizhniy_runtime;
commit;
