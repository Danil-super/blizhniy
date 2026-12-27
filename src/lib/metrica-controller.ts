import type { MetricaPage } from './metrica-page';

export type MetricaCommand = (id: number, method: 'init' | 'hit' | 'destruct', value?: unknown, options?: unknown) => void;
// viewKey distinguishes navigation between aggregated cards. It stays in memory and is never sent to ym.
export type MetricaSnapshot = { consent: boolean; replay?: boolean; page: MetricaPage | null; viewKey: string };
export const metricaInitOptions = Object.freeze({
  defer: true, webvisor: false, clickmap: false, trackLinks: false, trackHash: false,
  ecommerce: false, disableYtm: true, disableWebsocket: true, sendTitle: false, accurateTrackBounce: false,
});

/** Reads current consent and route again after loading; never buffers old page views. */
export function createMetricaController(id: number, dependencies: {
  load: () => Promise<MetricaCommand>; snapshot: () => MetricaSnapshot;
}) {
  let command: MetricaCommand | undefined;
  let loading = false, failed = false, disposed = false, initialized = false;
  let recording = false;
  let lastUrl: string | null = null;
  let lastViewKey: string | null = null;

  function stop(resetView = true) {
    if (resetView) { lastUrl = null; lastViewKey = null; }
    recording = false;
    if (!initialized) return;
    initialized = false;
    try { command?.(id, 'destruct'); } catch { failed = true; }
  }
  function refresh() {
    if (disposed) return;
    const state = dependencies.snapshot();
    if (!state.consent || !state.page) { stop(); return; }
    if (failed) return;
    if (!command) {
      if (loading) return;
      loading = true;
      // Deferred invocation makes repeated refresh/mount harmless and contains loader errors.
      Promise.resolve().then(() => {
        const current = dependencies.snapshot();
        if (disposed || !current.consent || !current.page) return undefined;
        return dependencies.load();
      }).then(loaded => {
        loading = false;
        if (!loaded) return;
        command = loaded;
        refresh();
      }, () => { loading = false; failed = true; });
      return;
    }
    try {
      const replay = state.replay === true;
      if (initialized && recording !== replay) stop(false);
      if (failed) return;
      if (!initialized) {
        recording = replay;
        initialized = true;
        // The SDK requests settings at init even with defer and reads the document URL unless overridden.
        command(id, 'init', { ...metricaInitOptions,
          ...(replay ? { webvisor: true, clickmap: true, disableFormAnalytics: true } : {}),
          url: state.page.url, referrer: state.page.referer || state.page.url });
      }
      const latest = dependencies.snapshot();
      if (disposed || !latest.consent || !latest.page || (latest.replay === true) !== recording) { stop(); return; }
      if (latest.viewKey === lastViewKey) return;
      const previous = lastUrl;
      lastUrl = latest.page.url;
      lastViewKey = latest.viewKey;
      // A blank referrer falls back to document.referrer. The SDK omits a same-URL referrer.
      command(id, 'hit', latest.page.url, { referer: previous ?? (latest.page.referer || latest.page.url), title: latest.page.title });
    } catch { failed = true; stop(); }
  }
  return { refresh, stopReplay() { if (recording) stop(false); }, dispose() { disposed = true; stop(); } };
}
