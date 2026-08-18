'use strict';

const { WebhookDatabase } = require('./database');
const { WebhookService } = require('./service');
const { FixedWindowRateLimiter } = require('./rate-limit');

function createRuntime(config) {
  const database = new WebhookDatabase(config.databasePath);
  const service = new WebhookService(database, config);
  const rateLimiter = new FixedWindowRateLimiter(config.rateLimitPerMinute);
  return { database, service, rateLimiter };
}

module.exports = { createRuntime };
