'use strict';

const crypto = require('node:crypto');
const { randomToken, sha256 } = require('./crypto');
const { requireObject, requireString, validateTargetUrl } = require('./validation');

class WebhookService {
  constructor(database, config) {
    this.database = database;
    this.config = config;
  }

  createTenant(input) {
    requireObject(input);
    const name = requireString(input.name, '租户名称', 100);
    const apiKey = randomToken('whk_');
    const tenant = {
      id: crypto.randomUUID(),
      name,
      apiKeyHash: sha256(apiKey),
      createdAt: new Date().toISOString()
    };
    this.database.createTenant(tenant);
    return { id: tenant.id, name, apiKey, createdAt: tenant.createdAt };
  }

  authenticate(apiKey) {
    if (!apiKey) return null;
    return this.database.findTenantByApiKeyHash(sha256(apiKey));
  }

  async createEndpoint(tenant, input) {
    requireObject(input);
    const name = requireString(input.name, '端点名称', 100);
    const targetUrl = await validateTargetUrl(
      requireString(input.targetUrl, '目标地址', 2048),
      { allowPrivateTargets: this.config.allowPrivateTargets }
    );
    const endpoint = {
      id: crypto.randomUUID(),
      tenantId: tenant.id,
      name,
      targetUrl,
      signingSecret: randomToken('whsec_'),
      createdAt: new Date().toISOString()
    };
    this.database.createEndpoint(endpoint);
    return {
      id: endpoint.id,
      name,
      targetUrl,
      signingSecret: endpoint.signingSecret,
      createdAt: endpoint.createdAt
    };
  }

  enqueue(tenant, endpointId, idempotencyKey, input) {
    requireObject(input);
    const endpoint = this.database.getEndpoint(tenant.id, endpointId);
    if (!endpoint) {
      const error = new Error('端点不存在');
      error.statusCode = 404;
      throw error;
    }
    const eventType = requireString(input.type, '事件类型', 100);
    requireObject(input.payload, 'payload');
    const now = new Date().toISOString();
    const result = this.database.enqueueEvent({
      id: crypto.randomUUID(),
      tenantId: tenant.id,
      endpointId,
      idempotencyKey: requireString(idempotencyKey, 'Idempotency-Key', 200),
      eventType,
      payloadJson: JSON.stringify(input.payload),
      maxAttempts: this.config.maxAttempts,
      nextAttemptAt: now,
      createdAt: now
    });
    return {
      created: result.created,
      event: result.event
    };
  }
}

module.exports = { WebhookService };
