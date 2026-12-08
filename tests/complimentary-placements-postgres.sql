-- Run against an isolated schema-only restoration with 0108 installed.
begin;
set local statement_timeout='15s';
set local lock_timeout='3s';

do $$
declare
 entitled uuid:=gen_random_uuid(); other_admin uuid:=gen_random_uuid(); ordinary uuid:=gen_random_uuid();
 listing uuid:=gen_random_uuid(); other_listing uuid:=gen_random_uuid(); vacancy uuid:=gen_random_uuid(); work_order uuid:=gen_random_uuid();
 region uuid:=gen_random_uuid(); city uuid:=gen_random_uuid(); category uuid:=gen_random_uuid(); profession uuid:=gen_random_uuid();
 granted_session text:=repeat('a',64); admin_session text:=repeat('b',64); user_session text:=repeat('c',64);
 pw text:='scrypt$131072$8$1$'||repeat('a',32)||'$'||repeat('b',128);
 finish_at timestamptz:=clock_timestamp()+interval '15 years'; actual timestamptz; live_status text;
begin
 insert into app.users(id,email,password_hash,email_verified_at,role) values
  (entitled,entitled||'@local.invalid',pw,clock_timestamp(),'admin'),
  (other_admin,other_admin||'@local.invalid',pw,clock_timestamp(),'admin'),
  (ordinary,ordinary||'@local.invalid',pw,clock_timestamp(),'user');
 insert into app.sessions(token_hash,user_id,auth_version) values(granted_session,entitled,0),(admin_session,other_admin,0),(user_session,ordinary,0);
 insert into app_complimentary.publishers values(entitled);
 insert into app.phone_verification_policy(singleton,available,required) values(true,true,true) on conflict(singleton) do update set available=true,required=true;
 insert into app.regions(id,slug,name) values(region,'test-comp-region','Регион');
 insert into app.cities(id,region_id,slug,name) values(city,region,'test-comp-city','Город');
 insert into app.categories(id,slug,name) values(category,'test-comp-category','Категория');
 insert into app.specialist_categories(id,slug,name,parent_name) values(profession,'test-comp-profession','Профессия','Группа');
 insert into app.listings(id,author_id,listing_type,category_id,city_id,title,description,contact_phone) values
  (listing,entitled,'sell',category,city,'Объявление','Проверка бесплатной публикации','+79990000001'),
  (other_listing,other_admin,'sell',category,city,'Второе объявление','Проверка ограничений','+79990000002');
 insert into app.work_publications(id,author_id,kind,creation_key,form,city_id,profession_id) values
  (vacancy,entitled,'vacancy',gen_random_uuid(),jsonb_build_object('kind','vacancy','title','Вакансия','cityName','Город'),city,profession),
  (work_order,entitled,'workRequest',gen_random_uuid(),jsonb_build_object('kind','workRequest','title','Заказ','cityName','Город'),city,profession);

 set local role blizhniy_runtime;
 assert app_complimentary.admitted(entitled), 'selected administrator admitted';
 assert not app_complimentary.admitted(other_admin), 'second administrator denied';
 assert not app_complimentary.admitted(ordinary), 'ordinary account denied';
 begin
  perform app_complimentary.publish(admin_session,other_admin,'listing',other_listing,1,finish_at);
  raise exception 'Another admin received a free placement';
 exception when sqlstate 'PCP01' then null;
 end;
 begin
  perform app_complimentary.publish(granted_session,entitled,'listing',other_listing,1,finish_at);
  raise exception 'The grant allowed someone else''s listing';
 exception when sqlstate 'PCP02' then null;
 end;
 begin
  perform app_complimentary.publish(user_session,entitled,'listing',listing,1,finish_at);
  raise exception 'Mismatched session was accepted';
 exception when sqlstate 'PDR04' then null;
 end;
 begin
  perform app_complimentary.publish(granted_session,entitled,'listing',listing,1,'infinity');
  raise exception 'Infinite date was accepted';
 exception when sqlstate 'PCP03' then null;
 end;
 begin
  perform app_complimentary.publish(granted_session,entitled,'listing',listing,1,clock_timestamp()-interval '1 second');
  raise exception 'Expired date was accepted';
 exception when sqlstate 'PCP03' then null;
 end;
 begin
  insert into app_complimentary.publishers values(other_admin);
  raise exception 'The web role granted free access';
 exception when insufficient_privilege then null;
 end;
 assert app_complimentary.publish(granted_session,entitled,'listing',listing,1,finish_at), 'listing published';
 assert app_complimentary.publish(granted_session,entitled,'listing',listing,1,finish_at), 'safe listing replay';
 assert app_complimentary.publish(granted_session,entitled,'vacancy',vacancy,1,finish_at), 'vacancy published';
 assert app_complimentary.publish(granted_session,entitled,'workRequest',work_order,1,finish_at), 'order published';
 select status into live_status from app_complimentary.listing_visibility(granted_session,entitled,listing,1,'archived');
 assert live_status='archived', 'listing removed from catalog';
 select status into live_status from app_complimentary.listing_visibility(granted_session,entitled,listing,2,'published');
 assert live_status='published', 'listing restored';
 perform set_config('blizhniy.work_owner_session',granted_session,true);
 insert into app.work_owner_actions(operation_id,publication_id,expected_revision,action,reason)
  values(gen_random_uuid(),work_order,1,'withdraw','Снято владельцем');
 insert into app.work_owner_actions(operation_id,publication_id,expected_revision,action,reason)
  values(gen_random_uuid(),work_order,2,'restore',null);
 reset role;

 select expires_at into actual from app.listings where id=listing and status='published';
 assert actual is not distinct from finish_at, 'listing date remains exact';
 assert (select count(*)=2 from app.work_publications where id in (vacancy,work_order) and status='published' and expires_at=finish_at), 'work periods persisted';
 assert (select count(*)=3 from app_complimentary.placements where owner_id=entitled), 'one receipt per placement';
 assert not exists(select 1 from app.payment_orders where owner_id=entitled), 'no payment order';
 assert not exists(select 1 from app.payment_checkout_intents where owner_id=entitled), 'no payment intent';
 assert not app.phone_is_confirmed(entitled), 'phone ownership was not changed';
 begin
  update app.listings set status='published',is_paid=true,published_at=clock_timestamp(),expires_at=finish_at where id=other_listing;
  raise exception 'Ordinary publication skipped the existing phone requirement';
 exception when sqlstate 'P7601' then null;
 end;
 delete from app_complimentary.publishers where owner_id=entitled;
 assert not app_complimentary.admitted(entitled), 'new free placement right revoked';
 assert (select status='published' from app.listings where id=listing), 'revocation preserves the existing period';
end $$;

rollback;
