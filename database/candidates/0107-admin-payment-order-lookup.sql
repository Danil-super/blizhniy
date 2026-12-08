-- Keep the existing journal and its access checks for both pagination and exact lookup.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';

create function app_payment_admin.orders(
 p_session text,p_admin uuid,p_shop text,p_kind text,p_status text,p_before timestamptz,p_before_id uuid,p_order uuid
) returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 -- A direct invoker cannot hold a snapshot from before an administrator's revocation.
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_session is null or p_session !~ '^[a-f0-9]{64}$' then
  raise exception 'Administrator access required' using errcode='42501';end if;
 if not exists(select 1 from app.users u join app.sessions s on s.user_id=u.id and s.auth_version=u.auth_version
  where u.id=p_admin and u.role='admin' and not u.is_blocked and u.email_verified_at is not null
   and s.token_hash=p_session and s.scope='app'
   and s.expires_at>pg_catalog.statement_timestamp() and s.last_seen_at>pg_catalog.statement_timestamp()-interval '30 minutes') then
  raise exception 'Administrator access required' using errcode='42501';end if;

 if p_shop is null or p_shop !~ '^[a-zA-Z0-9_-]{1,64}$'
  or (p_kind is not null and p_kind not in ('listing','vacancy','workRequest','specialist','application','fair_application','ad_marquee'))
  or (p_status is not null and p_status not in ('created','pending','succeeded','failed','refunded'))
  or ((p_before is null)<>(p_before_id is null)) or (p_before is not null and not pg_catalog.isfinite(p_before)) then
  raise exception 'Invalid payment journal filters' using errcode='22023';end if;

 -- All stages are projected from the calling statement's snapshot.
 return query with page as materialized (
  select i.id,i.target_id,i.target_type,i.amount,i.created_at,o.status
  from app.payment_checkout_intents i join app.payment_orders o on o.id=i.id and o.owner_id=i.owner_id
   and o.target_type=i.target_type and o.target_id=i.target_id and o.target_revision=i.target_revision
  where i.is_test and i.merchant_shop_id=p_shop and (p_kind is null or i.target_type=p_kind)
   and (p_status is null or o.status=p_status) and (p_order is null or i.id=p_order)
   and (p_before is null or (i.created_at,i.id)<(p_before,p_before_id))
  order by i.created_at desc,i.id desc limit 51
 )
 select pg_catalog.jsonb_build_object('id',p.id,'targetId',p.target_id,'targetType',p.target_type,'amount',p.amount::text,
  'createdAt',pg_catalog.to_char(p.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  'orderStatus',p.status,'providerStatus',coalesce(v.status,case when l.intent_id is not null then 'awaiting_verification'
   when a.intent_id is not null then 'unknown' else 'not_sent' end),
  'capturedAt',v.captured_at,'reconciliation',q.state,'reconciliationCode',q.last_code)
  || app_payment_admin.outcomes(p.id,p_shop,p.target_type)
 from page p left join app.payment_dispatch_anchors a on a.intent_id=p.id
 left join app.payment_provider_links l on l.intent_id=p.id
 left join app.payment_verifications v on v.intent_id=p.id and v.provider_payment_id=l.provider_payment_id
 left join app.payment_reconciliation_jobs q on q.intent_id=p.id
 order by p.created_at desc,p.id desc;
end $$;

create or replace function app_payment_admin.list_orders(
 p_session text,p_admin uuid,p_shop text,p_kind text,p_status text,p_before timestamptz,p_before_id uuid
) returns setof jsonb language sql stable security definer set search_path='' as $$
 select entry.item from app_payment_admin.orders(p_session,p_admin,p_shop,p_kind,p_status,p_before,p_before_id,null)
 with ordinality as entry(item,position)
 order by entry.position;
$$;

create function app_payment_admin.find_order(
 p_session text,p_admin uuid,p_shop text,p_kind text,p_status text,p_order uuid,p_refund_actions boolean
) returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if p_order is null then raise exception 'Missing order ID' using errcode='22023';end if;
 if p_refund_actions and pg_catalog.has_function_privilege('blizhniy_runtime',
    pg_catalog.to_regprocedure('app_payment_admin.list_orders_with_refund_actions(text,uuid,text,text,text,timestamptz,uuid)'), 'EXECUTE') then
  return query select entry.item || pg_catalog.jsonb_build_object('refundAction',app_payment_admin.refund_action(entry.item,p_shop))
   from app_payment_admin.orders(p_session,p_admin,p_shop,p_kind,p_status,null,null,p_order) as entry(item);
 else
  return query select item from app_payment_admin.orders(p_session,p_admin,p_shop,p_kind,p_status,null,null,p_order) as item;
 end if;
end $$;

revoke all on function app_payment_admin.orders(text,uuid,text,text,text,timestamptz,uuid,uuid),
 app_payment_admin.find_order(text,uuid,text,text,text,uuid,boolean) from public;
grant execute on function app_payment_admin.find_order(text,uuid,text,text,text,uuid,boolean) to blizhniy_runtime;
commit;
