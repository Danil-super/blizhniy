import {createPrimaryYooKassaReader} from './primary-yookassa-reader.ts';
import {createYooKassaTransport} from './yookassa-transport.ts';

export type RefundFiscalConfiguration={refundFiscalMode?:'kit-invest-automatic-full'};

/** Read-only TEST store admission. Source payment/receipt checks still belong to each processor. */
export function createRefundMerchantPreflight(config:Parameters<typeof createPrimaryYooKassaReader>[0]&RefundFiscalConfiguration,fetcher:typeof fetch=globalThis.fetch){
 const merchant={...config};
 createPrimaryYooKassaReader(merchant,fetcher);
 const automatic=merchant.refundFiscalMode==='kit-invest-automatic-full';
 if(merchant.isTest!==true||(!automatic&&merchant.refundFiscalMode!==undefined))throw Error('Refund merchant preflight failed');
 const transport=createYooKassaTransport({fetch:fetcher,monotonicNow:()=>performance.now(),setTimeout,clearTimeout});
 return async()=>{
  try{
   const {payload}=await transport.fetchYooKassaJson('https://api.yookassa.ru/v3/me',{
    method:'GET',cache:'no-store',headers:{Authorization:`Basic ${Buffer.from(`${merchant.shopId}:${merchant.secretKey}`).toString('base64')}`},
   });
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||!('account_id'in payload)||payload.account_id!==merchant.shopId||
    !('test'in payload)||payload.test!==true||!('status'in payload)||payload.status!=='enabled')throw Error();
   // YooKassa replaced the legacy boolean with fiscalization.enabled; contradictory settings refuse admission.
   const modern='fiscalization'in payload,legacy='fiscalization_enabled'in payload;
   if(legacy&&payload.fiscalization_enabled!==automatic)throw Error();
   if(!modern){if(automatic||!legacy)throw Error();return;}
   const value=payload.fiscalization;
   if(!value||typeof value!=='object'||Array.isArray(value)||!('enabled'in value)||value.enabled!==automatic)throw Error();
   // The API identifies the cashbox. The operator confirms the automatic receipt scenario separately.
   if(automatic&&(!('provider'in value)||value.provider!=='kit_invest'))throw Error();
  }catch{throw Error('Refund merchant preflight failed');}
 };
}
