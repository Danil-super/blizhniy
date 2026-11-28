import {createPrimaryYooKassaReader} from './primary-yookassa-reader.ts';
import {createYooKassaTransport,type YooKassaRequestBudget} from './yookassa-transport.ts';
import {YooKassaBoundaryError} from './yookassa-payment-contract.ts';
import {assertPrimaryYooKassaRefundBinding,validatePrimaryYooKassaRefund,type KnownYooKassaRefund,type VerifiedYooKassaRefund} from './yookassa-refund-contract.ts';
import {mergePaymentVerification} from './payment-verification-contract.ts';

export type YooKassaRefundReadback=VerifiedYooKassaRefund&{receiptRegistration?:'pending'|'succeeded'|'canceled'};

/** Server-only readback of a known refund. No POST, database writes or entitlement changes. */
export function createPrimaryYooKassaRefundReader(config:Parameters<typeof createPrimaryYooKassaReader>[0],fetcher:typeof fetch=globalThis.fetch){
  const merchant={...config};
  const payments=createPrimaryYooKassaReader(merchant,fetcher);
  const transport=createYooKassaTransport({fetch:fetcher,monotonicNow:()=>performance.now(),setTimeout,clearTimeout});
  async function readKnown(expected:KnownYooKassaRefund,budget:YooKassaRequestBudget):Promise<YooKassaRefundReadback>{
    const payment=await payments.read(expected.payment,budget);
    if(payment.status!=='succeeded')throw new YooKassaBoundaryError('YooKassa refund requires a captured payment');
    const capture=mergePaymentVerification(expected.paymentCapturedAt===undefined?null:{status:'succeeded',capturedAt:expected.paymentCapturedAt},
      {status:payment.status,capturedAt:payment.capturedAt??null});
    const authorization=`Basic ${Buffer.from(`${merchant.shopId}:${merchant.secretKey}`,'utf8').toString('base64')}`;
    const {payload}=await transport.fetchYooKassaJson(`https://api.yookassa.ru/v3/refunds/${expected.providerRefundId}`,{
      method:'GET',cache:'no-store',headers:{Authorization:authorization},
    },budget);
    const refund=validatePrimaryYooKassaRefund(payload,expected,Date.now(),capture.capturedAt??undefined);
    const receipt=payload&&typeof payload==='object'&&'receipt_registration'in payload?payload.receipt_registration:undefined;
    if(receipt==='pending'||receipt==='succeeded'||receipt==='canceled')return {...refund,receiptRegistration:receipt};
    return refund;
  }
  return {
    async read(value:KnownYooKassaRefund,budget?:YooKassaRequestBudget){
      // Freeze both levels before the first await; caller mutation cannot rebind a request.
      const expected={...value,payment:{...value.payment}};
      assertPrimaryYooKassaRefundBinding(expected,Date.now());
      if(expected.payment.shopId!==merchant.shopId||expected.payment.isTest!==merchant.isTest)throw new YooKassaBoundaryError('YooKassa original merchant binding does not match');
      return budget?readKnown(expected,budget):transport.withYooKassaRequestBudget(shared=>readKnown(expected,shared));
    },
  };
}
