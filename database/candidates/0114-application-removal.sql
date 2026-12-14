-- Only one applicant and one recipient per response. No account IDs or contact data.
-- Incoming foreign keys are part of the signed financial schema, as in 0111.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
create schema application_inbox;
revoke all on schema application_inbox from public;
create table application_inbox.removed(
 application_id uuid not null,
 participant text not null check (participant in ('applicant','recipient')),
 primary key(application_id,participant)
);
revoke all on application_inbox.removed from public;

-- Only the inbox is extended. Require an existing response under caller rights.
-- The application store verifies and locks the participant before this insert.
create function application_inbox.require_response() returns trigger
 language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
 if not exists(select 1 from app.applications a where a.id=new.application_id and
  (new.participant='applicant' or (a.is_paid and a.sent_at is not null))) then
  raise exception 'Missing response' using errcode='23503';
 end if;
 return new;
end $$;
revoke all on function application_inbox.require_response() from public;
create trigger require_response before insert on application_inbox.removed
 for each row execute function application_inbox.require_response();

grant usage on schema application_inbox to blizhniy_runtime;
grant select,insert(application_id,participant) on application_inbox.removed to blizhniy_runtime;
commit;
