begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

alter table app.listings
 drop constraint listings_exact_location,
 add constraint listings_exact_location check (
  not show_exact_address or latitude is not null or nullif(btrim(address),'') is not null
 );

create or replace function app_publication_privacy.location_facts(p_city text,p_address text,p_lat jsonb,p_lng jsonb,p_exact boolean)
 returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case when p_exact and p_city<>'' then
  case when jsonb_typeof(p_lat)='number' and jsonb_typeof(p_lng)='number'
   then case when p_lat::numeric between -90 and 90 and p_lng::numeric between -180 and 180
    then jsonb_build_object('city',p_city,'address',p_address,'latitude',trim_scale(p_lat::numeric),'longitude',trim_scale(p_lng::numeric))
   end
   when coalesce(jsonb_typeof(p_lat),'null')='null' and coalesce(jsonb_typeof(p_lng),'null')='null' and nullif(btrim(p_address),'') is not null
   then jsonb_build_object('city',p_city,'address',p_address,'latitude',null,'longitude',null)
  end end
 $$;

commit;
