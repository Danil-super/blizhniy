import type {PostgresQueries} from './postgres';
import {initialMarquee,parseEditorialVersion,type EditorialVersion} from './editorial-marquee.ts';

export async function readEditorialVersion(db:PostgresQueries){
 const probe=await db.query("select to_regnamespace('app_editorial') is not null as enabled");
 if(!probe.rows[0]?.enabled)return null;
 const {rows}=await db.query('select revision,messages from app_editorial.marquee_versions order by revision desc limit 1');
 return rows.length?parseEditorialVersion(rows[0]):initialMarquee;
}

export async function saveEditorialVersion(tx:PostgresQueries,actor:string,input:EditorialVersion){
 const {revision,messages}=parseEditorialVersion(input);
 // A concurrent save claims the same next revision. Never overwrite another editor.
 const result=await tx.query(`insert into app_editorial.marquee_versions(revision,messages,actor_id)
  select $1::integer+1,$2::jsonb,$3::uuid
  where coalesce((select max(revision) from app_editorial.marquee_versions),0)=$1
  on conflict (revision) do nothing returning revision,messages`,[revision,JSON.stringify(messages),actor]);
 return result.rows.length?parseEditorialVersion(result.rows[0]):null;
}
