'use strict';

const { loadConfig } = require('./config');
const { createRuntime } = require('./runtime');

async function main() {
  const config = loadConfig({ allowPrivateTargets: true });
  const runtime = createRuntime(config);
  const tenant = runtime.service.createTenant({ name: '本地演示租户' });
  const endpoint = await runtime.service.createEndpoint(
    { id: tenant.id },
    { name: '本地接收端', targetUrl: 'http://127.0.0.1:9999/webhooks' }
  );
  console.log(JSON.stringify({ tenant, endpoint }, null, 2));
  runtime.database.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
