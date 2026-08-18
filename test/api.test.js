'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../src/server');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('HTTP API 完成租户、端点和幂等事件接收流程', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'webhook-api-'));
  const server = createServer({
    databasePath: path.join(directory, 'api.db'),
    adminToken: 'admin-test',
    allowPrivateTargets: true,
    rateLimitPerMinute: 100
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    server.runtime.database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const tenantResponse = await fetch(`${baseUrl}/admin/tenants`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer admin-test',
      'content-type': 'application/json'
    },
    body: JSON.stringify({ name: 'API 测试租户' })
  });
  assert.equal(tenantResponse.status, 201);
  const { tenant } = await tenantResponse.json();

  const endpointResponse = await fetch(`${baseUrl}/v1/endpoints`, {
    method: 'POST',
    headers: {
      'x-api-key': tenant.apiKey,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      name: 'API 测试端点',
      targetUrl: 'http://127.0.0.1:9999/webhook'
    })
  });
  assert.equal(endpointResponse.status, 201);
  const { endpoint } = await endpointResponse.json();

  const eventRequest = () => fetch(`${baseUrl}/v1/endpoints/${endpoint.id}/events`, {
    method: 'POST',
    headers: {
      'x-api-key': tenant.apiKey,
      'idempotency-key': 'api-idem-1',
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      type: 'order.created',
      payload: { orderId: 'o-api-1' }
    })
  });
  assert.equal((await eventRequest()).status, 202);
  assert.equal((await eventRequest()).status, 200);

  const events = await fetch(`${baseUrl}/v1/events`, {
    headers: { 'x-api-key': tenant.apiKey }
  });
  assert.equal(events.status, 200);
  assert.equal((await events.json()).items.length, 1);

  const metrics = await fetch(`${baseUrl}/metrics`);
  assert.equal(metrics.status, 200);
  assert.match(await metrics.text(), /webhook_hub_events_total/);
});
