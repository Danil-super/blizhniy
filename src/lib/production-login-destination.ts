const paymentReturn = /^\/oplata\/[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}(?:\?(?:type=application|resume=1|type=(?:vacancy|workRequest|specialist)(?:&resume=1)?))?$/;
// The public vacancy application card emits this exact same-site path.
const vacancyReturn = /^\/vakansiya\/[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/;

export function productionLoginDestination(search: string): string | null {
  const destinations = new URLSearchParams(search).getAll("returnTo");
  if (destinations.length !== 1) return null;
  const destination = destinations[0];
  return paymentReturn.test(destination) || vacancyReturn.test(destination) ? destination : null;
}
