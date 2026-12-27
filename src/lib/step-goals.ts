import {readStepConsent} from './analytics-consent.ts';
import {parseStep} from './reporting.ts';
import {AuthRequestError,readAuthJson} from './auth-http';
import {getTrustedProxyIp} from './trusted-proxy-ip';
import {createHmac,randomBytes} from 'node:crypto';

type Event=NonNullable<ReturnType<typeof parseStep>>;
const minuteCounts=new Map<string,number>(),salt=randomBytes(32);
let minute=0,total=0,active=0;

function allow(ip:string){
 const now=Math.floor(Date.now()/60000);
 if(minute!==now){minuteCounts.clear();minute=now;total=0;}
 const peer=createHmac('sha256',salt).update(ip).digest('hex');
 const count=minuteCounts.get(peer)??0;
 if(total>=2400||count>=120||active>=16)return false;
 total++;minuteCounts.set(peer,count+1);return true;
}
function respond(status:number){
 return new Response(null,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
}
type Options={origin:string;token?:string;record:(event:Event)=>Promise<void>};
export async function collectStep(request:Request,options:Options,send=fetch){
 const ip=getTrustedProxyIp(request.headers),cookies=request.headers.get('cookie')??'';
 if(!ip||!readStepConsent(cookies))return respond(403);
 if(!allow(ip))return respond(429);
 active++;
 try{
  const event=parseStep(await readAuthJson(request,options,1000,'POST',128));
  if(!event)return respond(422);
  await options.record(event);
  const clients=cookies.split(';').map(c=>c.trim()).filter(c=>c.startsWith('_ym_uid='));
  const cid=clients.length===1?clients[0].slice(8):'';
  const ms=options.token;
  if(!ms||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(ms)||!/^\d{1,20}$/.test(cid))return respond(204);
  const body=new URLSearchParams({tid:'114694821',t:'event',ea:'bz_'+event.flow+'_'+event.step,
   dl:options.origin+'/',cid,ms});
  try{
   const result=await send('https://mc.yandex.ru/collect',{method:'POST',body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(2000)});
   void result.body?.cancel().catch(()=>undefined);
   if(!result.ok)console.warn('Analytics goal declined');
  }catch{console.warn('Analytics goal unavailable');}
  return respond(204);
 }catch(error){return respond(error instanceof AuthRequestError?error.status:503);}
 finally{active--;}
}
