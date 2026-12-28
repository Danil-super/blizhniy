import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';

export async function checkReporting(db){
 const client=await db.connect();
 try{
  await client.query('begin');
  const id=randomUUID(),key=randomBytes(32).toString('hex');
  await client.query("insert into app.users(id,role,email,password_hash,email_verified_at) values($1,'admin',$2,$3,now())",
   [id,id+'@example.invalid','scrypt$131072$8$1$'+'0'.repeat(32)+'$'+'0'.repeat(128)]);
  await client.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[key,id]);
  const {rows:[card]}=await client.query('select id from app.listings where city_id is not null limit 1');
  const {rows:totals}=await client.query(`
   select i.is_test,count(*)::int as n,sum(i.amount) as gross
   from app.payment_orders o join app.payment_checkout_intents i on o.id=i.id
   join app.payment_verifications v on o.id=v.intent_id
   where o.status in ('succeeded','refunded') and v.status='succeeded' and
   (v.captured_at::timestamptz at time zone 'Europe/Moscow')::date between
   (now() at time zone 'Europe/Moscow')::date-365 and (now() at time zone 'Europe/Moscow')::date group by i.is_test`);
  await client.query('set local role blizhniy_runtime');
  const read=(who=id)=>client.query("select app_reporting.summary($1,$2,(now() at time zone 'Europe/Moscow')::date-365,(now() at time zone 'Europe/Moscow')::date) report",[key,who]);
  await client.query('savepoint denied');
  await assert.rejects(read(randomUUID()),{code:'42501'});
  await client.query('rollback to savepoint denied');
  await assert.rejects(client.query('select * from app_reporting.steps'),{code:'42501'});
  await client.query('rollback to savepoint denied');
  await assert.rejects(client.query('select * from app_reporting.checkout_days'),{code:'42501'});
  await client.query('rollback to savepoint denied');
  await client.query("select app_reporting.mark('server','error'),app_reporting.mark('listing','open'),app_reporting.mark('listing','paid')");
  if(card)await client.query("select app_reporting.view_card('listing',$1,null)",[card.id]);
  const {rows:[{report}]}=await read();
  assert.ok(report.users>0);
  for(const mode of ['live','test']){
   const expected=totals.find(row=>row.is_test===(mode==='test'));
   const server=Object.values(report.checkout[mode]??{});
   assert.equal(server.reduce((sum,row)=>sum+(row.paid??0),0),expected?.n??0);
   assert.equal(report.journeys.listing.paid,1);
   assert.equal(report.finance[mode].gross,Number(expected?.gross??0));
   assert.equal(report.finance[mode].paid,expected?.n??0);
  }
  await client.query('reset role');
  // Both ends of a custom range are whole calendar days in Moscow.
  await client.query(`insert into app.users(id,role,email,password_hash,created_at)
    select gen_random_uuid(),'user',gen_random_uuid()::text||'@example.invalid',u.password_hash,stamp
    from app.users u cross join unnest(array[
      '2020-02-28 20:59:59.999999Z','2020-02-28 21:00:00Z',
      '2020-03-01 20:59:59.999999Z','2020-03-01 21:00:00Z'
    ]::timestamptz[]) as t(stamp) where u.id=$1`,[id]);
  await client.query('set local role blizhniy_runtime');
  const {rows:[boundary]}=await client.query(
    "select app_reporting.summary($1,$2,'2020-02-29','2020-03-01')->>'users' as count",[key,id]);
  assert.equal(boundary.count,'2');
  await client.query('reset role');
  const member=randomUUID(),memberKey=randomBytes(32).toString('hex');
  await client.query("insert into app.users(id,role,email,password_hash,email_verified_at) select $1,'user',$2,password_hash,now() from app.users where id=$3",[member,member+'@example.invalid',id]);
  await client.query("insert into app.sessions(token_hash,user_id,scope,auth_version) values($1,$2,'app',0)",[memberKey,member]);
  await client.query('set local role blizhniy_runtime');
  await assert.rejects(client.query('select app_reporting.summary($1,$2,current_date,current_date)',[memberKey,member]),{code:'42501'});
  assert.equal(report.journeys.listing.open,1);
  assert.equal(report.serverErrors,1);
  if(card)assert.equal(report.cities[0].views,1);
  assert.ok(!JSON.stringify(report).includes(id));
 }finally{try{await client.query('rollback');}finally{client.release();}}
}
