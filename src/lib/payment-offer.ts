// SHA-256 of JSON.stringify([title, edition, body]) from legalDocuments.offer.
// Checked against the published text in tests/payment-offer.test.mjs.
export const paymentOfferHash='c94111f537924af1b9c1bec9ccf30b5be71545847f87d56b3fb461436a56a475';
export const paymentOfferHeader='X-Blizhniy-Payment-Offer';
export const offerChangedMessage='Условия оплаты изменились. Обновите страницу и ознакомьтесь с новой офертой.';

export function paymentOfferHeaders(body:unknown):Record<string,string>{
 return body&&typeof body==='object'&&'action' in body&&body.action==='dispatch'
  ?{[paymentOfferHeader]:paymentOfferHash}:{};
}

export function paymentOfferRequired(){
 const mode=process.env.BLIZHNIY_PAYMENT_OFFER;
 if(mode===undefined||mode==='disabled')return false;
 if(mode==='required')return true;
 throw Error('Invalid payment offer mode');
}

export function paymentOfferChanged(error:unknown){
 return error instanceof Error&&'code' in error&&error.code==='OFFER_CHANGED';
}
