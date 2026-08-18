'use strict';

const http = require('node:http');
const { loadConfig } = require('./config');
const { createRuntime } = require('./runtime');
const { createApiHandler } = require('./api');

function createServer(overrides = {}) {
  const config = loadConfig(overrides);
  const runtime = createRuntime(config);
  const server = http.createServer(createApiHandler({ ...runtime, config }));
  server.runtime = runtime;
  server.config = config;
  return server;
}

if (require.main === module) {
  const server = createServer();
  server.listen(server.config.port, () => {
    console.log(`Webhook Hub API 已启动：http://localhost:${server.config.port}`);
  });
  const shutdown = () => {
    server.close(() => {
      server.runtime.database.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer };
