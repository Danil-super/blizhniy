import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url)('../scripts/local-primary-modules.cjs').loadLocalPrimaryModule;
const { createAdminAccountExportHandler } = load('admin-account-export-http');
const origin = 'https://example.test';
const admin = 'ad0545ab-36ca-4a21-9921-c8762d47bc3d';
const different = 'ad0545ab-36ca-4a21-9921-c8762d47bc3a';
const token = 'a'.repeat(64);
const credential = { id: 'test_key', rawId: 'test_key', type: 'public-key', response: {
  clientDataJSON: 'fixture', authenticatorData: 'fixture', signature: 'fixture',
} };
const input = { action: 'prepare', expectedAdminId: admin, caseId: 'REVIEW_001', credential };

function request(body = input, headers = {}) {
  return new Request(origin + '/api/admin/account-export', {
    method: 'POST',
    headers: {
      host: new URL(origin).host, origin, 'x-blizhniy-request': '1',
      'x-real-ip': '127.0.0.1', 'content-type': 'application/json',
      cookie: '__Host-blizhniy_session=' + token, ...headers,
    },
    body: JSON.stringify(body),
  });
}

test('the active administrator can approve only the case and their own session', async () => {
  const calls = [];
  const handle = createAdminAccountExportHandler({ origin }, () => ({
    allow: async () => true,
    resolve: async () => ({ id: admin, role: 'admin' }),
  }), async (caseId, operatorToken, assertion) => {
    assert.equal(assertion.id, credential.id);
    calls.push({ caseId, operatorToken });
  });
  const response = await handle(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { status: 'prepared' });
  assert.deepEqual(calls, [{ caseId: input.caseId, operatorToken: token }]);
});

test('invalid cases, other roles, old identities and cross-origin requests never reach preparation', async () => {
  let principal = { id: admin, role: 'user' };
  let allowed = true;
  const handle = createAdminAccountExportHandler({ origin }, () => ({
    allow: async () => allowed,
    resolve: async () => principal,
  }), () => assert.fail('The operator was invoked'));

  assert.equal((await handle(request())).status, 403);
  principal = { id: different, role: 'admin' };
  assert.equal((await handle(request())).status, 409);
  assert.equal((await handle(request({ ...input, ownerId: different }))).status, 422);
  assert.equal((await handle(request({ ...input, caseId: 'case/../other' }))).status, 422);
  assert.equal((await handle(request(input, { origin: 'https://outside.test' }))).status, 403);
  assert.equal((await handle(request(input, { cookie: '' }))).status, 401);
  allowed = false;
  assert.equal((await handle(request())).status, 429);
});

test('a preparation error returns no internal metadata or session', async () => {
  const handle = createAdminAccountExportHandler({ origin }, () => ({
    allow: async () => true,
    resolve: async () => ({ id: admin, role: 'admin' }),
  }), async () => { throw Error('Private failure ' + token); });
  const response = await handle(request());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: { code: 'EXPORT_UNAVAILABLE' } });
});

test('archive options and preparation have separate input and response contracts', async () => {
  const calls = [];
  const handle = createAdminAccountExportHandler({ origin }, () => ({
    allow: async () => true,
    resolve: async () => ({ id: admin, role: 'admin' }),
  }), async (...incoming) => {
    calls.push(incoming);
    return { options: { challenge: 'a'.repeat(43) } };
  });
  const options = { action: 'options', caseId: input.caseId, expectedAdminId: admin };
  assert.equal((await handle(request({ ...input, credential: undefined }))).status, 422);
  assert.equal((await handle(request({ ...options, reviewDigest: 'a'.repeat(64) }))).status, 422);
  assert.equal((await handle(request({ ...input, credential: { ...credential, rawId: 'wrong' } }))).status, 422);
  assert.equal(calls.length, 0);
  const response = await handle(request(options));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { options: { challenge: 'a'.repeat(43) } });
  assert.deepEqual(calls[0], [input.caseId, token]);
  assert.equal((await handle(request(input))).status, 200);
  assert.equal(calls[1][0], input.caseId);
  assert.equal(calls[1][1], token);
  assert.equal(calls[1][2].id, credential.id);
  assert.equal(calls[1][2].response.signature, credential.response.signature);
});

test('a throttled export gives a retry window before any access to the case', async () => {
  const handle = createAdminAccountExportHandler({ origin }, () => ({
    allow: async () => false,
    resolve: async () => assert.fail('Unexpected session lookup'),
  }), async () => assert.fail('Unexpected export'));
  const response = await handle(request());
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: { code: 'RATE_LIMITED' } });
  const seconds = Number(response.headers.get('retry-after'));
  assert.ok(Number.isInteger(seconds) && seconds >= 1 && seconds <= 900);
});
