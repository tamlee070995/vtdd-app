const assert = require('node:assert/strict');
const { test } = require('node:test');
const load = require('../scripts/pmh-runtime-loader.cjs');
const { requestJson, clientErrorMessage } = load('lib/client-request.ts');
const { PMH_PATH, LEGACY_PMH_PATH } = load('lib/pmh-path.ts');
test('network failures have a Vietnamese explanation and do not automatically repeat writes', async () => {
  const original = global.fetch; let calls = 0;
  global.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
  try {
    await assert.rejects(requestJson('/api/test', { method: 'POST' }), error => /Không kết nối/.test(clientErrorMessage(error)));
    assert.equal(calls, 1);
  } finally { global.fetch = original; }
});
test('timeouts and caller cancellation abort the active request', async () => {
  const original = global.fetch;
  global.fetch = (_, init) => new Promise((resolve, reject) => {
    if (init.signal.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  try {
    await assert.rejects(requestJson('/slow', {}, 10), error => /quá lâu/.test(clientErrorMessage(error)));
    const controller = new AbortController(); controller.abort();
    await assert.rejects(requestJson('/cancel', { signal: controller.signal }), error => error.name === 'AbortError');
  } finally { global.fetch = original; }
});
test('failed API responses and invalid JSON never report success', async () => {
  const original = global.fetch;
  try {
    global.fetch = async () => new Response(JSON.stringify({ success: false, message: 'Không có quyền.' }), { status: 403 });
    await assert.rejects(requestJson('/denied'), /Không có quyền/);
    global.fetch = async () => new Response('<html>Error</html>', { status: 502 });
    await assert.rejects(requestJson('/bad-json'), /chưa trả về kết quả/);
  } finally { global.fetch = original; }
});

test('platform timeout and oversized response errors have actionable messages without exposing HTML', async () => {
  const original=global.fetch;
  try {
    global.fetch=async()=>new Response('FUNCTION_INVOCATION_TIMEOUT',{status:504});
    await assert.rejects(requestJson('/slow'),/Máy chủ xử lý quá lâu/);
    global.fetch=async()=>new Response('FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE',{status:413});
    await assert.rejects(requestJson('/large'),/Dữ liệu trả về quá lớn/);
  }finally{global.fetch=original;}
});

test('required security setup returns PMH requests to the current trade-in URL', async () => {
  const original = global.fetch;
  const previousWindow = global.window;
  const destinations = [];
  global.window = { location: { assign: path => destinations.push(path) } };
  try {
    for (const redirectTo of [LEGACY_PMH_PATH, PMH_PATH, 'https://example.org']) {
      global.fetch = async () => new Response(JSON.stringify({
        success: false, code: 'STAFF_SETUP_REQUIRED', message: 'Xin cập nhật bảo mật.', redirectTo,
      }), { status: 403 });
      await assert.rejects(requestJson('/api/test'), /Xin cập nhật bảo mật/);
    }
    assert.deepEqual(destinations, [PMH_PATH, PMH_PATH, '/admin/setup']);
  } finally {
    global.fetch = original;
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
  }
});
