-- Independent operations job. Install outside the application's migration ledger.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
set local search_path=pg_catalog;

create role "blizhniy-phone-expiry" nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create schema operations_auth;
revoke all on schema operations_auth from public;

create function operations_auth.prune_telegram_phone_attempts() returns integer
language sql security definer set search_path=pg_catalog,pg_temp as $$
 with expired as (
  select id from app.telegram_phone_attempts
   where expires_at < statement_timestamp()-interval '24 hours'
   order by expires_at,id limit 100 for update skip locked
 ), removed as (
  delete from app.telegram_phone_attempts a using expired e where a.id=e.id returning 1
 )
 select count(*)::integer from removed;
$$;
-- The cleanup procedure needs the attempt table owner's rights only.
do $owner$
declare
 attempt_owner name;
begin
 select pg_get_userbyid(relowner) into strict attempt_owner
  from pg_class where oid='app.telegram_phone_attempts'::regclass and not relforcerowsecurity;
 execute format('grant connect on database %I to "blizhniy-phone-expiry"',current_database());
 execute format('alter schema operations_auth owner to %I',attempt_owner);
 execute format('alter function operations_auth.prune_telegram_phone_attempts() owner to %I',attempt_owner);
end $owner$;
revoke all on function operations_auth.prune_telegram_phone_attempts() from public;
grant usage on schema operations_auth to "blizhniy-phone-expiry";
grant execute on function operations_auth.prune_telegram_phone_attempts() to "blizhniy-phone-expiry";
commit;
