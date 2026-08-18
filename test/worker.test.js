'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DeliveryWorker } = require('../src/worker');
const { signPayload } = require('../src/crypto');
const { createTestRuntime, seedTenantAndEndpoint } = require('./helpers');

test('工作器成功投递并附带 HMAC 签名', async (t) => {
  const runtime = createTestRuntime();
  t.after(() => runtime.close());
  const { tenant, endpoint } = await seedTenantAndEndpoint(runtime);
  const queued = runtime.service.enqueue(tenant, endpoint.id, 'success-1', {
    type: 'invoice.paid',
    payload: { invoiceId: 'i-1' }
  });
  let captured;
  const worker = new DeliveryWorker(runtime.database, runtime.config, {
    owner: 'test-worker',
    fetch: async (url, options) => {
      captured = { url, options };
      return { ok: true, status: 204 };
    }
  });

  assert.equal(await worker.tick(), 1);
  const event = runtime.database.getEvent(tenant.id, queued.event.id);
  assert.equal(event.status, 'delivered');
  assert.equal(event.attempts, 1);
  assert.equal(captured.url, endpoint.targetUrl);
  const timestamp = captured.options.headers['x-webhook-timestamp'];
  const expected = `sha256=${signPayload(endpoint.signingSecret, timestamp, captured.options.body)}`;
  assert.equal(captured.options.headers['x-webhook-signature'], expected);
});

test('失败投递先重试，达到上限后进入死信', async (t) => {
  const runtime = createTestRuntime({ maxAttempts: 2 });
  t.after(() => runtime.close());
  const { tenant, endpoint } = await seedTenantAndEndpoint(runtime);
  const queued = runtime.service.enqueue(tenant, endpoint.id, 'failed-1', {
    type: 'shipment.failed',
    payload: { shipmentId: 's-1' }
  });
  const worker = new DeliveryWorker(runtime.database, runtime.config, {
    owner: 'failure-worker',
    fetch: async () => ({ ok: false, status: 503 })
  });

  await worker.tick();
  let event = runtime.database.getEvent(tenant.id, queued.event.id);
  assert.equal(event.status, 'retry');
  assert.equal(event.attempts, 1);

  runtime.database.db.prepare(`
    UPDATE events SET next_attempt_at = ? WHERE id = ?
  `).run(new Date(0).toISOString(), queued.event.id);
  await worker.tick();
  event = runtime.database.getEvent(tenant.id, queued.event.id);
  assert.equal(event.status, 'dead');
  assert.equal(event.attempts, 2);
  assert.equal(event.response_status, 503);
});
