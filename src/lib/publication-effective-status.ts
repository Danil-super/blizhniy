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
 const {rows}=await tx.query("select to_regnamespace('app_work_views') is not null as enabled");
 if(!rows[0]?.enabled)return '';
 return `,app_work_views.owner_total(${source}.kind::text,${source}.id,$1)::float8 as "viewCount"`;
}
