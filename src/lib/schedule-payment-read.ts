// A payer may leave for a banking app during a long polling interval.
// Consume the scheduled read early without starting another polling chain.
export function schedulePaymentRead(read: () => void, delay: number) {
  const started = performance.now();
  const timer = setTimeout(run, delay);
  function cancel() {
    clearTimeout(timer);
    globalThis.document?.removeEventListener('visibilitychange', onVisibility);
  }
  function run() {
    cancel();
    read();
  }
  function onVisibility() {
    if (document.visibilityState === 'visible' && performance.now() - started >= 1000) run();
  }
  globalThis.document?.addEventListener('visibilitychange', onVisibility);
  return cancel;
}
