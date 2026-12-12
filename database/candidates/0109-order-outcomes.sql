-- Preserve selected applications, paid periods and all earlier events.
begin;
set local lock_timeout='3s';
set local statement_timeout='10s';
alter table app_owner_lifecycle.order_events
 drop constraint order_events_action_check,
 add constraint order_events_action_check check(action in ('submit','accept','revise','cancel','fail','decline'));

create or replace function app_owner_lifecycle.order_state(id uuid) returns text
 language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select case e.action when 'submit' then 'review' when 'accept' then 'completed' when 'revise' then 'revision_requested'
  when 'cancel' then 'cancelled' when 'fail' then 'not_completed' when 'decline' then 'not_completed' end
 from app_owner_lifecycle.order_events e where e.publication_id=id order by e.revision desc limit 1
$$;

create or replace function app_owner_lifecycle.complete_order(session_hash text,actor_id uuid,selected_id uuid,
 expected_revision integer,command text) returns table(state text,revision integer,peer_id uuid)
 language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare target_id uuid; customer uuid; executor uuid; deleted timestamptz; previous_action text; previous_revision integer;
begin
 perform app_owner_lifecycle.require_actor(session_hash,actor_id);
 select w.id,w.author_id,w.deleted_at into target_id,customer,deleted
  from app.work_publications w join app.applications a on a.work_publication_id=w.id
  where a.id=selected_id and w.kind='workRequest' and actor_id in (w.author_id,a.applicant_id) for update of w;
 if not found then raise exception using errcode='PWA01',message='Selected order required'; end if;
 select a.applicant_id into executor from app.applications a where a.id=selected_id and a.work_publication_id=target_id
  and a.status='selected' and a.is_paid and a.sent_at is not null;
 if not found then raise exception using errcode='PWA01',message='Selected order required'; end if;
 select e.action,e.revision into previous_action,previous_revision from app_owner_lifecycle.order_events e
  where e.publication_id=target_id and e.application_id=selected_id order by e.revision desc limit 1;
 previous_revision:=coalesce(previous_revision,0);
 if command is not null then
  if not ((command in ('submit','decline') and actor_id=executor) or (command in ('accept','revise','cancel','fail') and actor_id=customer)) then
   raise exception using errcode='PWA01',message='Order participant required';
  end if;
  if expected_revision between 0 and 2147483645 and previous_revision=expected_revision+1 and previous_action=command then
   return query select app_owner_lifecycle.order_state(target_id),previous_revision,null::uuid;
   return;
  end if;
  if deleted is not null or expected_revision is distinct from previous_revision or previous_revision>=2147483646
   or not ((command in ('submit','cancel','fail','decline') and (previous_action is null or previous_action='revise')) or
    (command in ('accept','revise','fail') and previous_action is not distinct from 'submit')) then
   raise exception using errcode='PWA02',message='Order stage changed';
  end if;
  peer_id:=case when actor_id=executor then customer else executor end;
  perform 1 from app.users u where u.id=peer_id for key share nowait;
  if not found then raise exception using errcode='PWA02',message='Order participant changed'; end if;
  previous_revision:=previous_revision+1;
  insert into app_owner_lifecycle.order_events(publication_id,application_id,revision,action)
   values(target_id,selected_id,previous_revision,command);
 end if;
 return query select coalesce(app_owner_lifecycle.order_state(target_id),'in_progress'),previous_revision,peer_id;
end $$;

commit;
