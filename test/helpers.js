'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createRuntime } = require('../src/runtime');

function createTestRuntime(overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'webhook-hub-'));
  const config = loadConfig({
    databasePath: path.join(directory, 'test.db'),
    allowPrivateTargets: true,
    maxAttempts: 3,
    requestTimeoutMs: 1000,
    rateLimitPerMinute: 1000,
    ...overrides
  });
  const runtime = createRuntime(config);
  return {
    ...runtime,
    config,
    directory,
    close() {
      runtime.database.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
}

async function seedTenantAndEndpoint(runtime, targetUrl = 'http://127.0.0.1:9999/webhook') {
  const tenantCredentials = runtime.service.createTenant({ name: '测试租户' });
  const tenant = runtime.service.authenticate(tenantCredentials.apiKey);
  const endpoint = await runtime.service.createEndpoint(tenant, {
    name: '测试端点',
    targetUrl
  });
  return { tenantCredentials, tenant, endpoint };
}

module.exports = { createTestRuntime, seedTenantAndEndpoint };
