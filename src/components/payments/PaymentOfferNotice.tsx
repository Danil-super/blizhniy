export function PaymentOfferNotice(){
 return <p className="text-sm text-slate-800">
  <span>Без списания денег</span>. Переходя к оплате, принимаю условия{' '}
  <a className="font-semibold hover:underline" href="/legal/offer" target="_blank" rel="noopener noreferrer">публичной оферты</a>.
 </p>;
}
