begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
drop function app_test_payment_return.prioritize(uuid,uuid);
drop table app_test_payment_return.followups;
drop schema app_test_payment_return;
commit;
