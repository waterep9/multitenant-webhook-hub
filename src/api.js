'use strict';

const crypto = require('node:crypto');
const { URL } = require('node:url');
const { prometheusMetrics } = require('./metrics');

function sendJson(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers
  });
  res.end(JSON.stringify(body));
}

async function readJson(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('请求体过大');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('请求体必须是合法 JSON');
    error.statusCode = 400;
    throw error;
  }
}

function bearerToken(req) {
  const value = req.headers.authorization || '';
  return value.startsWith('Bearer ') ? value.slice(7).trim() : '';
}

function createApiHandler({ service, database, config, rateLimiter }) {
  return async function handler(req, res) {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    res.setHeader('x-request-id', requestId);
    try {
      const url = new URL(req.url, 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/health') {
        return sendJson(res, 200, { status: 'ok', requestId });
      }
      if (req.method === 'GET' && url.pathname === '/metrics') {
        res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
        return res.end(prometheusMetrics(database));
      }
      if (req.method === 'POST' && url.pathname === '/admin/tenants') {
        if (bearerToken(req) !== config.adminToken) {
          return sendJson(res, 401, { error: '管理员认证失败', requestId });
        }
        const tenant = service.createTenant(await readJson(req, config.maxPayloadBytes));
        return sendJson(res, 201, { tenant, requestId });
      }

      const tenant = service.authenticate(req.headers['x-api-key']);
      if (!tenant) return sendJson(res, 401, { error: '租户 API Key 无效', requestId });
      const rate = rateLimiter.consume(tenant.id);
      res.setHeader('x-ratelimit-remaining', rate.remaining);
      res.setHeader('x-ratelimit-reset', rate.resetAt);
      if (!rate.allowed) return sendJson(res, 429, { error: '请求过于频繁', requestId });

      if (req.method === 'POST' && url.pathname === '/v1/endpoints') {
        const endpoint = await service.createEndpoint(
          tenant,
          await readJson(req, config.maxPayloadBytes)
        );
        return sendJson(res, 201, { endpoint, requestId });
      }
      if (req.method === 'GET' && url.pathname === '/v1/endpoints') {
        return sendJson(res, 200, { items: database.listEndpoints(tenant.id), requestId });
      }

      const eventMatch = url.pathname.match(/^\/v1\/endpoints\/([^/]+)\/events$/);
      if (req.method === 'POST' && eventMatch) {
        const result = service.enqueue(
          tenant,
          decodeURIComponent(eventMatch[1]),
          req.headers['idempotency-key'],
          await readJson(req, config.maxPayloadBytes)
        );
        return sendJson(res, result.created ? 202 : 200, { ...result, requestId });
      }
      if (req.method === 'GET' && url.pathname === '/v1/events') {
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
        return sendJson(res, 200, { items: database.listEvents(tenant.id, limit), requestId });
      }
      const eventDetail = url.pathname.match(/^\/v1\/events\/([^/]+)$/);
      if (req.method === 'GET' && eventDetail) {
        const event = database.getEvent(tenant.id, decodeURIComponent(eventDetail[1]));
        return event
          ? sendJson(res, 200, { event, requestId })
          : sendJson(res, 404, { error: '事件不存在', requestId });
      }

      return sendJson(res, 404, { error: '接口不存在', requestId });
    } catch (error) {
      return sendJson(res, error.statusCode || 500, {
        error: error.message,
        requestId
      });
    }
  };
}

module.exports = { createApiHandler, readJson };
