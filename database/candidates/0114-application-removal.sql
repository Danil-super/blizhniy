-- Removing a response from one participant's cabinet never erases the peer's copy.
begin;
set local lock_timeout='3s';
create schema application_inbox;
revoke all on schema application_inbox from public;
create table application_inbox.removed(
 user_id uuid not null references app.users(id) on delete cascade,
 application_id uuid not null references app.applications(id) on delete cascade,
 primary key(user_id,application_id)
);
revoke all on application_inbox.removed from public;
grant usage on schema application_inbox to blizhniy_runtime;
grant select,insert(user_id,application_id) on application_inbox.removed to blizhniy_runtime;
commit;
