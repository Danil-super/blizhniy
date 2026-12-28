-- Run after 0116 as the migration role. Only aggregate counts reach reporting.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
create view app_reporting.checkout_days as
select (event.at_time at time zone 'Europe/Moscow')::date as day,
 case when i.is_test then 'test' else 'live' end as mode,
 case when r.intent_id is not null then 'renewal' else o.target_type end as flow,
 event.step,count(*) as hits
from app.payment_orders o
join app.payment_checkout_intents i on i.id=o.id
left join app.payment_renewals r on r.intent_id=o.id
left join app.payment_verifications v on v.intent_id=o.id and v.status='succeeded' and o.status in ('succeeded','refunded')
left join app.payment_fulfillments f on f.intent_id=o.id
left join app_response.deliveries d on d.intent_id=o.id
cross join lateral (values
 ('created',o.created_at),
 ('paid',v.captured_at::timestamptz),
 ('done',case when v.intent_id is not null then coalesce(r.recorded_at,d.sent_at,f.fulfilled_at) end)
) event(step,at_time)
where event.at_time is not null
group by 1,2,3,4;
revoke all on app_reporting.checkout_days from public,blizhniy_runtime;

-- Preserve the installed session check, ownership, ACL and local delivery-time view.
do $upgrade$
declare
 fn regprocedure:='app_reporting.summary(text,uuid,date,date)'::regprocedure;
 definition text:=pg_get_functiondef(fn);
 anchor constant text:=$a$'journeys',coalesce((select jsonb_object_agg(flow,steps) from journeys)$a$;
 addition constant text:=$body$
 'checkout',coalesce((select jsonb_object_agg(mode,by_flow) from (
   select mode,jsonb_object_agg(flow,by_step) by_flow from (
    select mode,flow,jsonb_object_agg(step,n) by_step from (
     select mode,flow,step,sum(hits) n from app_reporting.checkout_days
     where day between first_day and last_day group by mode,flow,step
    ) daily group by mode,flow
   ) totals group by mode
  ) modes),'{}'::jsonb),
 $body$;
begin
 if length(definition)-length(replace(definition,anchor,''))<>length(anchor)
  or position('app_reporting.checkout_days' in definition)>0 then raise exception 'Unexpected statistics function';end if;
 execute format('grant select on app_reporting.checkout_days to %I',
   (select pg_get_userbyid(proowner) from pg_proc where oid=fn));
 execute replace(definition,anchor,addition||anchor);
end $upgrade$;
commit;
