-- Optional aggregate reporting. No changes to the finance schema or worker roles.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
create schema app_reporting;
revoke all on schema app_reporting from public;
create table app_reporting.days (
 day date primary key default (statement_timestamp() at time zone 'Europe/Moscow')::date,
 errors bigint not null default 0
);
insert into app_reporting.days default values;
create table app_reporting.popularity (
 day date not null, kind text not null, label text not null, views bigint not null,
 primary key(day,kind,label)
);
-- Counts only. The browser never supplies a counter value or a date.
create table app_reporting.steps (
 day date not null, flow text not null, step text not null, hits bigint not null,
 primary key(day,flow,step)
);
create function app_reporting.mark(flow_name text,step_name text) returns void
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare today date:=(statement_timestamp() at time zone 'Europe/Moscow')::date;
begin
 if flow_name='server' and step_name='error' then
  insert into app_reporting.days values(today,1) on conflict(day) do update set errors=app_reporting.days.errors+1;
 elsif flow_name in ('login','register','listing','workRequest','vacancy','specialist','application','renewal')
   and step_name in ('open','started','submit','accepted','redirect','paid','done','invalid','error') then
  insert into app_reporting.steps values(today,flow_name,step_name,1)
  on conflict(day,flow,step) do update set hits=app_reporting.steps.hits+1;
 else raise exception 'Invalid step' using errcode='22023';
 end if;
end $$;

create function app_reporting.view_card(p_kind text,target uuid,actor uuid) returns void
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare city uuid; category uuid; today date:=(statement_timestamp() at time zone 'Europe/Moscow')::date;
begin
 if p_kind='listing' then
  select l.city_id,l.category_id into city,category from app.listings l where l.id=target and l.author_id is distinct from actor;
 elsif p_kind='specialist' then
  select s.city_id into city from app.service_publications s where s.id=target and s.kind=p_kind and s.author_id is distinct from actor;
 elsif p_kind in ('vacancy','workRequest') then
  select w.city_id into city from app.work_publications w where w.id=target and w.kind=p_kind and w.author_id is distinct from actor;
 end if;
 insert into app_reporting.popularity
 select today,'city',name,1 from app.cities where id=city
 union all select today,'category',coalesce(parent.name,c.name),1 from app.categories c left join app.categories parent on parent.id=c.parent_id where c.id=category
 on conflict(day,kind,label) do update set views=app_reporting.popularity.views+1;
end $$;

create function app_reporting.summary(p_session text,p_admin uuid,first_day date,last_day date) returns jsonb
 language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare lo timestamptz:=first_day::timestamp at time zone 'Europe/Moscow';
 hi timestamptz:=(last_day+1)::timestamp at time zone 'Europe/Moscow';
begin
 if current_setting('transaction_isolation')<>'read committed' or not exists(
  select 1 from app.users u join app.sessions s on s.user_id=u.id and s.auth_version=u.auth_version
  where u.id=p_admin and u.role='admin' and not u.is_blocked and u.email_verified_at is not null
   and s.token_hash=p_session and s.scope='app' and s.expires_at>statement_timestamp()
   and s.last_seen_at>statement_timestamp()-interval '30 minutes')
 then raise exception 'Admin required' using errcode='42501';end if;
 if first_day is null or last_day is null or first_day<date '2000-01-01' or last_day<first_day
  or last_day>(statement_timestamp() at time zone 'Europe/Moscow')::date or last_day-first_day>365
 then raise exception 'Invalid interval' using errcode='22023';end if;

 return (with placements as (
  select 'listing' kind,count(*) n from app.listings where published_at>=lo and published_at<hi
  union all select kind,count(*) from app.work_publications where published_at>=lo and published_at<hi group by kind
  union all select kind,count(*) from app.service_publications where published_at>=lo and published_at<hi group by kind
 ), captured as (
  select i.is_test,i.amount,extract(epoch from coalesce(f.fulfilled_at,d.sent_at)-v.captured_at::timestamptz) latency
  from app.payment_verifications v join app.payment_checkout_intents i on i.id=v.intent_id
  join app.payment_orders o on o.id=i.id and o.status in ('succeeded','refunded')
  left join app.payment_fulfillments f on f.intent_id=i.id
  left join app_response.deliveries d on d.intent_id=i.id
  where v.status='succeeded' and v.captured_at::timestamptz>=lo and v.captured_at::timestamptz<hi
 ), refunded as (
  select i.is_test,r.amount from app.payment_refund_effects e join app.payment_refund_reservations r on r.id=e.operation_id
  join app.payment_checkout_intents i on i.id=e.payment_intent_id where e.applied_at>=lo and e.applied_at<hi
  union all select i.is_test,r.amount from app.application_compensation_refunds r
  join app.payment_checkout_intents i on i.id=r.payment_intent_id where r.applied_at>=lo and r.applied_at<hi
 ), orders as (
  select i.is_test,o.status,q.state from app.payment_orders o join app.payment_checkout_intents i on i.id=o.id
  left join app.payment_reconciliation_jobs q on q.intent_id=o.id where o.created_at>=lo and o.created_at<hi
 ), money as (
  select mode,jsonb_build_object(
   'prepared',count(*) filter(where status='created'),'pending',count(*) filter(where status='pending'),
   'failed',count(*) filter(where status='failed'),'blocked',count(*) filter(where state='blocked'),
   'paid',(select count(*) from captured where is_test=test_mode),
   'gross',(select coalesce(sum(amount),0) from captured where is_test=test_mode),
   'refunds',(select count(*) from refunded where is_test=test_mode),
   'returned',(select coalesce(sum(amount),0) from refunded where is_test=test_mode),
   'average',(select round(avg(latency),3) from captured where is_test=test_mode and latency>=0),
   'samples',(select count(*) from captured where is_test=test_mode and latency>=0)
  ) numbers from (values('test',true),('live',false)) m(mode,test_mode)
  left join orders on is_test=test_mode group by mode,test_mode
 ), popular as (
  select kind,label,sum(views) n from app_reporting.popularity where day between first_day and last_day group by kind,label
 ), journeys as (
  select flow,jsonb_object_agg(step,n) steps from (
   select flow,step,sum(hits) n from app_reporting.steps where day between first_day and last_day group by flow,step
  ) t group by flow
 )
 select jsonb_build_object(
  'since',(select min(day) from app_reporting.days),
  'users',(select count(*) from app.users where created_at>=lo and created_at<hi),
  'confirmed',(select count(*) from app.users where email_verified_at>=lo and email_verified_at<hi),
  'responses',(select count(*) from app.applications where sent_at>=lo and sent_at<hi),
  'completed',(select count(*) from app_owner_lifecycle.order_events where action='accept' and occurred_at>=lo and occurred_at<hi),
  'serverErrors',(select coalesce(sum(errors),0) from app_reporting.days where day between first_day and last_day),
  'publications',(select jsonb_object_agg(kind,n) from placements),
  'cities',array(select jsonb_build_object('label',label,'views',n) from popular where kind='city' order by n desc,label limit 8),
  'categories',array(select jsonb_build_object('label',label,'views',n) from popular where kind='category' order by n desc,label limit 8),
  'finance',(select jsonb_object_agg(mode,numbers) from money),
  'journeys',coalesce((select jsonb_object_agg(flow,steps) from journeys),'{}'::jsonb)
 ));
end $$;
revoke all on all tables in schema app_reporting from public;
revoke all on all functions in schema app_reporting from public;
grant usage on schema app_reporting to blizhniy_runtime;
grant execute on function app_reporting.summary(text,uuid,date,date),app_reporting.mark(text,text),
 app_reporting.view_card(text,uuid,uuid) to blizhniy_runtime;
commit;
