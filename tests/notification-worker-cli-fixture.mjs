import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const entry = pathToFileURL(process.argv[1]).href;
const fixture = {
  '../src/lib/postgres.ts': "export const createPostgresDatabase = () => ({ async query(sql) { if (!sql.includes('has_function_privilege')) throw new Error('Unexpected SQL'); return { rows: [{ ready: process.env.TEST_DB_UNAVAILABLE !== '1' }] }; }, async close() {} });",
  '../src/lib/timeweb-mail.ts': "export const createTimewebMailer = () => ({ async verify() {}, async send() { throw new Error('Unexpected email'); } });",
  '../src/lib/push-web-transport.ts': "export const createWebPushTransport = () => async () => { throw new Error('Unexpected Push'); };",
  '../src/lib/business-email-worker.ts': 'export const runBusinessEmailBatch = async (_db, _mailer, _signal, targetId) => ({ fixtureDelivery: true, fixtureTarget: targetId });',
  '../src/lib/push-delivery-worker.ts': 'export const runPushDeliveryBatch = async (_db, _send, _signal, targetId) => ({ fixtureDelivery: true, fixtureTarget: targetId });',
};

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && Object.hasOwn(fixture, specifier)) {
      return next('data:text/javascript,' + encodeURIComponent(fixture[specifier]), context);
    }
    return next(specifier, context);
  },
});
