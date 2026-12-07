import type {PostgresQueries} from './postgres';

export async function ownerLifecycleAvailable(db:PostgresQueries):Promise<boolean>{
 const {rows}=await db.query<{enabled:boolean}>(`select coalesce(has_function_privilege(
  to_regprocedure('app_owner_lifecycle.complete_order(text,uuid,uuid,integer,text)'),'EXECUTE'),false) as enabled`);
 return rows[0]?.enabled===true;
}
