begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
set local search_path=pg_catalog;

drop function operations_auth.prune_telegram_phone_attempts();
drop schema operations_auth;
drop role "blizhniy-phone-expiry";
commit;
