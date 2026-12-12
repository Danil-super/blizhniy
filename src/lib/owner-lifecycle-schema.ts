import type {PostgresQueries} from './postgres';

export async function ownerLifecycleAvailable(db:PostgresQueries):Promise<boolean>{
 const {rows}=await db.query<{enabled:boolean}>(`select coalesce(has_function_privilege(
  to_regprocedure('app_owner_lifecycle.complete_order(text,uuid,uuid,integer,text)'),'EXECUTE'),false) as enabled`);
 return rows[0]?.enabled===true;
}

// 0109 extends the existing function without changing its signature or grants.
export async function orderOutcomesAvailable(db:PostgresQueries):Promise<boolean>{
 const {rows}=await db.query<{enabled:boolean}>(`select exists(
  select 1 from pg_catalog.pg_constraint
  where conrelid=to_regclass('app_owner_lifecycle.order_events')
   and conname='order_events_action_check' and convalidated
   and pg_catalog.pg_get_constraintdef(oid) like all(array['%''cancel''%','%''fail''%','%''decline''%'])
 ) as enabled`);
 return rows[0]?.enabled===true;
}
