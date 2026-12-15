-- Candidate only. Requires 0041 and the notification delivery tables through 0087.
-- Keep runtime DELETE privileges unchanged and financial relations untouched.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema app_erasure;
revoke all on schema app_erasure from public;

-- A receipt must survive the user cascade. No profile, token or contact data.
create table app_erasure.receipts(
 subject_hash bytea primary key check(octet_length(subject_hash)=32)
);
revoke all on app_erasure.receipts from public,blizhniy_runtime;

-- Shared by the authenticated entry point and the offline restore rehearsal.
-- No elevated privileges or direct execution by the web role.
create function app_erasure.erase_unlinked(subject uuid)
returns boolean language plpgsql strict security invoker set search_path=pg_catalog,pg_temp as $$
declare
 needs_review boolean;
begin
 perform 1 from app.users u where u.id=subject and u.role='user' and not u.is_blocked
  and u.email_verified_at is not null for update;
 if not found then return false; end if;
 -- Serialize with dispatchers and foreign key inserts before checking dependent rows.
 perform 1 from app.mail_outbox where user_id=subject order by id for update;
 perform 1 from app.notifications where user_id=subject order by id for update;
 perform 1 from notification_delivery.business_email d join app.notifications n on n.id=d.notification_id
  where n.user_id=subject order by n.id for update of d;
 perform 1 from app_push.deliveries d join app.notifications n on n.id=d.notification_id
  where n.user_id=subject order by d.id for update of d;
 perform 1 from app.listings where author_id=subject order by id for update;
 perform 1 from app.work_publications where author_id=subject order by id for update;
 perform 1 from app.service_publications where author_id=subject order by id for update;

 -- An account cascade must never dispose of a counterpart's history, bypass
 -- media retirement, or leave financial records without a reviewable owner.
 needs_review:=exists(select from app.mail_outbox where user_id=subject and state in ('reserved','sending','unknown'))
 or exists(select from notification_delivery.business_email d join app.notifications n on n.id=d.notification_id
  where n.user_id=subject and d.state in ('sending','unknown'))
 or exists(select from app_push.deliveries d join app.notifications n on n.id=d.notification_id
  where n.user_id=subject and d.state in ('sending','unknown'))
 or exists(select from app.account_deletion_requests where user_id=subject and status in ('requested','in_review'))
 or exists(select from app.media_objects where owner_id=subject)
 or exists(select from app.payment_checkout_intents where owner_id=subject)
 -- Legacy intents need not have the same payer as the publication author.
 or exists(
  select from (
   select id,'listing'::text as target_type from app.listings where author_id=subject
   union all select id,kind from app.work_publications where author_id=subject
   union all select id,case kind when 'fair' then 'fair_application' when 'marquee' then 'ad_marquee' else kind end
    from app.service_publications where author_id=subject
  ) t join app.payment_checkout_intents i on i.target_id=t.id and i.target_type=t.target_type
 )
 or exists(select from app.booking_requests where guest_id=subject or host_id=subject
  or listing_id in (select id from app.listings where author_id=subject))
 or exists(select from app.applications where applicant_id=subject
  or work_publication_id in (select id from app.work_publications where author_id=subject)
  or specialist_publication_id in (select id from app.service_publications where author_id=subject))
 or exists(select from app.listings where author_id=subject and (is_paid or published_at is not null))
 or exists(select from app.work_publications where author_id=subject and (is_paid or published_at is not null))
 or exists(select from app.service_publications where author_id=subject and (is_paid or published_at is not null));

 if needs_review then return false; end if;
 begin
  delete from app.users where id=subject and role='user';
  if not found then return false; end if;
 exception when foreign_key_violation then
  -- Roll back the entire cascade before returning the protected case.
  return false;
 end;
 insert into app_erasure.receipts(subject_hash) values(sha256(uuid_send(subject)));
 return true;
end $$;
revoke all on function app_erasure.erase_unlinked(uuid) from public,blizhniy_runtime;

create function app_erasure.erase_self(session_key text,subject uuid,version_seen bigint,credential_seen text)
returns text language plpgsql strict security definer set search_path=pg_catalog,pg_temp as $$
declare
 deadline timestamptz;
begin
 perform 1 from app.users u where u.id=subject and u.role='user' and not u.is_blocked
  and u.email_verified_at is not null and u.auth_version=version_seen and u.password_hash=credential_seen for update;
 if not found then return 'denied'; end if;
 select least(s.expires_at,s.last_seen_at+interval '30 minutes') into deadline
  from app.sessions s where s.token_hash=session_key and s.user_id=subject
   and s.scope='app' and s.auth_version=version_seen for update;
 if not found or deadline<=clock_timestamp() then return 'denied'; end if;

 if app_erasure.erase_unlinked(subject) then
  if deadline<=clock_timestamp() then
   raise exception 'Expired session' using errcode='BL112';
  end if;
  return 'deleted';
 end if;

 -- One active case per owner, including retries after losing the HTTP reply.
 perform set_config('blizhniy.deletion_actor',subject::text,true);
 insert into app.account_deletion_requests(user_id) values(subject)
  on conflict(user_id) where status in ('requested','in_review') do nothing;
 if deadline<=clock_timestamp() then
  raise exception 'Expired session' using errcode='BL112';
 end if;
 return 'requested';
exception
 when sqlstate 'BL112' then return 'denied';
end $$;
revoke all on function app_erasure.erase_self(text,uuid,bigint,text) from public;
grant usage on schema app_erasure to blizhniy_runtime;
grant execute on function app_erasure.erase_self(text,uuid,bigint,text) to blizhniy_runtime;
commit;
