import {hashSessionToken} from './identity';
import type {PostgresQueries} from './postgres';

// Catch up on a closed checkout when the owner next syncs the bell. Run only
// after session authorization, outside the financial worker and its transaction.
export async function syncCheckoutNotices(tx:PostgresQueries,owner:string,token:string){
 const responses=process.env.BLIZHNIY_APPLICATION_PAYMENT==='account-response-test';
 await tx.query('savepoint checkout_notices');
 try{
  await tx.query(`insert into app.notifications(user_id,event_key,category,tone,title,body,action_href)
   select o.owner_id,'checkout_completed:'||o.id,'payment','success',
    case when o.target_type='application' then 'Отклик доставлен' else 'Размещение оплачено' end,
    case when o.target_type='application' then 'Получатель увидит ваш отклик в кабинете.'
         else 'Срок размещения доступен в кабинете.' end,
    case o.target_type when 'application' then '/cabinet/otkliki' when 'listing' then '/cabinet/obyavleniya'
     when 'specialist' then '/cabinet/specialist' when 'vacancy' then '/cabinet/vakansii'
     when 'workRequest' then '/cabinet/zakazy' end
   from app.payment_orders o join app.payment_checkout_intents i on i.id=o.id and i.owner_id=o.owner_id
    and i.target_type=o.target_type and i.target_id=o.target_id and i.target_revision=o.target_revision
   where o.owner_id=$1 and o.created_at>=statement_timestamp()-interval '24 hours' and o.status='succeeded' and i.is_test
    and not exists(select 1 from app.notifications n where n.user_id=o.owner_id and n.event_key='checkout_completed:'||o.id)
    and ((o.target_type in ('listing','specialist','vacancy','workRequest')
       and i.request_body::jsonb#>>'{metadata,publicationMode}' in ('account-test-v1','specialist-account-test-v1')
       and exists(select 1 from app.payment_fulfillments f where f.intent_id=o.id))
      ${responses?"or (o.target_type='application' and app_response.read_delivery(o.id,$2) is not null)":''})
   order by o.created_at,o.id limit 20 on conflict(user_id,event_key) do nothing`,
   responses?[owner,hashSessionToken(token)]:[owner]);
 }catch{
  await tx.query('rollback to savepoint checkout_notices');
  console.warn('Checkout notification sync unavailable');
 }
 await tx.query('release savepoint checkout_notices');
}
