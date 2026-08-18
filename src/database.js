'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

class WebhookDatabase {
  constructor(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        api_key_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS endpoints (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        name TEXT NOT NULL,
        target_url TEXT NOT NULL,
        signing_secret TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        endpoint_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL,
        next_attempt_at TEXT NOT NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        last_error TEXT,
        response_status INTEGER,
        created_at TEXT NOT NULL,
        delivered_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (tenant_id, idempotency_key),
        FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
        FOREIGN KEY (endpoint_id) REFERENCES endpoints(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_events_ready
      ON events(status, next_attempt_at, lease_expires_at);

      CREATE INDEX IF NOT EXISTS idx_events_tenant_created
      ON events(tenant_id, created_at DESC);
    `);
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  createTenant(tenant) {
    this.db.prepare(`
      INSERT INTO tenants (id, name, api_key_hash, created_at)
      VALUES (?, ?, ?, ?)
    `).run(tenant.id, tenant.name, tenant.apiKeyHash, tenant.createdAt);
    return tenant;
  }

  findTenantByApiKeyHash(hash) {
    return this.db.prepare('SELECT * FROM tenants WHERE api_key_hash = ?').get(hash) || null;
  }

  createEndpoint(endpoint) {
    this.db.prepare(`
      INSERT INTO endpoints (id, tenant_id, name, target_url, signing_secret, active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run(
      endpoint.id,
      endpoint.tenantId,
      endpoint.name,
      endpoint.targetUrl,
      endpoint.signingSecret,
      endpoint.createdAt
    );
    return endpoint;
  }

  getEndpoint(tenantId, endpointId) {
    return this.db.prepare(`
      SELECT * FROM endpoints
      WHERE id = ? AND tenant_id = ? AND active = 1
    `).get(endpointId, tenantId) || null;
  }

  listEndpoints(tenantId) {
    return this.db.prepare(`
      SELECT id, name, target_url, active, created_at
      FROM endpoints WHERE tenant_id = ? ORDER BY created_at DESC
    `).all(tenantId);
  }

  enqueueEvent(event) {
    try {
      this.db.prepare(`
        INSERT INTO events (
          id, tenant_id, endpoint_id, idempotency_key, event_type, payload_json,
          status, attempts, max_attempts, next_attempt_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)
      `).run(
        event.id,
        event.tenantId,
        event.endpointId,
        event.idempotencyKey,
        event.eventType,
        event.payloadJson,
        event.maxAttempts,
        event.nextAttemptAt,
        event.createdAt,
        event.createdAt
      );
      return { created: true, event: this.getEvent(event.tenantId, event.id) };
    } catch (error) {
      if (error.code === 'ERR_SQLITE_ERROR' && error.errcode === 2067) {
        const existing = this.db.prepare(`
          SELECT * FROM events WHERE tenant_id = ? AND idempotency_key = ?
        `).get(event.tenantId, event.idempotencyKey);
        return { created: false, event: existing };
      }
      throw error;
    }
  }

  getEvent(tenantId, eventId) {
    return this.db.prepare(`
      SELECT id, tenant_id, endpoint_id, idempotency_key, event_type, status,
             attempts, max_attempts, next_attempt_at, last_error, response_status,
             created_at, delivered_at, updated_at
      FROM events WHERE tenant_id = ? AND id = ?
    `).get(tenantId, eventId) || null;
  }

  listEvents(tenantId, limit = 50) {
    return this.db.prepare(`
      SELECT id, endpoint_id, idempotency_key, event_type, status, attempts,
             max_attempts, next_attempt_at, last_error, response_status,
             created_at, delivered_at, updated_at
      FROM events WHERE tenant_id = ?
      ORDER BY created_at DESC LIMIT ?
    `).all(tenantId, limit);
  }

  claimEvents(owner, limit, leaseExpiresAt, now) {
    return this.transaction(() => {
      const candidates = this.db.prepare(`
        SELECT id FROM events
        WHERE status IN ('pending', 'retry')
          AND next_attempt_at <= ?
          AND (lease_expires_at IS NULL OR lease_expires_at < ?)
        ORDER BY next_attempt_at ASC
        LIMIT ?
      `).all(now, now, limit);

      const update = this.db.prepare(`
        UPDATE events
        SET status = 'processing', lease_owner = ?, lease_expires_at = ?, updated_at = ?
        WHERE id = ? AND status IN ('pending', 'retry')
      `);
      const claimedIds = [];
      for (const candidate of candidates) {
        const result = update.run(owner, leaseExpiresAt, now, candidate.id);
        if (result.changes === 1) claimedIds.push(candidate.id);
      }
      if (claimedIds.length === 0) return [];
      const placeholders = claimedIds.map(() => '?').join(',');
      return this.db.prepare(`
        SELECT e.*, p.target_url, p.signing_secret
        FROM events e
        JOIN endpoints p ON p.id = e.endpoint_id
        WHERE e.id IN (${placeholders})
      `).all(...claimedIds);
    });
  }

  markDelivered(eventId, responseStatus, now) {
    this.db.prepare(`
      UPDATE events SET status = 'delivered', attempts = attempts + 1,
        response_status = ?, delivered_at = ?, updated_at = ?,
        lease_owner = NULL, lease_expires_at = NULL, last_error = NULL
      WHERE id = ?
    `).run(responseStatus, now, now, eventId);
  }

  markFailed(eventId, details) {
    this.db.prepare(`
      UPDATE events SET status = ?, attempts = attempts + 1,
        next_attempt_at = ?, last_error = ?, response_status = ?, updated_at = ?,
        lease_owner = NULL, lease_expires_at = NULL
      WHERE id = ?
    `).run(
      details.status,
      details.nextAttemptAt,
      details.error,
      details.responseStatus,
      details.now,
      eventId
    );
  }

  metrics() {
    const statuses = this.db.prepare(`
      SELECT status, COUNT(*) AS count FROM events GROUP BY status
    `).all();
    const tenants = this.db.prepare('SELECT COUNT(*) AS count FROM tenants').get().count;
    const endpoints = this.db.prepare('SELECT COUNT(*) AS count FROM endpoints WHERE active = 1').get().count;
    return { statuses, tenants, endpoints };
  }

  close() {
    this.db.close();
  }
}

module.exports = { WebhookDatabase };
