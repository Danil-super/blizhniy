import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {flows,funnelSteps,stepLabels,resultLabels} from '../src/lib/reporting.ts';

const url='https://api-metrika.yandex.net/management/v1/counter/114694821/goals';
export const goals=Object.entries(funnelSteps).flatMap(([flow,steps])=>steps.map(step=>({
 name:flows[flow]+' · '+(step==='done'?resultLabels[flow]:stepLabels[step]),
 type:'action',conditions:[{type:'exact',url:'bz_'+flow+'_'+step}]
})));
const identifier=goal=>goal.conditions[0].url;
export async function provision(token,apply=false,send=fetch){
 if(!token||/\s/.test(token))throw Error('Для доступа к счётчику нужен METRICA_ADMIN_OAUTH.');
 async function request(goal){
  const response=await send(url,{method:goal?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'OAuth '+token,'Content-Type':'application/json'},body:goal?JSON.stringify({goal}):undefined});
  if(!response.ok)throw Error('Метрика вернула HTTP '+response.status+'. Повторите сверку.');
  return response.json();
 }
 const {goals:current}=await request();
 if(!Array.isArray(current))throw Error('Не получен список целей.');
 const missing=goals.filter(goal=>{
  const id=identifier(goal);
  const related=current.filter(entry=>!entry.is_deleted&&(entry.name===goal.name||entry.conditions?.some(c=>c.url===id)));
  if(!related.length)return true;
  const [entry]=related;
  if(related.length!==1||entry.type!=='action'||entry.conditions?.length!==1||
   entry.conditions[0].type!=='exact'||identifier(entry)!==id)throw Error('Проверьте конфликт цели '+id);
  return false;
 });
 if(apply)for(const goal of missing){
  const result=await request(goal);
  if(!result.goal?.id)throw Error('Нет подтверждения создания цели '+identifier(goal));
  await delay(400);
 }
 return missing;
}
async function main(){
 const args=process.argv.slice(2);
 if(!args.length){for(const goal of goals)console.log(identifier(goal),goal.name);return;}
 if(args.length!==1||!['--check','--apply'].includes(args[0]))throw Error('Допустимые параметры --check или --apply');
 const apply=args[0]==='--apply',token=process.env.METRICA_ADMIN_OAUTH;
 const pending=await provision(token,apply);
 console.log(apply?'Добавлено':'Отсутствует',pending.length);
 for(const goal of pending)console.log(identifier(goal),goal.name);
 if(apply&&(await provision(token)).length)throw Error('Повторная сверка не подтвердила все цели.');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
