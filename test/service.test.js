'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestRuntime, seedTenantAndEndpoint } = require('./helpers');

test('租户 API Key 可认证且不同租户数据隔离', async (t) => {
  const runtime = createTestRuntime();
  t.after(() => runtime.close());
  const first = await seedTenantAndEndpoint(runtime);
  const secondCredentials = runtime.service.createTenant({ name: '第二租户' });
  const secondTenant = runtime.service.authenticate(secondCredentials.apiKey);

  assert.equal(first.tenant.id, first.tenantCredentials.id);
  assert.equal(runtime.database.getEndpoint(secondTenant.id, first.endpoint.id), null);
  assert.equal(runtime.service.authenticate('invalid-key'), null);
});

test('相同幂等键只创建一个事件', async (t) => {
  const runtime = createTestRuntime();
  t.after(() => runtime.close());
  const { tenant, endpoint } = await seedTenantAndEndpoint(runtime);
  const payload = { type: 'order.created', payload: { orderId: 'o-1' } };

  const first = runtime.service.enqueue(tenant, endpoint.id, 'idem-1', payload);
  const second = runtime.service.enqueue(tenant, endpoint.id, 'idem-1', payload);

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.event.id, second.event.id);
  assert.equal(runtime.database.listEvents(tenant.id).length, 1);
});
