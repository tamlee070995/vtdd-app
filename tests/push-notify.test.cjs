const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const load = require('../scripts/pmh-runtime-loader.cjs');
// web-push luôn gởi qua https; trong kiểm thử chuyển sang máy chủ http cục bộ.
const https = require('node:https');
https.request = (options, callback) => http.request({ ...options, protocol: 'http:', agent: undefined }, callback);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vtdd-push-'));
process.env.VTDD_PORTAL_STATS_DB = path.join(dir, 'stats.sqlite');
const push = load('lib/push-notify.ts');
const db = load('lib/portal-stats-db.ts');

function fakeSubscription(endpoint) {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
}

test('VAPID keys are generated once and kept', () => {
  const first = push.vapidPublicKey();
  assert.equal(push.vapidPublicKey(), first);
  assert.ok(first.length > 80);
});
test('subscriptions are validated and topics are stored per device', () => {
  assert.equal(push.isValidSubscription({ endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } }), false);
  assert.equal(push.isValidSubscription(fakeSubscription('https://push.example/1')), true);
  push.savePushSubscription(fakeSubscription('https://push.example/1'), ['price'], null);
  assert.deepEqual(push.readPushSubscription('https://push.example/1'), { topics: ['price'], pmh: false });
  assert.equal(push.pushSubscriptionActor('https://push.example/1'), null);
  push.savePushSubscription(fakeSubscription('https://push.example/1'), ['pmh', 'price'], 'NV009');
  assert.equal(push.pushSubscriptionActor('https://push.example/1'), 'NV009');
  push.deletePushSubscription('https://push.example/1');
  assert.equal(push.readPushSubscription('https://push.example/1'), null);
});
test('PMH results go only to the owner, carry no IMEI or code, and gone devices are removed', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let size = 0; req.on('data', chunk => size += chunk.length);
    req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization || '', encoding: req.headers['content-encoding'], size }); res.statusCode = req.url === '/gone' ? 410 : 201; res.end(); });
  });
  await new Promise(resolve => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  push.savePushSubscription(fakeSubscription(`${base}/owner`), ['pmh'], 'NV001');
  push.savePushSubscription(fakeSubscription(`${base}/other`), ['pmh', 'price'], 'NV002');
  push.savePushSubscription(fakeSubscription(`${base}/gone`), ['pmh'], 'NV001');
  const message = push.pmhDecisionMessage('Approved', '/thu-cu-doi-moi/pmh');
  assert.doesNotMatch(JSON.stringify(message), /\d{15}/);
  assert.equal(push.pmhDecisionMessage('Pending', '/'), null);
  assert.equal(await push.notifyPmhOwner('NV001', message), 1);
  assert.deepEqual(seen.map(item => item.url).sort(), ['/gone', '/owner']);
  assert.ok(seen.every(item => item.auth.startsWith('vapid ') && item.encoding === 'aes128gcm' && item.size > 0));
  assert.equal(push.readPushSubscription(`${base}/gone`), null);
  seen.length = 0;
  assert.equal(await push.notifyTopic('price', { title: 't', body: 'b', url: '/', tag: 'x' }), 1);
  assert.deepEqual(seen.map(item => item.url), ['/other']);
  server.closeAllConnections(); server.close();
});
test.after(() => { db.resetPortalStatsDatabase(); fs.rmSync(dir, { recursive: true, force: true }); });
