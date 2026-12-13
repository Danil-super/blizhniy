-- Site messages are separate from customer placements, billing and moderation.
begin;
create schema app_editorial;
revoke all on schema app_editorial from public;
create table app_editorial.marquee_versions (
 revision integer primary key check (revision > 0),
 messages jsonb not null check (jsonb_typeof(messages)='array' and jsonb_array_length(messages)<=20),
 actor_id uuid not null,
 saved_at timestamptz not null default clock_timestamp()
);
revoke all on app_editorial.marquee_versions from public;
grant usage on schema app_editorial to blizhniy_runtime;
grant select(revision,messages),insert(revision,messages,actor_id) on app_editorial.marquee_versions to blizhniy_runtime;
commit;
