// Do not forward the exception, URL, headers or request body.
export async function onRequestError(){
 if(process.env.NEXT_RUNTIME==='nodejs'){
  if(process.env.BLIZHNIY_REPORTING!=='enabled')return;
  try{
   const {readProductionAuthConfig}=await import('./lib/production-auth-config');
   const config=readProductionAuthConfig();
   if(!config)return;
   const {getProductionAccountDatabase}=await import('./lib/production-auth-runtime');
   const {db}=await getProductionAccountDatabase(config);
   await db.query("select app_reporting.mark('server','error')");
  }catch{console.warn('Server error counter unavailable');}
 }
}
