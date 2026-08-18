'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createServer } = require('../src/server');

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'webhook-load-'));
  const server = createServer({
    databasePath: path.join(directory, 'load.db'),
    adminToken: 'load-admin',
    allowPrivateTargets: true,
    rateLimitPerMinute: 10_000
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const tenantResponse = await fetch(`${baseUrl}/admin/tenants`, {
      method: 'POST',
      headers: { authorization: 'Bearer load-admin', 'content-type': 'application/json' },
      body: JSON.stringify({ name: '压测租户' })
    });
    const { tenant } = await tenantResponse.json();
    const endpointResponse = await fetch(`${baseUrl}/v1/endpoints`, {
      method: 'POST',
      headers: { 'x-api-key': tenant.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ name: '压测端点', targetUrl: 'http://127.0.0.1:9999/hook' })
    });
    const { endpoint } = await endpointResponse.json();
    const count = 500;
    const concurrency = 50;
    const startedAt = performance.now();
    const statuses = [];
    let cursor = 0;
    async function submitOne(index) {
      const response = await fetch(`${baseUrl}/v1/endpoints/${endpoint.id}/events`, {
        method: 'POST',
        headers: {
          'x-api-key': tenant.apiKey,
          'idempotency-key': `load-${index}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ type: 'load.test', payload: { index } })
      });
      statuses[index] = response.status;
    }
    async function worker() {
      while (cursor < count) {
        const index = cursor;
        cursor += 1;
        await submitOne(index);
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    const elapsedMs = performance.now() - startedAt;
    const accepted = statuses.filter((status) => status === 202).length;
    console.log(JSON.stringify({
      requests: count,
      concurrency,
      accepted,
      elapsedMs: Math.round(elapsedMs),
      requestsPerSecond: Math.round((count / elapsedMs) * 1000)
    }, null, 2));
    if (accepted !== count) process.exitCode = 1;
  } finally {
    await new Promise((resolve) => server.close(resolve));
    server.runtime.database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
