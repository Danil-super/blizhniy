import {setTimeout as delay} from 'node:timers/promises';

type Status={order:{status:string};fulfillment?:unknown;deliveredAt?:unknown;targetClosed?:boolean;dispatchUncertain?:boolean};
let watching=0;

// Each read rechecks the owner in a fresh transaction. Never hold a connection
// while waiting, repeat the provider-return hint, or call the provider here.
export async function waitForPayment<T extends Status>(request:Request,read:(first:boolean)=>Promise<T|null>){
 const start=Date.now();
 let value=await read(true);
 if(process.env.BLIZHNIY_LOCAL_PRIMARY==='enabled'||request.headers.get('x-blizhniy-payment-wait')!=='1'||watching>=32)return value;
 const initial=value?.order.status;
 watching++;
 try{
  for(let i=0;i<8&&Date.now()-start<8000;i++){
   request.signal.throwIfAborted();
   if(!value||value.targetClosed||value.order.status!==initial||value.fulfillment||value.deliveredAt)break;
   if(initial!=='pending'&&initial!=='succeeded'&&!(initial==='created'&&value.dispatchUncertain))break;
   await delay(900,undefined,{signal:request.signal});
   value=await read(false);
  }
  return value;
 }finally{watching--;}
}
