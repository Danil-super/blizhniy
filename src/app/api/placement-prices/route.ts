import {getPublicTariffs} from '@/lib/public-tariffs';
import {paymentOfferHash} from '@/lib/payment-offer';

export const dynamic='force-dynamic';

export async function GET(){
 const headers={'Cache-Control':'no-store'};
 try{
  const tariffs=await getPublicTariffs();
  const prices=tariffs.filter(t=>t.active&&t.price>0).map(({id,action,price,durationDays})=>({id,action,amount:price.toFixed(2),durationDays}));
  return Response.json({prices,offer:paymentOfferHash},{headers});
 }catch{
  return new Response(null,{status:503,headers});
 }
}
