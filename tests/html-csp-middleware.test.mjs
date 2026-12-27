import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { NextRequest, NextResponse } = require('next/server');
const { unstable_doesMiddlewareMatch } = require('next/experimental/testing/server');
const { loadLocalPrimaryModule } = require('../scripts/local-primary-modules.cjs');
const exports = {};
const javascript = ts.transpileModule(readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('require', 'exports', javascript)(specifier => {
  if (specifier === 'next/server') return require(specifier);
  if (specifier.startsWith('./lib/')) return loadLocalPrimaryModule(specifier.slice('./lib/'.length));
  throw new Error(`Unexpected middleware dependency: ${specifier}`);
}, exports);
const { middleware, config } = exports;

// Node runs this file in its own process. Keep environment changes scoped to
// sequential tests, including assertion failures, without touching local .env.
async function withEnvironment(settings, run) {
  const selected = { NODE_ENV: 'production', BLIZHNIY_AUTH_MODE: 'postgres', BLIZHNIY_CSP_MODE: undefined,
    BLIZHNIY_HTML_ISOLATION: undefined, NEXT_PUBLIC_2GIS_API_KEY: undefined, NEXT_PUBLIC_SUPABASE_URL: undefined,
    BLIZHNIY_YANDEX_METRICA_ID: undefined, ...settings };
  const original = new Map(Object.keys(selected).map(key => [key, process.env[key]]));
  try {
    for (const [key, value] of Object.entries(selected)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    return await run();
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function request(path = '/', headers = {}) {
  return new NextRequest(new URL(path, 'https://app.example.invalid'), { headers });
}

function forwarded(response, name) {
  return response.headers.get(`x-middleware-request-${name}`);
}

function assertNextPolicy(response, header) {
  assert.ok(response instanceof NextResponse);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-middleware-next'), '1');
  const nonce = forwarded(response, 'x-nonce');
  assert.match(nonce, /^[A-Za-z0-9+/]{32}$/);
  assert.equal(Buffer.from(nonce, 'base64').length, 24);
  const policy = response.headers.get(header);
  assert.ok(policy);
  assert.equal(forwarded(response, 'content-security-policy'), policy);
  assert.ok(policy.includes(`'nonce-${nonce}'`));
  const overridden = response.headers.get('x-middleware-override-headers').split(',');
  assert.ok(overridden.includes('x-nonce'));
  assert.ok(overridden.includes('content-security-policy'));
  assert.equal(forwarded(response, 'content-security-policy-report-only'), null);
  assert.equal(response.headers.get('x-nonce'), null);
  assert.match(response.headers.get('cache-control'), /private/);
  assert.match(response.headers.get('cache-control'), /\bno-cache\b/);
  assert.match(response.headers.get('cache-control'), /\bmust-revalidate\b/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return { nonce, policy };
}

test('production defaults to report-only while Next receives a nonce-bearing rendering policy', { concurrency: false }, async () => {
  await withEnvironment({}, () => {
    const response = middleware(request('/katalog'));
    const { policy } = assertNextPolicy(response, 'content-security-policy-report-only');
    assert.equal(response.headers.get('content-security-policy'), null);
    assert.ok(policy.includes("'strict-dynamic'"));
    const script = policy.split(';').find(value => value.trim().startsWith('script-src '));
    assert.ok(!script.includes('unsafe-inline'));
    assert.ok(!script.includes('unsafe-eval'));
  });
});

test('explicit enforce uses the same nonce and policy for renderer and browser', { concurrency: false }, async () => {
  await withEnvironment({ BLIZHNIY_CSP_MODE: 'enforce' }, () => {
    const response = middleware(request('/kabinet'));
    assertNextPolicy(response, 'content-security-policy');
    assert.equal(response.headers.get('content-security-policy-report-only'), null);
  });
});

test('HTML and Flight responses restrict resource consumption to the same origin', { concurrency: false }, async () => {
  await withEnvironment({ BLIZHNIY_CSP_MODE: 'enforce' }, () => {
    for (const headers of [{}, { rsc: '1' }]) {
      const response = middleware(request('/kabinet', headers));
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(response.headers.get('cross-origin-embedder-policy'), null);
      assert.equal(response.headers.get('cross-origin-opener-policy'), null);
    }
  });
});

test('the explicit production isolation profile protects documents and Next.js navigation', { concurrency: false }, async () => {
  await withEnvironment({ BLIZHNIY_CSP_MODE: 'enforce', BLIZHNIY_HTML_ISOLATION: 'enforce' }, () => {
    for (const headers of [{}, { rsc: '1' }]) {
      const response = middleware(request('/auth', headers));
      const { policy } = assertNextPolicy(response, 'content-security-policy');
      assert.ok(policy.includes('frame-src https://challenges.cloudflare.com'));
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
      assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
    }
  });
});

test('the isolation profile refuses unknown modes and unverified combinations', { concurrency: false }, async () => {
  const settings = { BLIZHNIY_CSP_MODE: 'enforce', BLIZHNIY_HTML_ISOLATION: 'enforce' };
  for (const extra of [
    { BLIZHNIY_HTML_ISOLATION: 'unknown' }, { BLIZHNIY_CSP_MODE: 'report-only' },
    { NODE_ENV: 'development' }, { BLIZHNIY_AUTH_MODE: 'local' },
    { NEXT_PUBLIC_2GIS_API_KEY: 'synthetic-map-key' },
  ]) {
    await withEnvironment({ ...settings, ...extra }, () => {
      const response = middleware(request('/auth'));
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    });
  }
});

test('valid runtime Metrica IDs enable only exact analytics origins without changing nonce or CSP mode', { concurrency: false }, async () => {
  for (const mode of ['report-only', 'enforce']) {
    await withEnvironment({ BLIZHNIY_CSP_MODE: mode, BLIZHNIY_YANDEX_METRICA_ID: ' 135790246 ' }, () => {
      const header = mode === 'enforce' ? 'content-security-policy' : 'content-security-policy-report-only';
      const response = middleware(request('/katalog', { 'x-nonce': 'client-selected' }));
      const { policy } = assertNextPolicy(response, header);
      const opposite = mode === 'enforce' ? 'content-security-policy-report-only' : 'content-security-policy';
      assert.equal(response.headers.get(opposite), null);
      const directives = policy.split(';').map(value => value.trim().split(/\s+/));
      for (const [name, ...sources] of directives) {
        assert.equal(new Set(sources).has('https://mc.yandex.ru'), ['script-src', 'img-src', 'connect-src'].includes(name));
        assert.ok(!sources.includes('https:'));
        assert.ok(!sources.includes('https://*.yandex.ru'));
        assert.ok(!sources.includes("'unsafe-eval'"));
      }
      assert.doesNotMatch(policy, /client-selected|webvisor|yastatic|135790246/);
      assert.ok(policy.includes("frame-ancestors 'self'"));
      assert.ok(policy.includes("script-src-attr 'none'"));
    });
  }
});

test('missing or malformed Metrica IDs leave HTML working with no analytics permissions', { concurrency: false }, async () => {
  for (const id of [undefined, '', '0', '-1', '1.5', '9007199254740992', 'https://mc.yandex.ru', '135790246;script-src *']) {
    await withEnvironment({ BLIZHNIY_CSP_MODE: 'enforce', BLIZHNIY_YANDEX_METRICA_ID: id }, () => {
      const { policy } = assertNextPolicy(middleware(request('/auth')), 'content-security-policy');
      assert.doesNotMatch(policy, /yandex|webvisor|yastatic/);
    });
  }
});

test('SSR, Flight and prefetch requests replace every caller-selected policy and nonce', { concurrency: false }, async () => {
  await withEnvironment({}, () => {
    const nonces = new Set();
    for (const headers of [{}, { rsc: '1', 'next-router-state-tree': 'synthetic-tree' },
      { 'next-router-prefetch': '1', purpose: 'prefetch', 'sec-purpose': 'prefetch' }]) {
      const incoming = request('/katalog?_rsc=synthetic', { ...headers, 'x-nonce': 'client-selected',
        'content-security-policy': "default-src *; script-src 'unsafe-inline'",
        'content-security-policy-report-only': 'default-src *' });
      const response = middleware(incoming);
      const { nonce, policy } = assertNextPolicy(response, 'content-security-policy-report-only');
      nonces.add(nonce);
      assert.ok(!policy.includes('client-selected'));
      assert.equal(response.headers.get('content-security-policy'), null);
      assert.equal(incoming.headers.get('x-nonce'), 'client-selected');
    }
    assert.equal(nonces.size, 3);
  });
});

test('each middleware invocation creates a fresh 192-bit nonce', { concurrency: false }, async () => {
  await withEnvironment({ BLIZHNIY_CSP_MODE: 'enforce' }, () => {
    const nonces = new Set();
    for (let index = 0; index < 64; index += 1) {
      nonces.add(assertNextPolicy(middleware(request('/')), 'content-security-policy').nonce);
    }
    assert.equal(nonces.size, 64);
  });
});

test('primary backend never grants legacy access even when stale legacy configuration is invalid', { concurrency: false }, async () => {
  for (const origin of ['https://legacy.example.invalid', 'http://legacy.example.invalid', 'not a URL']) {
    await withEnvironment({ NEXT_PUBLIC_SUPABASE_URL: origin }, () => {
      const { policy } = assertNextPolicy(middleware(request()), 'content-security-policy-report-only');
      assert.ok(!policy.includes('legacy.example.invalid'));
      assert.ok(!policy.includes('supabase'));
    });
  }
});

test('selected legacy backend adds only the configured canonical HTTPS and WSS origin', { concurrency: false }, async () => {
  for (const authMode of [undefined, 'local']) {
    await withEnvironment({ BLIZHNIY_AUTH_MODE: authMode, NEXT_PUBLIC_SUPABASE_URL: 'https://legacy.example.invalid' }, () => {
      const { nonce, policy } = assertNextPolicy(middleware(request()), 'content-security-policy-report-only');
      const legacy = 'https://legacy.example.invalid';
      const realtime = 'wss://legacy.example.invalid';
      const challenge = 'https://challenges.cloudflare.com';
      const maps = ['https://*.2gis.com', 'https://*.2gis.ru'];
      const expected = new Map([
        ['connect-src', ["'self'", challenge, ...maps, legacy, realtime]],
        ['img-src', ["'self'", 'data:', 'blob:', ...maps, legacy]],
        ['script-src', ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", challenge, 'https://mapgl.2gis.com']],
        ['frame-src', [challenge]],
      ]);
      const seen = new Set();
      for (const directive of policy.split(';')) {
        const [name, ...sources] = directive.trim().split(/\s+/);
        assert.ok(!seen.has(name), `duplicate directive: ${name}`);
        seen.add(name);
        if (expected.has(name)) {
          assert.deepEqual(sources.sort(), expected.get(name).sort(), name);
        } else {
          assert.ok(sources.every(source => source !== legacy && source !== realtime), name);
        }
      }
      for (const name of expected.keys()) assert.ok(seen.has(name), name);
    });
  }
});

test('unknown mode and unsafe selected legacy configuration fail closed without caching', { concurrency: false }, async () => {
  const invalid = ['', 'off', 'Enforce', "enforce; default-src *"].map(mode => ({ BLIZHNIY_CSP_MODE: mode }));
  invalid.push(...['http://legacy.example.invalid', 'https://legacy.example.invalid/path',
    'https://user:password@legacy.example.invalid', 'https://legacy.example.invalid?query=1',
    "https://legacy.example.invalid';script-src *"].map(origin => ({ BLIZHNIY_AUTH_MODE: 'local', NEXT_PUBLIC_SUPABASE_URL: origin })));
  for (const settings of invalid) {
    await withEnvironment(settings, async () => {
      const response = middleware(request('/kabinet'));
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
      assert.equal(response.headers.get('content-security-policy-report-only'), null);
      assert.equal(response.headers.get('x-middleware-next'), null);
      assert.equal(response.headers.get('x-middleware-override-headers'), null);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal(await response.text(), 'Page security configuration unavailable');
    });
  }
});

test('request authentication context is preserved for downstream guards without new browser response headers', { concurrency: false }, async () => {
  await withEnvironment({}, () => {
    const response = middleware(request('/kabinet', { cookie: 'synthetic-session=value',
      authorization: 'Bearer synthetic-token', 'x-csrf-token': 'synthetic-csrf' }));
    assertNextPolicy(response, 'content-security-policy-report-only');
    for (const [name, value] of [['cookie', 'synthetic-session=value'], ['authorization', 'Bearer synthetic-token'],
      ['x-csrf-token', 'synthetic-csrf']]) {
      // x-middleware-request-* is Next's internal request forwarding protocol.
      assert.equal(forwarded(response, name), value);
      assert.equal(response.headers.get(name), null);
    }
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('location'), null);
  });
});

test('Next matcher protects HTML and Flight including prefetch, unknown extensions and normalized paths', () => {
  for (const path of ['/', '/katalog', '/kabinet', '/not-found', '/unknown.foo', '/apiary',
    '/catalog.json', '/api/../kabinet', '/api/%2e%2e/kabinet', '/images/../kabinet']) {
    const incoming = request(path);
    for (const headers of [{}, { 'next-router-prefetch': '1', purpose: 'prefetch' }, { rsc: '1' }]) {
      assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: incoming.url, headers }), true, path);
    }
  }
});

test('Next matcher excludes API, immutable assets and metadata without an extension-wide bypass', () => {
  for (const path of ['/api', '/api/health', '/api/csp-report', '/api/../api/health',
    '/_next/static/chunks/app.js', '/_next/image?url=%2Fimages%2Fphoto.webp&w=256&q=75',
    '/images/categories/home-dacha.webp', '/fonts/primary.woff2', '/assets/animation.json',
    '/favicon.ico', '/robots.txt', '/sitemap.xml', '/sitemap-1.xml', '/icon.svg', '/icon.png', '/apple-icon.png']) {
    assert.equal(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: request(path).url }), false, path);
  }
});

test('only canonical release assets can pass through to Next image optimization', () => {
  const path = source => `/_next/image?url=${encodeURIComponent(source)}&w=256&q=75`;
  const matches = incoming => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: incoming.url });
  for (const source of ['/images/categories/home-dacha.webp', '/_next/static/media/logo.123abc.webp', '/brand/message.jpg', '/brand/phone.jpg', '/policy/no-tattoo.png']) {
    assert.equal(matches(request(path(source))), false, source);
  }
  for (const url of ['/_next/image', path('/api/health'), path('/robots.txt'), path('/images/photo.webp?v=1'), path('/images/photo.webp\n'), path('/other/photo.webp')]) {
    const incoming = request(url);
    assert.equal(matches(incoming), true, url);
    const response = middleware(incoming);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('document prefetch hints cannot force the renderer into an incomplete Flight tree', { concurrency: false }, async () => {
  await withEnvironment({}, () => {
    const hints = { 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/synthetic', purpose: 'prefetch' };
    const document = middleware(request('/', hints));
    assertNextPolicy(document, 'content-security-policy-report-only');
    assert.equal(forwarded(document, 'next-router-prefetch'), null);
    assert.equal(forwarded(document, 'next-router-segment-prefetch'), null);
    assert.equal(forwarded(document, 'purpose'), 'prefetch');
    const flight = middleware(request('/', { ...hints, rsc: '1' }));
    assert.equal(forwarded(flight, 'rsc'), '1');
    assert.equal(forwarded(flight, 'next-router-prefetch'), '1');
    assert.equal(forwarded(flight, 'next-router-segment-prefetch'), '/synthetic');
  });
});

test('only approved main-counter landings allow the HTTPS Metrica map viewer',async()=>{
 await withEnvironment({BLIZHNIY_CSP_MODE:'enforce',BLIZHNIY_YANDEX_METRICA_ID:'114694821'},()=>{
  const signedIn=middleware(request('/',{cookie:'__Host-blizhniy_session=opaque'}));
  assert.doesNotMatch(signedIn.headers.get('content-security-policy'),/https:\/\/metrika\.yandex/);
  for(const path of ['/','/katalog/avto','/rabota','/o-proekte','/auth','/admin','/cabinet','/oplata','/razmestit','/obyavleniya?q=private','/obyavlenie/123']){
   const {policy}=assertNextPolicy(middleware(request(path)),'content-security-policy');
   const allowed=['/','/katalog/avto','/rabota','/o-proekte'].includes(path);
   assert.equal(policy.includes("frame-ancestors 'self' https://metrika.yandex.ru"),allowed,path);
   assert.equal(policy.includes('frame-src https://challenges.cloudflare.com blob: https://mc.yandex.ru'),allowed,path);
   assert.doesNotMatch(policy,/https:\/\/\*\.yandex|unsafe-eval/);
  }
 });
});

test('signed-in public pages support recording without exposing the page to framing',async()=>{
 await withEnvironment({BLIZHNIY_CSP_MODE:'enforce',BLIZHNIY_YANDEX_METRICA_ID:'114694821'},()=>{
  for(const path of ['/','/o-proekte','/katalog/transport','/rabota','/admin','/cabinet','/auth','/oplata/123','/razmestit','/?q=private']){
   const headers={cookie:'__Host-blizhniy_session=opaque'};
   const {policy}=assertNextPolicy(middleware(request(path,headers)),'content-security-policy');
   assert.match(policy,/frame-ancestors 'self';/);
   assert.equal(policy.includes('frame-src https://challenges.cloudflare.com blob: https://mc.yandex.ru'),
    ['/','/o-proekte','/katalog/transport','/rabota'].includes(path),path);
   const flight=middleware(request(path,{...headers,rsc:'1'}));
   assert.doesNotMatch(flight.headers.get('content-security-policy'),/frame-src [^;]*mc\.yandex/);
  }
 });
});
