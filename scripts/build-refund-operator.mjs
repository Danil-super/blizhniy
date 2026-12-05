// Explicit offline build only; no credentials, database connection or service activation.
import {copyFileSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,isAbsolute,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileRefundArtifact} from './compile-refund-artifact.mjs';
import {getRefundOperatorRolePlan} from './refund-operator-role.mjs';
import {paymentMigrationDirectory} from './publication-test-release-plan.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const lastMigration=new Map([
 [55,'0055-refund-operator-locks.sql'],
 [56,'0056-placement-renewals.sql'],
 [57,'0057-service-payment-terms.sql'],
 [58,'0058-media-reference-journal.sql'],
 [60,'0060-local-specialist-checkout.sql'],
 [75,'0075-hosted-refund-compatibility.sql'],
 [76,'0076-undelivered-response-compensation.sql'],
 [78,'0078-hosted-marquee-refund-recovery.sql'],
 [79,'0079-hosted-placement-refund-proof.sql'],
 [80,'0080-hosted-specialist-refunds.sql'],
 [81,'0081-hosted-specialist-repeat.sql'],
 [82,'0082-hosted-placement-renewals.sql'],
 [83,'0083-hosted-marquee-admission.sql'],
 [84,'0084-hosted-marquee-queue.sql'],
 [87,'0087-push-delivery.sql'],
 [95,'0095-restricted-response-delivery.sql'],
 [99,'0099-registered-test-payment-policy.sql'],
 [100,'0100-test-placement-phone-exception.sql'],
 [103,'0103-prioritize-returning-test-placement.sql'],
]);
const compile=()=>compileRefundArtifact(root,['admin-refund-commands.ts','admin-passkey-operator-client.ts','postgres-admin-refund-journal.ts',
  'postgres-refund-approvals.ts','primary-refund-recovery.ts','postgres.ts','refund-merchant-preflight.ts'],'operator');

export function buildRefundOperator(destination,options){
 return writeRefundPackage(destination,options,compile);
}

// One batch of packages built from the same checkout can share its compiled sources.
export function createRefundOperatorBuilder(){
 let compiled;
 return(destination,options)=>writeRefundPackage(destination,options,()=>compiled??=compile());
}

function writeRefundPackage(destination,{schema=55,localPrimary=false}={},compilation){
 if(typeof localPrimary!=='boolean'||([58,60].includes(schema)&&!localPrimary)||(schema>=75&&localPrimary)||!lastMigration.has(schema))throw Error('Invalid refund operator schema');
 if(typeof destination!=='string'||!isAbsolute(destination)||destination!==join(realpathSync(dirname(destination)),relative(dirname(destination),destination)))throw Error('Invalid refund operator destination');
 const compiled=compilation();
 const migrations=getRefundOperatorRolePlan('artifact',{schema,localPrimary}).journal.map(({name,sha256})=>{
  const directory=name.startsWith('0058-')?'candidates':paymentMigrationDirectory(name);
  const bytes=readFileSync(join(root,'database',directory,name));
  if(createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('Refund migration changed during build');
  return{name,directory,bytes};
 });
 const expectedCount=({60:59,75:67,76:68,78:69,79:70,80:71,81:72,82:73,83:74,84:75,87:78,95:81,99:82,100:83,103:86})[schema]??schema;
 if(migrations.length!==expectedCount||migrations.at(-1)?.name!==lastMigration.get(schema))throw Error('Unexpected refund migration boundary');
 // A new private directory is the ownership boundary. Existing destinations are never reused.
 mkdirSync(destination,{mode:0o700});
 writeFileSync(join(destination,'package.json'),JSON.stringify({private:true,type:'commonjs'})+'\n',{flag:'wx',mode:0o600});
 compiled.write(destination);
 mkdirSync(join(destination,'scripts'));mkdirSync(join(destination,'database'));mkdirSync(join(destination,'database/migrations'));
 for(const name of ['publication-test-release-plan.mjs','paid-response-schema.mjs','specialist-checkout-release.mjs','media-retention-release.mjs','cabinet-release-plan.mjs','postgres-migration-plan.mjs','financial-catalog-privileges.mjs','refund-worker-role.mjs','refund-worker-schema.mjs','refund-operator-role.mjs','local-refund-operator-runtime.mjs','hosted-refund-target.mjs','hosted-postgres-location.mjs','local-refund-operator-server.mjs','local-primary-refund-target.mjs','local-primary-config.mjs'])
  copyFileSync(join(root,'scripts',name),join(destination,'scripts',name));
 if(schema>=87){
  for(const name of ['hosted-refund-operator.mjs','hosted-operator-socket.mjs'])
   copyFileSync(join(root,'scripts',name),join(destination,'scripts',name));
  mkdirSync(join(destination,'ops'));
  for(const name of ['blizhniy-refund-operator-passkey.socket','blizhniy-refund-operator-passkey.service'])
   copyFileSync(join(root,'ops/systemd',name),join(destination,'ops',name));
  const dropIn='blizhniy-admin-passkey.socket.d';
  mkdirSync(join(destination,'ops',dropIn));
  copyFileSync(join(root,'ops/systemd',dropIn,'refund-operator.conf'),join(destination,'ops',dropIn,'refund-operator.conf'));
 }
 copyFileSync(join(root,'database/refund-schema-0054.json'),join(destination,'database/refund-schema-0054.json'));
 copyFileSync(join(root,'database/refund-schema-0055.json'),join(destination,'database/refund-schema-0055.json'));
 copyFileSync(join(root,'database/refund-schema-local-primary-0055.json'),join(destination,'database/refund-schema-local-primary-0055.json'));
 if(schema>=58)mkdirSync(join(destination,'database/candidates'));
 for(const {name,directory,bytes} of migrations)writeFileSync(join(destination,'database',directory,name),bytes,{flag:'wx',mode:0o600});
 if(schema>=56)for(const name of ['refund-schema-0056.json','refund-schema-local-primary-0056.json',...(schema>=57?['refund-schema-0057.json','refund-schema-local-primary-0057.json']:[]),...(schema>=58?['refund-schema-local-primary-0058.json']:[]),...(schema===60?['refund-schema-local-primary-0060.json']:[])])copyFileSync(join(root,'database',name),join(destination,'database',name));
 const manifest={version:1,schema,typescript:compiled.typescript,sources:[...compiled.sources]};
 writeFileSync(join(destination,'manifest.json'),JSON.stringify(manifest)+'\n',{flag:'wx',mode:0o600});
 return manifest;
}

if(import.meta.main){
 try{
  if(process.argv.length!==3)throw Error('Refund operator build needs one new absolute destination');
  const result=buildRefundOperator(process.argv[2]);console.log(JSON.stringify({status:'built',modules:result.sources.length}));
 }catch{console.error('Refund operator build failed; destination is never overwritten');process.exitCode=1;}
}
