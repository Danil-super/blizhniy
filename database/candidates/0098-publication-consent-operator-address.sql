-- Align the draft notice with the published operator address and retain original receipts.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
set local search_path=pg_catalog;
do $guard$
begin
 if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=to_regprocedure('app_publication_privacy.publication_consent_notice(text,uuid,text)'))
  is distinct from '4e02d031547d84fe97c5fa70436facaa53b35f9767cd98e945d3d609b805e2a4' then
  raise exception 'Unexpected publication consent notice source' using errcode='55000';
 end if;
end $guard$;

create or replace function app_publication_privacy.publication_consent_notice(p_kind text,p_publication uuid,p_category text)
 returns jsonb language sql immutable set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object(
  'version',split_part(p_category,':',1)||'-2026-11-draft-v3',
  'operator','ООО «БЛИЖНИЙ», ИНН 2370010092, ОГРН 1202300009746, 353584, Краснодарский край, м. р-н Славянский, с. п. Целинное, п. Целинный, ул. Зеленая, д. 24, кв. 6',
  'purpose','Показ '||case split_part(p_category,':',1) when 'phone' then 'номера телефона' when 'messenger' then 'ссылки на мессенджер'
   when 'name' then 'имени из профиля' when 'avatar' then 'фото профиля'
   when 'photo' then 'выбранной фотографии'
   when 'link' then 'указанной ссылки'
   when 'text-field' then 'показанного текста выбранного поля'
   else 'точного адреса и координат' end||' этой публикации всем посетителям БЛИЖНЕГО, в том числе без входа в аккаунт.',
  'resource','https://xn----9sbphbgks4a4a.xn--p1ai'||case p_kind
   when 'listing' then '/obyavlenie/'||p_publication::text
   when 'vacancy' then '/vakansiya/'||p_publication::text
   when 'workRequest' then '/rabota/zakazy/'||p_publication::text
   when 'specialist' then '/specialist/'||p_publication::text
   when 'fair' then '/yarmarka-masterov'
   when 'marquee' then '/' end,
  'term','90 суток с момента подтверждения. Согласие можно отозвать раньше в кабинете или через поддержку.',
  'statement',case split_part(p_category,':',1) when 'phone' then 'Разрешаю оператору публиковать указанный номер телефона в этом объявлении.'
   when 'messenger' then 'Разрешаю оператору публиковать указанную ссылку на мессенджер в этом объявлении.'
   when 'name' then 'Разрешаю оператору публиковать указанное имя в этой публикации.'
   when 'avatar' then 'Разрешаю оператору публиковать показанное фото профиля в этой анкете.'
   when 'photo' then 'Разрешаю оператору публиковать выбранную фотографию в этой публикации.'
   when 'link' then 'Разрешаю оператору публиковать указанную ссылку в этой публикации.'
   when 'text-field' then 'Разрешаю оператору публиковать показанный текст и оставленные в нём мои персональные сведения.'
   else 'Разрешаю оператору публиковать указанные ниже точный адрес и координаты этой публикации.' end)
  ||case when starts_with(p_category,'photo:') then jsonb_build_object(
   'attachment',substr(p_category,7),'fileResource','https://xn----9sbphbgks4a4a.xn--p1ai/api/'||
   case p_kind when 'listing' then 'listings' when 'fair' then 'service-publications' else 'work-publications' end||
   '/'||p_publication::text||'/photos/'||substr(p_category,7))
   when starts_with(p_category,'text-field:') then jsonb_build_object('field',split_part(p_category,':',2)) else '{}'::jsonb end
 $$;

commit;
