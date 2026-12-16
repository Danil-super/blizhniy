// A payer may leave for a banking app during a long polling interval.
// Consume the scheduled read early without starting another polling chain.
export function schedulePaymentRead(read: () => void, delay: number) {
  const started = performance.now();
  let due = false;
  const timer = setTimeout(() => {
    // Keep this check for the return from the bank, even if the tab stays
    // hidden longer than the entire polling window.
    due = true;
    if (globalThis.document?.visibilityState !== 'hidden') run();
  }, delay);
  function cancel() {
    clearTimeout(timer);
    globalThis.document?.removeEventListener('visibilitychange', onVisibility);
  }
  function run() {
    cancel();
    read();
  }
  function onVisibility() {
    if (document.visibilityState === 'visible' && (due || performance.now() - started >= 1000)) run();
  }
  globalThis.document?.addEventListener('visibilitychange', onVisibility);
  return cancel;
}
