'use strict';

const path = require('node:path');

function numberEnv(name, fallback, min = 0) {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function loadConfig(overrides = {}) {
  return {
    port: numberEnv('PORT', 8788, 1),
    databasePath: process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'webhook-hub.db'),
    adminToken: process.env.ADMIN_TOKEN || 'local-admin-token',
    workerConcurrency: numberEnv('WORKER_CONCURRENCY', 4, 1),
    workerPollMs: numberEnv('WORKER_POLL_MS', 500, 10),
    leaseMs: numberEnv('WORKER_LEASE_MS', 30_000, 1000),
    requestTimeoutMs: numberEnv('DELIVERY_TIMEOUT_MS', 5000, 100),
    rateLimitPerMinute: numberEnv('RATE_LIMIT_PER_MINUTE', 120, 1),
    maxPayloadBytes: numberEnv('MAX_PAYLOAD_BYTES', 256 * 1024, 1024),
    maxAttempts: numberEnv('MAX_ATTEMPTS', 5, 1),
    allowPrivateTargets: process.env.ALLOW_PRIVATE_TARGETS === 'true',
    ...overrides
  };
}

module.exports = { loadConfig };
