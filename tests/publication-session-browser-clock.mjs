// Move the browser's session clock without waiting for the real freshness interval.
export function focusAfterPublicationInterval(page, elapsed = 61000) {
 return page.evaluate(milliseconds => {
  const now = Date.now.bind(Date);
  Date.now = () => now() + milliseconds;
  window.dispatchEvent(new Event('focus'));
 }, elapsed);
}
