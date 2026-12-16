const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const root = resolve(__dirname, '..');
const uuid = '11111111-1111-4111-8111-111111111111';
const uuidV8 = '11111111-1111-8111-8111-111111111111';
function harness({ storedViews = 57, failed = false, backend = "legacy", enabled = false, statuses = [] } = {}) {
  let effect;
  const storage = new Map();
  const calls = [], events = [];
  let authReads = 0;
  const browserWindow = {
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    dispatchEvent: event => events.push({ type: event.type, detail: event.detail }),
  };
  function load(path, dependencies = {}) {
    const module = { exports: {} };
    const source = ts.transpileModule(readFileSync(resolve(root, path), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    vm.runInNewContext(source, { module, exports: module.exports, console, Promise, Event, CustomEvent, process: { env: { BLIZHNIY_AUTH_MODE: backend } },
      window: browserWindow, document: { querySelector: selector => ({
        getAttribute: () => selector.includes("auth-backend") ? backend : (enabled ? "enabled" : "disabled"),
      }) }, navigator: {}, AbortSignal,
      require: id => { assert.ok(Object.hasOwn(dependencies, id), 'Unexpected dependency: ' + id); return dependencies[id]; },
      fetch: async (url, request) => { calls.push({ url, request }); return { status: statuses.shift() ?? (failed ? 503 : 200), ok: !failed, json: async () => ({ views: storedViews }) }; },
    });
    return module.exports;
  }
  const views = load('src/lib/listing-views.ts');
  const tracker = load('src/components/listings/ListingViewTracker.tsx', {
    react: { useEffect: callback => { effect = callback; } },
    '@/lib/supabase-browser': { getSupabaseBrowserClient: () => ({ auth: { getSession: async () => {
      authReads++; return { data: { session: { access_token: 'synthetic-origin-token' } } };
    } } }) },
    '@/lib/listing-views': views,
  });
  async function mount(listingId) {
    tracker.ListingViewTracker({ listingId, initialViews: 10 });
    const cleanup = effect();
    for (let i = 0; i < 30; i++) await Promise.resolve();
    return cleanup;
  }
  return { mount, load, calls, events, views, authReads: () => authReads };
}

for (const listingId of [`work-vacancy-${uuid}`, `work-request-${uuid}`, `work-specialist-${uuid}`, 'demo-listing-1']) {
  test(`non-listing identity ${listingId.split('-').slice(0, 2).join('-')} stays local without Auth or invalid API requests`, async () => {
    const h = harness();
    const cleanup = await h.mount(listingId);
    assert.deepEqual(h.calls, []);
    assert.equal(h.authReads(), 0);
    assert.equal(h.views.getListingExtraViews(listingId), 1);
    assert.equal(h.events.at(-1).detail.views, 11);
    cleanup();
    const second = await h.mount(listingId);
    assert.equal(h.views.getListingExtraViews(listingId), 1, 'Browser-local visit remains once per identity');
    second();
  });
}

test('persisted listing UUID retains ordinary server view count and captured bearer', async () => {
  const h = harness();
  const cleanup = await h.mount(uuid);
  assert.equal(h.authReads(), 1);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].url, `/api/listings/${uuid}/views`);
  assert.equal(h.calls[0].request.method, 'POST');
  assert.equal(h.calls[0].request.headers.Authorization, 'Bearer synthetic-origin-token');
  assert.equal(h.events.at(-1).detail.views, 57);
  assert.equal(h.views.getListingExtraViews(uuid), 0);
  cleanup();
});

test('unavailable persisted count keeps existing browser-local fallback', async () => {
  const h = harness({ failed: true });
  const cleanup = await h.mount(uuid);
  assert.equal(h.calls.length, 1);
  assert.equal(h.events.at(-1).detail.views, 11);
  cleanup();
});

test('primary listing keeps the confirmed count when tracking is disabled or the write fails', async () => {
  for (const enabled of [false, true]) {
    const h = harness({ backend: 'postgres', enabled, failed: true });
    await h.mount(uuid);
    assert.equal(h.authReads(), 0);
    assert.equal(h.calls.length, enabled ? 1 : 0);
    assert.equal(h.views.getListingExtraViews(uuid), 0);
    assert.deepEqual(h.events, []);
  }
});

test('primary listing returns the guest cookie once and accepts only a confirmed numeric count', async () => {
  for (const [statuses, storedViews, expected] of [
    [[202, 200], 12, [12]], [[202, 202], 0, []], [[200], null, []], [[200], -1, []],
  ]) {
    const requests = statuses.length;
    const h = harness({ backend: 'postgres', enabled: true, statuses, storedViews });
    await h.mount(uuid);
    assert.equal(h.calls.length, requests);
    assert.equal(h.authReads(), 0);
    for (const {request} of h.calls) {
      assert.equal(request.credentials, 'same-origin');
      assert.equal(request.headers.Authorization, undefined);
      assert.equal(request.headers['X-Blizhniy-Request'], '1');
    }
    assert.deepEqual(h.events.map(e => e.detail.views), expected);
  }
});

test('a production UUIDv8 listing uses the Postgres count and skips local storage', async () => {
  const h = harness({ backend: 'postgres', enabled: true, statuses: [202, 200], storedViews: 2 });
  await h.mount(uuidV8);
  assert.deepEqual(h.calls.map(call => call.url), Array(2).fill(`/api/listings/${uuidV8}/views`));
  assert.equal(h.authReads(), 0);
  assert.equal(h.views.getListingExtraViews(uuidV8), 0);
  assert.equal(h.events.at(-1).detail.views, 2);

  const legacy = harness();
  await legacy.mount(uuidV8);
  assert.deepEqual(legacy.calls, []);
});

test('the views route admits UUIDv8 for Postgres and rejects malformed and legacy UUIDv8 values', async () => {
  for (const [backend, id, expected] of [
    ['postgres', uuid, 202], ['postgres', uuidV8, 202],
    ['postgres', uuidV8.replace('-8111-1111', '-0111-1111'), 400],
    ['postgres', 'work-request-'+uuid, 400], ['legacy', uuidV8, 400],
  ]) {
    const h = harness({ backend });
    const { POST } = h.load('src/app/api/listings/[listingId]/views/route.ts', {
      '@/lib/listing-views': h.views,
      '@/lib/primary-listing-view': { handlePrimaryListingView: (_request, listingId) => {
        assert.equal(listingId, id);
        return Response.json({ cookieRequired: true }, { status: 202 });
      } },
      'next/server': { NextResponse: Response },
      '@/lib/listing-store': {},
      '@/lib/server-auth': {},
      '@/lib/supabase-rest': { isUuid: value => value === uuid },
    });
    assert.equal((await POST(new Request('https://example.invalid'), { params: Promise.resolve({ listingId: id }) })).status, expected);
  }
});

test('production work details record a typed view through the UUID route without local totals',async()=>{
 for(const [key,kind] of [['vacancy','vacancy'],['request','workRequest'],['specialist','specialist']]){
  const h=harness({backend:'postgres',enabled:true,storedViews:undefined,statuses:[202,204]});
  await h.mount('work-'+key+'-'+uuidV8);
  assert.equal(h.calls.length,2);
  for(const {url,request} of h.calls){
   assert.equal(url,'/api/listings/'+uuidV8+'/views');
   assert.deepEqual(JSON.parse(request.body),{kind});
  }
  assert.equal(h.authReads(),0);
  assert.deepEqual(h.events,[]);
 }
});
