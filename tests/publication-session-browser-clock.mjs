// Simulate a connection recovery after the expected session interval.
export function recheckAfterPublicationInterval(page, elapsed = 61000) {
 return page.evaluate(milliseconds => {
  const now = Date.now.bind(Date);
  Date.now = () => now() + milliseconds;
  window.dispatchEvent(new Event('online'));
 }, elapsed);
}
