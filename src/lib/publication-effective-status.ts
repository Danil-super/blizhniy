/** Server SQL projection only: dates/payment/status are never written by a read.
 * Match the public reader's statement clock and exclusive end of placement. */
export function effectivePublicationStatusSql(alias:''|'w'|'s'=''):string{
 if(!['','w','s'].includes(alias))throw new Error('Invalid publication SQL alias');
 const prefix=alias?alias+'.':'';
 return `case when ${prefix}status='published' and ${prefix}expires_at<=statement_timestamp()
  then 'expired' else ${prefix}status end`;
}

/** Only project counts for opted-in owner reads on installations with 0115. */
export async function workViewColumn(tx:import('./postgres').PostgresQueries,source:'w'|'service_publications'){
 // Resolve the optional function only when the runtime can access its schema.
 const {rows}=await tx.query<{enabled:boolean}>(`select case
  when has_schema_privilege(to_regnamespace('app_work_views'),'USAGE')
  then coalesce(has_function_privilege(to_regprocedure('app_work_views.owner_total(text,uuid,uuid)'),'EXECUTE'),false)
  else false end as enabled`);
 if(!rows[0]?.enabled)return '';
 return `,app_work_views.owner_total(${source}.kind::text,${source}.id,$1)::float8 as "viewCount"`;
}
